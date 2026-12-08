const $ = id => document.getElementById(id);
const address = $("address");
const screen = $("screen");
const welcome = $("welcome");
const statusText = $("status");
const connection = $("connection");
const loading = $("loading");
const overlay = $("overlayMessage");
const tabsElement = $("tabs");
let socket;

function showMessage(message) {
  overlay.textContent = message;
  overlay.classList.remove("hidden");
  clearTimeout(showMessage.timer);
  showMessage.timer = setTimeout(() => overlay.classList.add("hidden"), 5500);
}

function send(action, data = {}) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    showMessage("The cloud browser is not connected yet.");
    return;
  }
  socket.send(JSON.stringify({ action, ...data }));
}

function renderTabs(tabs, activeTabId) {
  tabsElement.replaceChildren();

  tabs.forEach(tab => {
    const tabButton = document.createElement("button");
    tabButton.type = "button";
    tabButton.className = "tab" + (tab.id === activeTabId ? " active" : "");
    tabButton.title = tab.title || tab.url || "New tab";
    tabButton.setAttribute("aria-label", "Switch to " + (tab.title || "tab"));
    tabButton.addEventListener("click", () => send("switch-tab", { tabId: tab.id }));

    const icon = document.createElement("span");
    icon.className = "tab-icon";
    icon.textContent = "◎";

    const title = document.createElement("span");
    title.className = "tab-title";
    title.textContent = tab.title || "New tab";

    const close = document.createElement("span");
    close.className = "tab-close";
    close.textContent = "×";
    close.title = "Close tab";
    close.setAttribute("role", "button");
    close.setAttribute("aria-label", "Close tab");
    close.addEventListener("click", event => {
      event.stopPropagation();
      send("close-tab", { tabId: tab.id });
    });

    tabButton.append(icon, title, close);
    tabsElement.append(tabButton);
  });
}

function connect() {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  socket = new WebSocket(scheme + "//" + location.host + "/browser");

  socket.addEventListener("open", () => {
    connection.textContent = "● Connected";
    connection.style.color = "#9ed9b0";
    statusText.textContent = "Connected to remote Chromium";
  });

  socket.addEventListener("message", event => {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }

    if (msg.type === "frame") {
      screen.src = "data:image/jpeg;base64," + msg.image;
      screen.style.display = "block";
      welcome.style.display = "none";
    }
    if (msg.type === "state") {
      renderTabs(msg.tabs || [], msg.activeTabId);
      address.value = msg.url || "";
      statusText.textContent = msg.title || "Ready";
    }
    if (msg.type === "loading") loading.classList.toggle("hidden", !msg.value);
    if (msg.type === "error") showMessage(msg.message);
    if (msg.type === "connected") statusText.textContent = "Cloud browser session ready";
  });

  socket.addEventListener("close", () => {
    connection.textContent = "● Disconnected";
    connection.style.color = "#e6a1a1";
    statusText.textContent = "Connection lost — reconnecting…";
    setTimeout(connect, 2500);
  });
  socket.addEventListener("error", () => {
    statusText.textContent = "Could not connect to the cloud browser";
  });
}

$("addressForm").addEventListener("submit", event => {
  event.preventDefault();
  send("navigate", { url: address.value });
  address.blur();
});

$("back").onclick = () => send("back");
$("forward").onclick = () => send("forward");
$("reload").onclick = () => send("reload");
$("home").onclick = () => send("home");
$("newTab").onclick = () => send("new-tab");
$("fullscreen").onclick = () => document.fullscreenElement
  ? document.exitFullscreen()
  : $("viewport").requestFullscreen();

document.querySelectorAll("[data-url]").forEach(button => {
  button.onclick = () => send("navigate", { url: button.dataset.url });
});

function point(event) {
  const rect = screen.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(1280, (event.clientX - rect.left) * 1280 / rect.width)),
    y: Math.max(0, Math.min(800, (event.clientY - rect.top) * 800 / rect.height))
  };
}

screen.addEventListener("click", event => send("click", point(event)));
screen.addEventListener("wheel", event => {
  event.preventDefault();
  send("scroll", { dx: event.deltaX, dy: event.deltaY });
}, { passive: false });

window.addEventListener("keydown", event => {
  if (["INPUT", "TEXTAREA"].includes(document.activeElement.tagName)) return;
  if (event.key === "Backspace") {
    event.preventDefault();
    send("key", { key: "Backspace" });
  } else if (event.key === "Enter") {
    send("key", { key: "Enter" });
  } else if (event.key === "Tab") {
    event.preventDefault();
    send("key", { key: "Tab" });
  } else if (event.key.length === 1) {
    send("type", { text: event.key });
  }
});

connect();
