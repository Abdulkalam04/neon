import { describe, expect, it } from "vitest";
import * as quality from "./qualityProfile";
import { PERFORMANCE_PROFILE, VISUAL_PROFILE, visualProfile } from "./qualityProfile";

describe("visual profile (same look on every device)", () => {
  it("uses one full-detail profile by default, with no device-tier inputs", () => {
    expect(visualProfile(false)).toBe(VISUAL_PROFILE);
    expect(VISUAL_PROFILE.speedLines).toBe(true);
    expect(VISUAL_PROFILE.boostParticles).toBe(true);
    // The old benchmark / auto-tune API is gone, so nothing can pick a lower tier.
    expect("mapDeviceToTier" in quality).toBe(false);
    expect("autoTuneStep" in quality).toBe(false);
    expect("profileFor" in quality).toBe(false);
  });

  it("never exposes resolution, food or snake-detail knobs", () => {
    for (const profile of [VISUAL_PROFILE, PERFORMANCE_PROFILE]) {
      const keys = Object.keys(profile);
      for (const forbidden of [
        "resolutionScale",
        "maxParticles",
        "glow",
        "eyeDetail",
        "snakeScales",
        "foodTwinkle",
        "trailLength",
      ]) {
        expect(keys).not.toContain(forbidden);
      }
    }
  });

  it("performance mode only thins decorative particles and shadows", () => {
    const perf = visualProfile(true);
    expect(perf).toBe(PERFORMANCE_PROFILE);
    expect(perf.ambientParticles).toBeLessThan(VISUAL_PROFILE.ambientParticles);
    expect(perf.burstParticles).toBeLessThan(VISUAL_PROFILE.burstParticles);
    expect(Object.keys(perf).sort()).toEqual(Object.keys(VISUAL_PROFILE).sort());
  });

  it("profiles are immutable so nothing can auto-tune them at runtime", () => {
    expect(Object.isFrozen(VISUAL_PROFILE)).toBe(true);
    expect(Object.isFrozen(PERFORMANCE_PROFILE)).toBe(true);
  });
});
