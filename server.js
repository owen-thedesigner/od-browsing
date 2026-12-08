const express = require("express");
const http = require("http");
const path = require("path");
const { chromium } = require("playwright");
const { WebSocketServer } = require("ws");

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/browser" });
const PORT = Number(process.env.PORT || 3000);
const START_URL = "https://duckduckgo.com/";

let browser;
let context;
let tabs = [];
let activeTabId = null;
let nextTabNumber = 1;
let frameBusy = false;
let shuttingDown = false;

app.use(express.static(path.join(__dirname, "public")));
app.get("/health", (_req, res) => {
  res.json({ ok: true, browserReady: !!(browser && browser.isConnected()), tabs: tabs.length });
});

function normalizeUrl(input) {
  let value = String(input || "").trim();
  if (!value) throw new Error("Enter a website or search.");
  if (!/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(value)) {
    value = value.includes(".") && !value.includes(" ")
      ? "https://" + value
      : START_URL + "?q=" + encodeURIComponent(value);
  }
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Only HTTP and HTTPS websites are supported.");
  }
  return url.toString();
}

function getActiveTab() {
  return tabs.find(tab => tab.id === activeTabId && !tab.page.isClosed()) || null;
}

function registerPage(nextPage, activate = true) {
  let tab = tabs.find(item => item.page === nextPage);
  if (tab) {
    if (activate) activeTabId = tab.id;
    return tab;
  }

  tab = { id: "tab-" + nextTabNumber++, page: nextPage };
  tabs.push(tab);
  if (activate || !activeTabId) activeTabId = tab.id;

  nextPage.setDefaultTimeout(15000);
  nextPage.on("framenavigated", frame => {
    if (frame === nextPage.mainFrame()) broadcastState();
  });
  nextPage.on("close", () => {
    const wasActive = activeTabId === tab.id;
    tabs = tabs.filter(item => item.id !== tab.id);
    if (wasActive) activeTabId = tabs.length ? tabs[tabs.length - 1].id : null;

    if (!tabs.length && context && !shuttingDown) {
      context.newPage()
        .then(page => {
          registerPage(page, true);
          return page.goto(START_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
        })
        .then(() => broadcastState())
        .catch(error => console.error("Could not open replacement tab:", error.message));
    } else {
      broadcastState();
    }
  });

  return tab;
}

async function ensureBrowser() {
  if (browser && browser.isConnected() && context) {
    const current = getActiveTab();
    if (current) return current.page;

    const nextPage = await context.newPage();
    registerPage(nextPage, true);
    await nextPage.goto(START_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
    return nextPage;
  }

  tabs = [];
  activeTabId = null;
  browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  context = await browser.newContext({ viewport: { width: 1280, height: 800 } });

  // Every new Chromium page becomes a browser tab and is selected automatically.
  context.on("page", nextPage => {
    registerPage(nextPage, true);
    broadcastState();
  });

  const firstPage = await context.newPage();
  registerPage(firstPage, true);
  await firstPage.goto(START_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  return firstPage;
}

function send(ws, type, data = {}) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type, ...data }));
}

async function sendState(ws) {
  const liveTabs = tabs.filter(tab => !tab.page.isClosed());
  if (!liveTabs.length) return;

  const tabDetails = await Promise.all(liveTabs.map(async tab => ({
    id: tab.id,
    title: await tab.page.title().catch(() => "New tab"),
    url: tab.page.url()
  })));

  const current = getActiveTab();
  const activeDetails = tabDetails.find(tab => current && tab.id === current.id) || tabDetails[0];
  send(ws, "state", {
    tabs: tabDetails,
    activeTabId: activeDetails.id,
    url: activeDetails.url,
    title: activeDetails.title
  });
}

async function broadcastState() {
  await Promise.all(Array.from(wss.clients, client => sendState(client).catch(() => {})));
}

async function captureFrame() {
  const current = getActiveTab();
  if (!current || frameBusy || wss.clients.size === 0) return;

  frameBusy = true;
  try {
    const image = await current.page.screenshot({ type: "jpeg", quality: 62, timeout: 5000 });
    const payload = JSON.stringify({
      type: "frame",
      tabId: current.id,
      image: image.toString("base64")
    });
    for (const client of wss.clients) {
      if (client.readyState === client.OPEN) client.send(payload);
    }
  } catch (_) {
    // Screenshots can fail briefly while a page is navigating or closing.
  } finally {
    frameBusy = false;
  }
}

wss.on("connection", async ws => {
  try {
    await ensureBrowser();
    send(ws, "connected");
    await sendState(ws);
  } catch (error) {
    send(ws, "error", { message: "Chromium could not start: " + error.message });
    ws.close();
    return;
  }

  ws.on("message", async raw => {
    let message;
    try { message = JSON.parse(raw.toString()); } catch { return; }

    try {
      if (message.action === "new-tab") {
        const newPage = await context.newPage();
        registerPage(newPage, true);
        await newPage.goto(START_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
        await broadcastState();
        return;
      }

      if (message.action === "switch-tab") {
        const requested = tabs.find(tab => tab.id === message.tabId && !tab.page.isClosed());
        if (!requested) throw new Error("That tab is no longer open.");
        activeTabId = requested.id;
        await broadcastState();
        return;
      }

      if (message.action === "close-tab") {
        const target = tabs.find(tab => tab.id === (message.tabId || activeTabId));
        if (!target) return;
        await target.page.close();
        await broadcastState();
        return;
      }

      const current = getActiveTab();
      if (!current) {
        await ensureBrowser();
      }
      const active = getActiveTab();
      if (!active) throw new Error("The browser tab is not ready.");
      const page = active.page;

      switch (message.action) {
        case "navigate":
          send(ws, "loading", { value: true });
          await page.goto(normalizeUrl(message.url), { waitUntil: "domcontentloaded", timeout: 30000 });
          send(ws, "loading", { value: false });
          await broadcastState();
          break;
        case "back":
          await page.goBack({ waitUntil: "domcontentloaded", timeout: 15000 }).catch(() => {});
          await broadcastState();
          break;
        case "forward":
          await page.goForward({ waitUntil: "domcontentloaded", timeout: 15000 }).catch(() => {});
          await broadcastState();
          break;
        case "reload":
          await page.reload({ waitUntil: "domcontentloaded", timeout: 20000 });
          await broadcastState();
          break;
        case "home":
          await page.goto(START_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
          await broadcastState();
          break;
        case "click":
          await page.mouse.click(Number(message.x), Number(message.y));
          break;
        case "scroll":
          await page.mouse.wheel(Number(message.dx || 0), Number(message.dy || 0));
          break;
        case "key":
          if (typeof message.key === "string" && message.key.length <= 30) {
            await page.keyboard.press(message.key);
          }
          break;
        case "type":
          if (typeof message.text === "string") {
            await page.keyboard.insertText(message.text.slice(0, 1500));
          }
          break;
      }
    } catch (error) {
      send(ws, "loading", { value: false });
      send(ws, "error", { message: error.message || "That action did not work." });
    }
  });
});

setInterval(captureFrame, 400);
setInterval(broadcastState, 3000);

server.listen(PORT, "0.0.0.0", () => {
  console.log("OD Browser running on port " + PORT);
  console.log("Keep this Codespace running while you use it.");
});

async function shutdown() {
  shuttingDown = true;
  if (browser) await browser.close().catch(() => {});
  server.close(() => process.exit(0));
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
