import { describe, expect, it } from "vitest";
import { PERFORMANCE_PROFILE, VISUAL_PROFILE } from "@/lib/qualityProfile";
import {
  clearEffects,
  createEffects,
  drawEffects,
  MAX_PARTICLES,
  spawnDeathBurst,
  spawnEatPop,
} from "./effects";
import { HEX_SIZE, traceHexGrid, WAVE_AMPLITUDE, wavyBody } from "./renderGame";

function fakeCtx() {
  const calls: string[] = [];
  const handler: ProxyHandler<object> = {
    get: (_t, key) => (key === "calls" ? calls : () => calls.push(String(key))),
    set: () => true,
  };
  return new Proxy({}, handler) as unknown as CanvasRenderingContext2D & { calls: string[] };
}

describe("effects", () => {
  it("spawns eat pops and death bursts, scaled by the visual profile", () => {
    const fx = createEffects();
    spawnEatPop(fx, 0, 0, 120, 0, VISUAL_PROFILE);
    expect(fx.particles.length).toBe(VISUAL_PROFILE.eatParticles + 1);
    clearEffects(fx);
    spawnDeathBurst(fx, 0, 0, 120, 100, 0, VISUAL_PROFILE);
    const full = fx.particles.length;
    clearEffects(fx);
    spawnDeathBurst(fx, 0, 0, 120, 100, 0, PERFORMANCE_PROFILE);
    expect(fx.particles.length).toBeLessThan(full);
    expect(fx.particles.length).toBeGreaterThan(0); // still a visible burst
  });

  it("caps live particles and recycles expired ones", () => {
    const fx = createEffects();
    for (let i = 0; i < 200; i++) spawnDeathBurst(fx, 0, 0, 0, 2000, 0, VISUAL_PROFILE);
    expect(fx.particles.length).toBeLessThanOrEqual(MAX_PARTICLES);
    drawEffects(fakeCtx(), fx, 10_000, 1);
    expect(fx.particles.length).toBe(0);
    expect(fx.pool.length).toBeGreaterThan(0);
  });
});

describe("arena background and snake wave", () => {
  it("covers the view with hex cells", () => {
    const ctx = fakeCtx();
    const cells = traceHexGrid(ctx, HEX_SIZE, -500, -300, 500, 300);
    const w = Math.sqrt(3) * HEX_SIZE;
    expect(cells).toBeGreaterThanOrEqual(Math.ceil(1000 / w) * Math.ceil(600 / (HEX_SIZE * 1.5)));
    expect(ctx.calls.filter((c) => c === "moveTo")).toHaveLength(cells);
  });

  it("waves the body slightly but leaves the head (and eyes) in place", () => {
    const pts = Array.from({ length: 40 }, (_, i) => ({ x: -i * 6, y: 0 }));
    const r = 20;
    for (const time of [0, 333, 1200]) {
      const out = wavyBody(pts, r, time, []);
      expect(out[0]!.x + 0).toBe(0);
      expect(out[0]!.y + 0).toBe(0);
      for (let i = 0; i < pts.length; i++) {
        expect(Math.abs(out[i]!.y)).toBeLessThanOrEqual(r * WAVE_AMPLITUDE + 1e-9);
        expect(out[i]!.x).toBeCloseTo(pts[i]!.x, 6);
      }
    }
    // The input body is never modified (physics bodies stay exact).
    expect(pts.every((p) => p.y === 0)).toBe(true);
  });
});

describe("food sprite cache", () => {
  it("builds each colour once and never rebuilds while playing", async () => {
    const { orbSprite, orbSpriteBuildCount, orbSpriteKey, ORB_SPRITE_HUES } =
      await import("./renderGame");
    const keys = new Set<number>();
    for (let h = -360; h < 720; h += 0.7) keys.add(orbSpriteKey(h));
    expect(keys.size).toBe(ORB_SPRITE_HUES);
    // Simulate many frames drawing food of every hue.
    for (let frame = 0; frame < 20; frame++) for (let h = 0; h < 360; h += 3) orbSprite(h);
    // The old 24-slot cache rebuilt sprites every frame (thousands of builds here).
    expect(orbSpriteBuildCount()).toBeLessThanOrEqual(ORB_SPRITE_HUES);
    expect(orbSprite(17)).toBe(orbSprite(17));
  });
});
