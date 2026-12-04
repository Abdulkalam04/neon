import { describe, expect, it } from "vitest";
import { createInputThrottle, INPUT_MIN_INTERVAL_MS, shouldSendInput } from "./inputThrottle";

describe("input throttle", () => {
  it("stays under the server's 60 msg/s flood limit on a 144 Hz display", () => {
    const throttle = createInputThrottle();
    let sent = 0;
    for (let frame = 0; frame < 144; frame++) {
      const now = (frame * 1000) / 144;
      // Steering changes every frame (worst case).
      if (shouldSendInput(throttle, now, frame * 0.05, frame % 20 < 10)) sent++;
    }
    expect(sent).toBeLessThanOrEqual(45);
    expect(sent).toBeGreaterThanOrEqual(25);
  });

  it("sends a boost toggle promptly and keeps idle connections alive", () => {
    const throttle = createInputThrottle();
    expect(shouldSendInput(throttle, 0, 1, false)).toBe(true);
    expect(shouldSendInput(throttle, 5, 1, false)).toBe(false);
    expect(shouldSendInput(throttle, INPUT_MIN_INTERVAL_MS / 2, 1, true)).toBe(true);
    expect(shouldSendInput(throttle, 100, 1, true)).toBe(false);
    expect(shouldSendInput(throttle, 400, 1, true)).toBe(true);
  });
});
