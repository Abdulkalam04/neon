/**
 * One visual design for every device.
 *
 * There used to be an automatic device-tier system here (benchmark + WebGL
 * renderer sniffing + runtime auto-tuning) that lowered resolution and turned
 * off glow, eyes, nebula and even capped how much food was drawn on phones.
 * That made the game look and play differently per device, so it is gone.
 *
 * Every device now renders the same "high" look at full resolution. The only
 * knob is an opt-in Performance mode that the player chooses in settings. It
 * may only thin out purely decorative particles and UI shadows — never food,
 * snake rendering, the camera or the canvas resolution.
 */
export interface VisualProfile {
  /** Background dust / parallax star count. */
  ambientParticles: number;
  /** Particles spawned by a death burst. */
  burstParticles: number;
  /** Particles spawned when food is eaten. */
  eatParticles: number;
  /** Radial speed lines around a boosting player head. */
  speedLines: boolean;
  /** Particle effects streaming off a boosting snake (aura stays on). */
  boostParticles: boolean;
  /** Soft drop shadows / backdrop blur on HUD panels. */
  uiShadows: boolean;
}

export const VISUAL_PROFILE: Readonly<VisualProfile> = Object.freeze({
  ambientParticles: 64,
  burstParticles: 36,
  eatParticles: 5,
  speedLines: true,
  boostParticles: true,
  uiShadows: true,
});

export const PERFORMANCE_PROFILE: Readonly<VisualProfile> = Object.freeze({
  ambientParticles: 16,
  burstParticles: 12,
  eatParticles: 0,
  speedLines: false,
  boostParticles: false,
  uiShadows: false,
});

/** The profile is chosen by the player only; nothing about the device changes it. */
export function visualProfile(performanceMode: boolean): Readonly<VisualProfile> {
  return performanceMode ? PERFORMANCE_PROFILE : VISUAL_PROFILE;
}
