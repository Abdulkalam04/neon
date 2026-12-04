/**
 * Decides when the client sends its steering input to the room server.
 *
 * Sending once per animation frame meant a 120/144 Hz display sent 120-144
 * messages per second and tripped the server's 60 msg/s flood limit (the socket
 * was closed after about a second). Input is now sent at most every
 * `minIntervalMs`, immediately when boost toggles, and as a keepalive while idle.
 */
export interface InputThrottle {
  lastSentAt: number;
  lastAngle: number | null;
  lastBoost: boolean;
  seq: number;
}

export const INPUT_MIN_INTERVAL_MS = 1000 / 30;
export const INPUT_KEEPALIVE_MS = 250;
const ANGLE_EPSILON = 0.005;

export function createInputThrottle(): InputThrottle {
  return { lastSentAt: -Infinity, lastAngle: null, lastBoost: false, seq: 0 };
}

function angleChanged(a: number | null, b: number | null) {
  if (a === null || b === null) return a !== b;
  let d = Math.abs(a - b) % (Math.PI * 2);
  if (d > Math.PI) d = Math.PI * 2 - d;
  return d > ANGLE_EPSILON;
}

/** Returns true (and records the send) when this input should go out now. */
export function shouldSendInput(
  throttle: InputThrottle,
  now: number,
  angle: number | null,
  boost: boolean,
  minIntervalMs = INPUT_MIN_INTERVAL_MS,
): boolean {
  const since = now - throttle.lastSentAt;
  const boostChanged = boost !== throttle.lastBoost;
  const changed = boostChanged || angleChanged(angle, throttle.lastAngle);
  const due =
    (boostChanged && since >= minIntervalMs / 2) ||
    (changed && since >= minIntervalMs) ||
    since >= INPUT_KEEPALIVE_MS;
  if (!due) return false;
  throttle.lastSentAt = now;
  throttle.lastAngle = angle;
  throttle.lastBoost = boost;
  throttle.seq++;
  return true;
}
