import { describe, expect, it } from "vitest";
import { thinkBots, type WorldGrids } from "./ai";
import {
  CFG,
  DIFFICULTY,
  drawnSegmentRadius,
  headHitRadius,
  bodyHitRadius,
  SEGMENT_STRIDE,
  snakeRadius,
} from "./config";
import { createGrid, gridInsert } from "./grid";
import { isShielded } from "./motion";
import { createGame, spawnBot, spawnSnake } from "./state";
import type { GameState, Snake } from "./types";
import { update } from "./update";

const DT = 1 / 60;

/** Empty arena with no bots, no respawns and far-away food. */
function arena(): GameState {
  const state = createGame({ difficulty: "normal", seed: 3, noPlayer: true });
  state.snakes = [];
  state.respawnAt = [];
  state.orbs = Array.from({ length: CFG.orbTarget }, (_, i) => ({
    id: 900_000 + i,
    x: -2800,
    y: (i % 200) - 100,
    r: 4,
    value: 0.2,
    hue: 0,
  }));
  return state;
}

function addSnake(
  state: GameState,
  name: string,
  isPlayer: boolean,
  points: { x: number; y: number }[],
  angle: number,
  length = points.length,
): Snake {
  const s = spawnSnake(state, { name, isPlayer, hue: 0, at: points[0]!, length });
  s.body = points.map((p) => ({ ...p }));
  s.length = length;
  s.angle = angle;
  s.spawnTick = -CFG.spawnShieldTicks; // no spawn shield unless a test wants it
  if (s.ai) s.ai = { targetAngle: angle, boost: false };
  return s;
}

/** A straight vertical wall of body segments at x, centred on y=0. */
const verticalBody = (x: number, n = 40, spacing = 5) =>
  Array.from({ length: n }, (_, i) => ({ x, y: -((n - 1) * spacing) / 2 + i * spacing }));
/** A snake lying along +x behind its head. */
const horizontalBody = (headX: number, y: number, n = 20, spacing = 5) =>
  Array.from({ length: n }, (_, i) => ({ x: headX - i * spacing, y }));

describe("collision radii match the drawn bodies", () => {
  it("uses ~0.9-1.0 of the visible radius for heads and bodies", () => {
    const r = snakeRadius(80);
    expect(headHitRadius(r) / drawnSegmentRadius(r, 0, 80)).toBeGreaterThanOrEqual(0.9);
    expect(headHitRadius(r) / drawnSegmentRadius(r, 0, 80)).toBeLessThanOrEqual(1);
    for (const i of [1, 40, 79]) {
      const ratio = bodyHitRadius(r, i, 80) / drawnSegmentRadius(r, i, 80);
      expect(ratio).toBeGreaterThanOrEqual(0.9);
      expect(ratio).toBeLessThanOrEqual(1);
    }
  });

  it("kills a head that visibly overlaps a body (the old 0.8x radii let it pass)", () => {
    const state = arena();
    const player = addSnake(state, "P", true, horizontalBody(0, 0), 0);
    const r = snakeRadius(player.length);
    const rb = snakeRadius(40);
    // Body segment placed so the circles overlap visually by ~12%.
    const visibleTouch = drawnSegmentRadius(r, 0, 20) + drawnSegmentRadius(rb, 20, 40);
    const wallX = player.body[0]!.x + CFG.speed * DT + visibleTouch * 0.88;
    const bot = addSnake(state, "B", false, verticalBody(wallX), Math.PI / 2, 40);
    bot.ai = { targetAngle: Math.PI / 2, boost: false };
    // Old rule: 0.8 * r + 0.8 * r. The new distance is beyond it.
    expect(visibleTouch * 0.88).toBeGreaterThan(0.8 * r + 0.8 * rb);
    update(state, { [player.id]: { angle: 0, boost: false } }, DT);
    expect(player.alive).toBe(false);
    expect(bot.alive).toBe(true);
    expect(bot.kills).toBe(1);
  });
});

