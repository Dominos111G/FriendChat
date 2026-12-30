const visitorStorageKey = "friendchat-visitor-id";
const connectedSocketCount = document.getElementById("connected-socket-count");
const onlineVisitorCount = document.getElementById("online-visitor-count");
let memoryVisitorId = null;

function createVisitorId() {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  if (typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index++) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function getVisitorId() {
  try {
    let visitorId = localStorage.getItem(visitorStorageKey);
    if (!visitorId) {
      visitorId = createVisitorId();
      localStorage.setItem(visitorStorageKey, visitorId);
    }
    return visitorId;
  } catch {
    if (!memoryVisitorId) {
      memoryVisitorId = createVisitorId();
    }
    return memoryVisitorId;
  }
}

async function sendHeartbeat() {
  try {
    const response = await fetch("/api/presence/heartbeat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visitorId: getVisitorId() })
    });
    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.message || "Could not update online presence.");
    }

    if (connectedSocketCount) {
      connectedSocketCount.textContent = String(result.connected);
    }
    if (onlineVisitorCount) {
      onlineVisitorCount.textContent = String(result.total);
    }
  } catch (error) {
    console.error("Could not update online presence:", error);
  }
}

sendHeartbeat();
window.setInterval(sendHeartbeat, 60 * 1000);
