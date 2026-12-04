import { describe, expect, it } from "vitest";
import { STUCK_WINDOW_TICKS, thinkBots, type WorldGrids } from "./ai";
import { CFG, createGame, DIFFICULTY, DT, SEGMENT_STRIDE, update } from "./index";
import { createGrid, gridInsert } from "./grid";
import { spawnSnake } from "./state";

describe("bot collision avoidance", () => {
  it("steers away from a large snake body across grid cells", () => {
    const state = createGame({
      difficulty: "easy",
      seed: 1,
      noPlayer: true,
      bots: 0,
    });
    const bot = spawnSnake(state, {
      name: "bot",
      isPlayer: false,
      hue: 0,
      at: { x: 5, y: 0 },
      length: CFG.startLength,
    });
    const obstacle = spawnSnake(state, {
      name: "large",
      isPlayer: false,
      hue: 180,
      at: { x: 121, y: 0 },
      length: CFG.maxSegments,
    });
    obstacle.body = [{ x: 121, y: 0 }];
    bot.angle = 0;
    bot.ai!.targetAngle = 0;
    state.tick = (DIFFICULTY.easy.think - (bot.id % DIFFICULTY.easy.think)) % DIFFICULTY.easy.think;
    state.orbs = [{ id: 10000, x: 100, y: 0, r: 4, value: 1, hue: 0 }];

    const grids: WorldGrids = {
      bodies: createGrid(CFG.gridCell, state.worldRadius),
      orbs: createGrid(CFG.gridCell, state.worldRadius),
    };
    for (let snakeIndex = 0; snakeIndex < state.snakes.length; snakeIndex++) {
      const snake = state.snakes[snakeIndex]!;
      for (let segmentIndex = 0; segmentIndex < snake.body.length; segmentIndex++) {
        const segment = snake.body[segmentIndex]!;
        gridInsert(grids.bodies, segment.x, segment.y, snakeIndex * 4096 + segmentIndex);
      }
    }
    gridInsert(grids.orbs, 100, 0, 0);

    thinkBots(state, grids);

    expect(bot.ai!.targetAngle).not.toBe(0);
  });
});

function gridsFor(state: ReturnType<typeof createGame>): WorldGrids {
  const grids: WorldGrids = {
    bodies: createGrid(CFG.gridCell, state.worldRadius),
    orbs: createGrid(CFG.gridCell, state.worldRadius),
  };
  state.snakes.forEach((snake, si) =>
    snake.body.forEach((p, seg) => gridInsert(grids.bodies, p.x, p.y, si * SEGMENT_STRIDE + seg)),
  );
  state.orbs.forEach((o, oi) => gridInsert(grids.orbs, o.x, o.y, oi));
  return grids;
}

/** An empty hard arena with one bot heading east at the origin, ready to think. */
function arena(length = 60) {
  const state = createGame({ difficulty: "hard", seed: 7, noPlayer: true, bots: 0 });
  state.orbs = [];
  const bot = spawnSnake(state, {
    name: "b",
    isPlayer: false,
    hue: 0,
    at: { x: 0, y: 0 },
    length,
  });
  bot.angle = 0;
  bot.body = bot.body.map((_, i) => ({ x: -i * 5, y: 0 }));
  const think = DIFFICULTY.hard.think;
  state.tick = (think - (bot.id % think)) % think;
  return { state, bot };
}

function straightSnake(
  state: ReturnType<typeof createGame>,
  x: number,
  y: number,
  angle: number,
  length: number,
  isPlayer = false,
) {
  const s = spawnSnake(state, { name: "o", isPlayer, hue: 90, at: { x, y }, length });
  s.angle = angle;
  s.body = Array.from({ length: 30 }, (_, i) => ({
    x: x - Math.cos(angle) * i * 6,
    y: y - Math.sin(angle) * i * 6,
  }));
  return s;
}

