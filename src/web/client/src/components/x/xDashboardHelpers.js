export const MAX_X_CHARS = 280;

export function charBadgeState(count) {
  if (count > MAX_X_CHARS) return "over";
  if (count >= 240) return "warn";
  return "ok";
}

export function statusTone(status) {
  const normalized = String(status || "").toLowerCase();
  if (["published", "submitted", "completed", "verified"].includes(normalized)) return "ok";
  if (["failed", "error", "cancelled"].includes(normalized)) return "err";
  if (["unverified", "uncertain", "pending", "scheduled"].includes(normalized)) return "warn";
  return "";
}

export function isMessageVerified(message) {
  return Boolean(message?.direction_verified ?? message?.directionVerified);
}
