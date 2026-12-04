import type { GameState, Snake, Vec } from "@/game/core/types";

/**
 * Render interpolation for the fixed 60 Hz simulation.
 *
 * Before every simulation tick the client records each snake's body. At render
 * time the drawn snake is a blend of that previous tick and the current one
 * (`alpha` from the fixed stepper), so a 120/144 Hz display shows smooth motion
 * instead of repeating the same tick on several frames. Segment indices are
 * stable between ticks (the chain constraint moves points, it never shifts
 * them), so a per-index lerp is exact.
 */
interface PreviousBody {
  xy: Float32Array;
  length: number;
  angle: number;
  seen: number;
}

export interface RenderInterpolator {
  previous: Map<number, PreviousBody>;
  generation: number;
  view: GameState;
  snakes: Snake[];
  pool: Snake[];
}

export function createRenderInterpolator(): RenderInterpolator {
  const snakes: Snake[] = [];
  return {
    previous: new Map(),
    generation: 0,
    snakes,
    pool: [],
    view: {
      tick: 0,
      seed: 0,
      worldRadius: 0,
      difficulty: "normal",
      snakes,
      orbs: [],
      nextId: 0,
      playerId: 0,
      events: [],
      respawnAt: [],
      botTarget: 0,
    },
  };
}

/** Call immediately before each `update()`; remembers where every snake was. */
export function capturePreviousTick(interp: RenderInterpolator, state: GameState) {
  const generation = ++interp.generation;
  for (const snake of state.snakes) {
    if (!snake.alive) continue;
    let prev = interp.previous.get(snake.id);
    const needed = snake.body.length * 2;
    if (!prev || prev.xy.length < needed) {
      prev = {
        xy: new Float32Array(Math.max(64, needed * 2)),
        length: 0,
        angle: 0,
        seen: generation,
      };
      interp.previous.set(snake.id, prev);
    }
    const xy = prev.xy;
    const body = snake.body;
    for (let i = 0; i < body.length; i++) {
      xy[i * 2] = body[i]!.x;
      xy[i * 2 + 1] = body[i]!.y;
    }
    prev.length = body.length;
    prev.angle = snake.angle;
    prev.seen = generation;
  }
  // Forget snakes that disappeared a while ago.
  if (generation % 120 === 0) {
    for (const [id, prev] of interp.previous) {
      if (generation - prev.seen > 120) interp.previous.delete(id);
    }
  }
}

function lerpAngle(a: number, b: number, t: number) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function acquireSnake(interp: RenderInterpolator, index: number): Snake {
  let snake = interp.pool[index];
  if (!snake) {
    snake = {
      id: 0,
      name: "",
      isPlayer: false,
      hue: 0,
      skinIndex: 0,
      alive: true,
      angle: 0,
      body: [],
      length: 0,
      growth: 0,
      boosting: false,
      boostAcc: 0,
      kills: 0,
      ai: null,
    };
    interp.pool[index] = snake;
  }
  return snake;
}

/**
 * Returns a GameState view for the renderer with snake bodies blended between
 * the previous and current tick. Orbs, tick and ids are shared with `state`.
 */
export function interpolatedView(
  interp: RenderInterpolator,
  state: GameState,
  alpha: number,
): GameState {
  const t = Math.max(0, Math.min(1, alpha));
  const out = interp.snakes;
  out.length = 0;
  for (const source of state.snakes) {
    if (!source.alive) {
      continue;
    }
    const target = acquireSnake(interp, out.length);
    target.id = source.id;
    target.name = source.name;
    target.isPlayer = source.isPlayer;
    target.hue = source.hue;
    target.skinIndex = source.skinIndex;
    target.alive = source.alive;
    target.length = source.length;
    target.growth = source.growth;
    target.boosting = source.boosting;
    target.kills = source.kills;
    target.spawnTick = source.spawnTick;
    const prev = interp.previous.get(source.id);
    target.angle = prev ? lerpAngle(prev.angle, source.angle, t) : source.angle;
    const body = target.body;
    const sb = source.body;
    const prevLen = prev ? prev.length : 0;
    for (let i = 0; i < sb.length; i++) {
      const p: Vec = body[i] ?? (body[i] = { x: 0, y: 0 });
      const cur = sb[i]!;
      if (i < prevLen) {
        const px = prev!.xy[i * 2]!;
        const py = prev!.xy[i * 2 + 1]!;
        p.x = px + (cur.x - px) * t;
        p.y = py + (cur.y - py) * t;
      } else {
        p.x = cur.x;
        p.y = cur.y;
      }
    }
    body.length = sb.length;
    out.push(target);
  }
  const view = interp.view;
  view.tick = state.tick;
  view.seed = state.seed;
  view.worldRadius = state.worldRadius;
  view.difficulty = state.difficulty;
  view.orbs = state.orbs;
  view.playerId = state.playerId;
  view.events = state.events;
  view.nextId = state.nextId;
  view.snakes = out;
  return view;
}
