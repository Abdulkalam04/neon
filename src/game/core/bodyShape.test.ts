import { describe, expect, it } from "vitest";
import {
  bodySegmentCount,
  bodyWorldLength,
  CFG,
  createGame,
  DT,
  growthZoomFactor,
  segmentSpacing,
  snakeRadius,
  update,
} from "./index";
import { advanceBody } from "./motion";
import { spawnSnake } from "./state";

describe("snake body shape as it grows", () => {
  it("keeps small snakes unchanged and big ones a sensible size for the arena", () => {
    for (const l of [CFG.startLength, 50, 100]) expect(bodySegmentCount(l)).toBe(l);
    // A huge snake used to be 30k+ units long in a 6k-wide arena.
    expect(bodyWorldLength(1000)).toBeLessThan(4000);
    expect(bodyWorldLength(CFG.maxSegments)).toBeLessThan(CFG.worldRadius * 2);
    // Still always gets longer as it grows.
    let prev = 0;
    for (let l = 20; l <= 3000; l += 10) {
      const w = bodyWorldLength(l);
      expect(w).toBeGreaterThanOrEqual(prev);
      prev = w;
    }
  });

  it("looks alike small or big: on-screen thickness only grows gently", () => {
    const onScreen = (l: number) => snakeRadius(l) * growthZoomFactor(l);
    const small = onScreen(CFG.startLength);
    expect(onScreen(100) / small).toBeLessThan(1.5);
    expect(onScreen(500) / small).toBeLessThan(2);
    for (let l = 20; l <= CFG.maxSegments; l += 50) expect(onScreen(l) / small).toBeLessThan(2.7);
    expect(onScreen(500)).toBeGreaterThan(small); // bigger still reads as bigger
  });

  it("never zooms the arena out so far it looks miniature", () => {
    // The view may widen from 900 to at most ~1500 world units however big you get.
    for (let l = 20; l <= CFG.maxSegments; l += 50) {
      expect(900 / growthZoomFactor(l)).toBeLessThanOrEqual(1500 + 1e-6);
    }
  });

  it("grows the tail outward instead of stacking new points on the tip", () => {
    const state = createGame({ difficulty: "easy", seed: 2, noPlayer: true, bots: 0 });
    const s = spawnSnake(state, { name: "t", isPlayer: true, hue: 0, at: { x: 0, y: 0 } });
    s.length = 60; // a big meal: 40 new points needed at once
    advanceBody(s, DT);
    const sp = segmentSpacing(snakeRadius(s.length));
    const body = s.body;
    expect(body).toHaveLength(60);
    for (let i = 1; i < body.length; i++) {
      const d = Math.hypot(body[i]!.x - body[i - 1]!.x, body[i]!.y - body[i - 1]!.y);
      // No two neighbouring points on top of each other anywhere (the old
      // behaviour put all 40 new points on the same spot).
      expect(d).toBeGreaterThan(sp * 0.25);
    }
  });

  it("never piles up points at the tail while eating continuously", () => {
    const state = createGame({ difficulty: "easy", seed: 5, noPlayer: false, bots: 0 });
    const me = state.snakes.find((x) => x.id === state.playerId)!;
    for (let t = 0; t < 600; t++) {
      me.growth += 0.6; // eating steadily
      update(state, { [me.id]: { angle: t * 0.004, boost: false } }, DT);
      if (!me.alive) break;
      const n = me.body.length;
      const a = me.body[n - 1]!;
      const b = me.body[n - 2]!;
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0.5);
    }
    expect(me.length).toBeGreaterThan(100);
    expect(me.body.length).toBe(bodySegmentCount(me.length));
  });
});