describe("tunnelling", () => {
  it("a boosting head cannot skip through a body during a long tick (swept test)", () => {
    const state = arena();
    const player = addSnake(state, "P", true, horizontalBody(0, 0, 20), 0, 20);
    // 0.13 s at boost speed is ~49 px: from 23 px before the wall to 26 px past it,
    // so neither the start nor the end position overlaps the body.
    const dt = 0.13;
    const wallX = 23;
    const bot = addSnake(state, "B", false, verticalBody(wallX, 20, 2), Math.PI / 2, 20);
    const hr = headHitRadius(snakeRadius(player.length));
    const br = bodyHitRadius(snakeRadius(bot.length), 10, 20);
    expect(wallX).toBeGreaterThan(hr + br);
    expect(CFG.boostSpeed * dt - wallX).toBeGreaterThan(hr + br);
    update(state, { [player.id]: { angle: 0, boost: true } }, dt);
    expect(player.length).toBeLessThan(20); // it was boosting (boost costs length)
    expect(player.alive).toBe(false);
  });

  it("boosting through a thin tail at 60 Hz always collides", () => {
    for (let offset = 0; offset < 7; offset += 0.5) {
      const state = arena();
      const player = addSnake(state, "P", true, horizontalBody(-40 - offset, 0, 60), 0, 60);
      const bot = addSnake(state, "B", false, verticalBody(0, 40), Math.PI / 2, 300);
      let died = false;
      for (let t = 0; t < 30 && !died; t++) {
        update(state, { [player.id]: { angle: 0, boost: true } }, DT);
        died = !player.alive;
      }
      expect(died, `offset ${offset}`).toBe(true);
      expect(bot.alive).toBe(true);
    }
  });
});

describe("slither rules", () => {
  it("never collides with its own body", () => {
    const state = arena();
    const n = 120;
    // A tight spiral where the head sits on top of its own body.
    const points = Array.from({ length: n }, (_, i) => ({
      x: Math.cos(i * 0.35) * (20 + i * 0.2),
      y: Math.sin(i * 0.35) * (20 + i * 0.2),
    }));
    const player = addSnake(state, "P", true, points, 0, n);
    for (let i = 0; i < 120; i++)
      update(state, { [player.id]: { angle: i * 0.2, boost: false } }, DT);
    expect(player.alive).toBe(true);
  });

  it("head-to-head: the longer snake wins and gets the kill", () => {
    const state = arena();
    const big = addSnake(state, "Big", false, horizontalBody(-8, 0, 80), 0, 80);
    const small = addSnake(
      state,
      "Small",
      false,
      Array.from({ length: 30 }, (_, i) => ({ x: 8 + i * 5, y: 0 })),
      Math.PI,
      30,
    );
    small.ai = { targetAngle: Math.PI, boost: false };
    update(state, {}, DT);
    expect(big.alive).toBe(true);
    expect(small.alive).toBe(false);
    expect(big.kills).toBe(1);
  });

  it("a dead snake's body stops colliding immediately and becomes food", () => {
    const state = arena();
    // Victim dies at the wall this tick...
    const victim = addSnake(
      state,
      "Victim",
      true,
      Array.from({ length: 60 }, (_, i) => ({ x: state.worldRadius + 5 - i * 5, y: 0 })),
      0,
      60,
    );
    // ...while another head is driving into the victim's body at the same time.
    const bodyX = victim.body[30]!.x;
    const rider = addSnake(
      state,
      "Rider",
      false,
      Array.from({ length: 20 }, (_, i) => ({ x: bodyX, y: -14 - i * 5 })),
      Math.PI / 2,
      20,
    );
    rider.ai = { targetAngle: Math.PI / 2, boost: false };
    const orbsBefore = state.orbs.length;
    update(state, { [victim.id]: { angle: 0, boost: false } }, DT);
    expect(victim.alive).toBe(false);
    expect(rider.alive).toBe(true);
    expect(state.orbs.filter((o) => o.kind === "death").length).toBeGreaterThan(0);
    expect(state.orbs.length).toBeGreaterThan(orbsBefore);
    // And on later ticks the rider passes straight through where the body was.
    for (let i = 0; i < 20; i++) update(state, {}, DT);
    expect(rider.alive).toBe(true);
  });

  it("a just-spawned snake is shielded: its body can't kill and it can't be killed", () => {
    const state = arena();
    state.tick = 1000;
    const fresh = addSnake(state, "Fresh", false, verticalBody(24, 40), Math.PI / 2, 40);
    fresh.spawnTick = state.tick;
    const player = addSnake(state, "P", true, horizontalBody(0, 0), 0);
    update(state, { [player.id]: { angle: 0, boost: false } }, DT);
    expect(player.alive).toBe(true);
    expect(fresh.alive).toBe(true);
    // Once the shield runs out, the same situation is deadly.
    const state2 = arena();
    state2.tick = 1000;
    const old = addSnake(state2, "Old", false, verticalBody(24, 40), Math.PI / 2, 40);
    old.spawnTick = state2.tick - CFG.spawnShieldTicks;
    const player2 = addSnake(state2, "P", true, horizontalBody(0, 0), 0);
    update(state2, { [player2.id]: { angle: 0, boost: false } }, DT);
    expect(player2.alive).toBe(false);
  });

  it("keeps the grid payload packing valid", () => {
    expect(CFG.maxSegments).toBeLessThan(SEGMENT_STRIDE);
  });
});

