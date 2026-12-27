// All maps are keyed by the application connectionId.
export const connectedUsers = new Map();
export const searchingUsers = new Map();

// Stores both directions: connectionId -> partner connectionId.
export const connectedPairs = new Map();

const visitorTimeoutMs = 2 * 60 * 1000;
export const onlineVisitors = new Map();

export function getOnlineVisitorCount(now = Date.now()) {
  for (const [visitorId, lastSeen] of onlineVisitors) {
    if (now - lastSeen > visitorTimeoutMs) {
      onlineVisitors.delete(visitorId);
    }
  }
  return onlineVisitors.size;
}