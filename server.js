const express = require("express");
const http = require("http");
const path = require("path");
const { chromium } = require("playwright");
const { WebSocketServer } = require("ws");

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/browser" });
const PORT = Number(process.env.PORT || 3000);
const START_URL = "https://www.google.com";

let browser;
let context;
let page;
let frameBusy = false;

app.use(express.static(path.join(__dirname, "public")));
app.get("/health", (_req, res) => res.json({ ok: true, browserReady: !!page }));

function normalizeUrl(input) {
  let value = String(input || "").trim();
  if (!value) throw new Error("Enter a website or search.");
  if (!/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(value)) {
    value = value.includes(".") && !value.includes(" ")
      ? "https://" + value
      : "https://www.google.com/search?q=" + encodeURIComponent(value);
  }
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Only HTTP and HTTPS websites are supported.");
  }
  return url.toString();
}

async function ensureBrowser() {
  if (page && !page.isClosed()) return;
  browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(START_URL, { waitUntil: "domcontentloaded" });
}

function send(ws, type, data = {}) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type, ...data }));
}

async function sendState(ws) {
  if (!page || page.isClosed()) return;
  send(ws, "state", {
    url: page.url(),
    title: await page.title().catch(() => "OD Browser")
  });
}

async function broadcastState() {
  for (const client of wss.clients) await sendState(client);
}

async function captureFrame() {
  if (!page || page.isClosed() || frameBusy || wss.clients.size === 0) return;
  frameBusy = true;
  try {
    const image = await page.screenshot({ type: "jpeg", quality: 62, timeout: 5000 });
    const payload = JSON.stringify({ type: "frame", image: image.toString("base64") });
    for (const client of wss.clients) {
      if (client.readyState === client.OPEN) client.send(payload);
    }
  } catch (_) {
    // Ignore screenshots taken during navigation.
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
      if (!page || page.isClosed()) await ensureBrowser();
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
          await page.goto(START_URL, { waitUntil: "domcontentloaded" });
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
          if (typeof message.text === "string") await page.keyboard.insertText(message.text.slice(0, 1500));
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
  if (browser) await browser.close().catch(() => {});
  server.close(() => process.exit(0));
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