describe("bots and bodies", () => {
  function gridsFor(state: GameState): WorldGrids {
    const grids: WorldGrids = {
      bodies: createGrid(CFG.gridCell, state.worldRadius),
      orbs: createGrid(CFG.gridCell, state.worldRadius),
    };
    state.snakes.forEach((snake, si) =>
      snake.body.forEach((p, i) => gridInsert(grids.bodies, p.x, p.y, si * SEGMENT_STRIDE + i)),
    );
    state.orbs.forEach((o, i) => gridInsert(grids.orbs, o.x, o.y, i));
    return grids;
  }

  it("does not swerve away from its own body (it can't collide with it)", () => {
    const state = arena();
    state.orbs = [{ id: 1, x: 200, y: 0, r: 6, value: 1, hue: 0 }];
    // Bot whose own tail loops back across the path to the food.
    const loop = [
      ...horizontalBody(0, 0, 30),
      ...Array.from({ length: 40 }, (_, i) => ({ x: -145 + i * 6, y: 60 - i * 2 })),
      ...Array.from({ length: 30 }, (_, i) => ({ x: 90, y: -40 + i * 4 })),
    ];
    const bot = addSnake(state, "Bot", false, loop, 0, loop.length);
    state.tick =
      (DIFFICULTY.normal.think - (bot.id % DIFFICULTY.normal.think)) % DIFFICULTY.normal.think;
    thinkBots(state, gridsFor(state));
    expect(bot.ai!.targetAngle).toBeCloseTo(0, 1);
  });

  it("steers away from another snake's body in front of it", () => {
    const state = arena();
    state.orbs = [{ id: 1, x: 200, y: 0, r: 6, value: 1, hue: 0 }];
    const bot = addSnake(state, "Bot", false, horizontalBody(0, 0, 30), 0, 30);
    addSnake(state, "Wall", false, verticalBody(60, 80), Math.PI / 2, 80);
    state.tick =
      (DIFFICULTY.normal.think - (bot.id % DIFFICULTY.normal.think)) % DIFFICULTY.normal.think;
    thinkBots(state, gridsFor(state));
    expect(Math.abs(bot.ai!.targetAngle)).toBeGreaterThan(0.5);
  });
});

describe("bots never pass through each other", () => {
  it("bots have no spawn shield; only humans do", () => {
    const s = createGame({ difficulty: "hard", seed: 4 });
    for (const sn of s.snakes) {
      expect(isShielded(sn, s.tick)).toBe(sn.isPlayer);
    }
  });

  it("spawns bots in clear space, away from other bodies", () => {
    const s = createGame({ difficulty: "hard", seed: 8, noPlayer: true });
    for (let t = 0; t < 600; t++) update(s, {}, DT);
    for (let k = 0; k < 10; k++) {
      const bot = spawnBot(s);
      let minGap = Infinity;
      for (const other of s.snakes) {
        if (other === bot || !other.alive) continue;
        const r = snakeRadius(other.length) + snakeRadius(bot.length);
        for (const p of bot.body)
          for (const q of other.body)
            minGap = Math.min(minGap, Math.hypot(p.x - q.x, p.y - q.y) - r);
      }
      expect(minGap).toBeGreaterThan(0);
    }
  });

  it("in a busy hard arena no head ever sits inside another body without a death", () => {
    const s = createGame({ difficulty: "hard", seed: 2, noPlayer: true });
    let overlaps = 0;
    for (let t = 0; t < 60 * 30; t++) {
      update(s, {}, DT);
      for (const a of s.snakes) {
        if (!a.alive) continue;
        const h = a.body[0]!;
        const hr = headHitRadius(snakeRadius(a.length));
        for (const b of s.snakes) {
          if (b === a || !b.alive) continue;
          const r = snakeRadius(b.length);
          for (let i = 1; i < b.body.length; i++) {
            const p = b.body[i]!;
            const rr = hr + bodyHitRadius(r, i, b.body.length);
            if ((p.x - h.x) ** 2 + (p.y - h.y) ** 2 < rr * rr * 0.8) {
              overlaps++;
              break;
            }
          }
        }
      }
    }
    expect(overlaps).toBe(0);
  }, 30_000);
});
