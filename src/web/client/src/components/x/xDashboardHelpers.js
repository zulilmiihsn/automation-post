import { channelStatusTone, formatChannelStatus } from "../../utils/channelStatus";

export const MAX_X_CHARS = 280;

export { channelStatusTone, formatChannelStatus };

export function charBadgeState(count) {
  if (count > MAX_X_CHARS) return "over";
  if (count >= 240) return "warn";
  return "ok";
}

export function statusTone(status) {
  return channelStatusTone(status);
}

export function isMessageVerified(message) {
  return Boolean(message?.direction_verified ?? message?.directionVerified);
}