describe("bot behaviour", () => {
  it("flees a much bigger snake heading at it", () => {
    for (let seed = 0; seed < 8; seed++) {
      const { state, bot } = arena(40);
      state.seed = seed + 1;
      straightSnake(state, 220, 0, Math.PI, 600); // big head coming straight at us
      thinkBots(state, gridsFor(state));
      if (bot.ai!.mode !== "flee") continue; // caution roll failed this seed
      // Heading must point away from the threat (negative x component).
      expect(Math.cos(bot.ai!.targetAngle)).toBeLessThan(0.2);
      return;
    }
    throw new Error("hard bot never noticed the threat");
  });

  it("hunts a smaller player by aiming ahead of its head (cut-off)", () => {
    for (let seed = 0; seed < 20; seed++) {
      const { state, bot } = arena(400);
      state.seed = seed + 1;
      const prey = straightSnake(state, 300, 300, 0, 30, true); // moving east, north-east of us
      thinkBots(state, gridsFor(state));
      if (bot.ai!.mode !== "hunt") continue;
      expect(bot.ai!.targetId).toBe(prey.id);
      const direct = Math.atan2(300, 300);
      // Aims further east than the head itself: a cut-off, not a tail chase.
      expect(bot.ai!.targetAngle).toBeLessThan(direct);
      return;
    }
    throw new Error("hard bot never hunted");
  });

  it("turns back inwards near the boundary", () => {
    const { state, bot } = arena(40);
    const R = state.worldRadius;
    bot.body = bot.body.map((_, i) => ({ x: R - 120 - i * 5, y: 0 }));
    thinkBots(state, gridsFor(state));
    expect(bot.ai!.mode).toBe("wall");
    expect(Math.cos(bot.ai!.targetAngle)).toBeLessThan(0);
  });

  it("goes for nearby food", () => {
    const { state, bot } = arena(40);
    state.orbs = [{ id: 1, x: 0, y: 200, r: 6, value: 1, hue: 0 }];
    thinkBots(state, gridsFor(state));
    if (bot.ai!.mode === "hunt" || bot.ai!.mode === "flee") return; // nobody else around
    expect(bot.ai!.mode).toBe("food");
    expect(bot.ai!.targetAngle).toBeCloseTo(Math.PI / 2, 1);
  });

  it("detects circling and straightens out", () => {
    const { state, bot } = arena(40);
    const brain = bot.ai!;
    const think = DIFFICULTY.hard.think;
    // Fake a bot spinning on the spot: angle advances, head stays put.
    for (let t = 0; t <= STUCK_WINDOW_TICKS + think; t += think) {
      bot.angle += 0.5;
      thinkBots(state, gridsFor(state));
      state.tick += think;
    }
    expect(brain.escapeUntil).toBeGreaterThan(state.tick - think);
    thinkBots(state, gridsFor(state));
    expect(brain.mode).toBe("escape");
  });

  it("in a full arena no bot gets stuck circling in one spot for 10 seconds", () => {
    const state = createGame({ difficulty: "hard", seed: 21, noPlayer: true });
    const history = new Map<number, { x: number; y: number }[]>();
    for (let t = 0; t < 60 * 25; t++) {
      update(state, {}, DT);
      if (t % 60 !== 0) continue;
      for (const s of state.snakes) {
        if (!s.alive) continue;
        const h = history.get(s.id) ?? [];
        h.push({ x: s.body[0]!.x, y: s.body[0]!.y });
        history.set(s.id, h);
      }
    }
    for (const [, samples] of history) {
      for (let i = 10; i < samples.length; i++) {
        const window = samples.slice(i - 10, i + 1);
        const cx = window.reduce((a, p) => a + p.x, 0) / window.length;
        const cy = window.reduce((a, p) => a + p.y, 0) / window.length;
        const spread = Math.max(...window.map((p) => Math.hypot(p.x - cx, p.y - cy)));
        expect(spread).toBeGreaterThan(80);
      }
    }
  }, 20_000);
});
