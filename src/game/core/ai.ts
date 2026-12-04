import {
  bodyHitRadius,
  CFG,
  DIFFICULTY,
  headHitRadius,
  MAX_BODY_HIT_RADIUS,
  SEGMENT_STRIDE,
  snakeRadius,
} from "./config";
import { gridQuery, type Grid } from "./grid";
import { angDiff } from "./motion";
import { rand } from "./rng";
import type { BotBrain, BotMode, GameState, Snake } from "./types";

export interface WorldGrids {
  bodies: Grid; // payload: snakeIndex * SEGMENT_STRIDE + segmentIndex
  orbs: Grid; // payload: orb index
}

/** Window over which a bot's turning is measured to detect circling. */
export const STUCK_WINDOW_TICKS = 150;
/** Turning more than this (radians) within a window = going round in circles. */
export const STUCK_TURN = Math.PI * 3;
export const ESCAPE_TICKS = 75;
const HUNT_COMMIT_TICKS = 150;

const PROBE_OFFSETS = [
  0,
  0.35,
  -0.35,
  0.7,
  -0.7,
  1.05,
  -1.05,
  1.5,
  -1.5,
  2,
  -2,
  2.6,
  -2.6,
  Math.PI,
];

/**
 * Bot brain, run every `think` ticks per bot (staggered by id). Priorities:
 * escape from circling > walls > flee bigger snakes > hunt / cut off smaller
 * ones (players included) > death drops and food > wander. Whatever the goal,
 * the final heading is checked against walls and other bodies with a fan of
 * probes. Pure and seeded: all randomness comes from the state's RNG.
 */
export function thinkBots(state: GameState, grids: WorldGrids) {
  const diff = DIFFICULTY[state.difficulty];

  for (let idx = 0; idx < state.snakes.length; idx++) {
    const s = state.snakes[idx]!;
    if (!s.alive || !s.ai) continue;
    if ((state.tick + s.id) % diff.think !== 0) continue;
    thinkBot(state, grids, s, idx);
  }
}

function thinkBot(state: GameState, grids: WorldGrids, s: Snake, idx: number) {
  const diff = DIFFICULTY[state.difficulty];
  const brain = s.ai!;
  const h = s.body[0]!;
  const r = snakeRadius(s.length);
  const canBoost = diff.boost && s.length > CFG.minBoostLength * 2.5;
  const R = state.worldRadius;
  const distCenter = Math.hypot(h.x, h.y);

  trackCircling(state, s, brain);

  let desired: number;
  let mode: BotMode;
  let boost = false;

  if (brain.escapeUntil !== undefined && state.tick < brain.escapeUntil) {
    mode = "escape";
    desired = brain.escapeAngle ?? s.angle;
  } else if (distCenter > R - (r * diff.look + 260)) {
    // Near the boundary: head back inwards (with a sideways component so bots
    // don't all pile into the centre).
    mode = "wall";
    const inward = Math.atan2(-h.y, -h.x);
    const side = angDiff(s.angle, inward) >= 0 ? 0.5 : -0.5;
    desired = inward + side;
  } else {
    const threat = rand(state) < diff.caution ? findThreat(state, s, diff.fleeRange) : null;
    if (threat) {
      mode = "flee";
      const th = threat.body[0]!;
      const away = Math.atan2(h.y - th.y, h.x - th.x);
      // Flee away from the head but also perpendicular to its heading, so the
      // bot leaves its path instead of racing it.
      const left = threat.angle + Math.PI / 2;
      const right = threat.angle - Math.PI / 2;
      const perp = Math.abs(angDiff(left, away)) < Math.abs(angDiff(right, away)) ? left : right;
      desired = blendAngles(away, perp, 0.4);
      const d = Math.hypot(th.x - h.x, th.y - h.y);
      boost = canBoost && d < diff.fleeRange * 0.6 && rand(state) < diff.boostChance * 1.5;
    } else {
      const prey = pickPrey(state, s, brain);
      if (prey) {
        mode = "hunt";
        const ph = prey.body[0]!;
        const d = Math.hypot(ph.x - h.x, ph.y - h.y);
        // Cut off: aim ahead of the prey's head, further when it is far away.
        const lead = snakeRadius(prey.length) * 6 + d * 0.45;
        const gx = ph.x + Math.cos(prey.angle) * lead;
        const gy = ph.y + Math.sin(prey.angle) * lead;
        desired = Math.atan2(gy - h.y, gx - h.x);
        boost = canBoost && d < 420 && rand(state) < diff.boostChance;
      } else {
        const food = bestFood(state, grids, s);
        if (food) {
          mode = "food";
          desired = Math.atan2(food.y - h.y, food.x - h.x);
          boost = canBoost && food.death && food.d < 500 && rand(state) < diff.boostChance * 0.5;
        } else {
          mode = "wander";
          brain.wander = (brain.wander ?? s.angle) + (rand(state) - 0.5) * 0.9;
          // Drift back towards the middle of the arena when far out.
          desired =
            distCenter > R * 0.55
              ? blendAngles(brain.wander, Math.atan2(-h.y, -h.x), 0.5)
              : brain.wander;
        }
      }
    }
  }

  // Safety: pick the closest heading to `desired` that is clear of walls/bodies.
  const look = r * diff.look;
  let chosen = desired;
  let clear = false;
  for (const off of PROBE_OFFSETS) {
    if (!headingDanger(state, grids, s, idx, desired + off, look, r)) {
      chosen = desired + off;
      clear = true;
      break;
    }
  }
  if (!clear) {
    boost = false;
  } else if (Math.abs(angDiff(chosen, desired)) > 1.2 && mode !== "flee") {
    boost = false; // dodging: don't boost into the unknown
  }

  brain.targetAngle = chosen;
  brain.boost = boost;
  brain.mode = mode;
}

/** Accumulates heading change; a bot that turns too much without getting anywhere escapes. */
function trackCircling(state: GameState, s: Snake, brain: BotBrain) {
  const h = s.body[0]!;
  if (brain.windowStart === undefined) {
    brain.windowStart = state.tick;
    brain.windowX = h.x;
    brain.windowY = h.y;
    brain.turnAcc = 0;
    brain.lastAngle = s.angle;
    return;
  }
  brain.turnAcc = (brain.turnAcc ?? 0) + angDiff(s.angle, brain.lastAngle ?? s.angle);
  brain.lastAngle = s.angle;
  if (state.tick - brain.windowStart < STUCK_WINDOW_TICKS) return;

  const travelled = Math.hypot(h.x - (brain.windowX ?? h.x), h.y - (brain.windowY ?? h.y));
  const expected = (CFG.speed * STUCK_WINDOW_TICKS) / 60;
  const circling = Math.abs(brain.turnAcc) > STUCK_TURN || travelled < expected * 0.25;
  if (circling && !(brain.escapeUntil !== undefined && state.tick < brain.escapeUntil)) {
    // Straighten out: head roughly away from where we've been looping, biased
    // to the arena's centre, for a while.
    const toCenter = Math.atan2(-h.y, -h.x);
    brain.escapeAngle = toCenter + (rand(state) - 0.5) * 1.6;
    brain.escapeUntil = state.tick + ESCAPE_TICKS;
    brain.targetId = undefined;
    brain.wander = brain.escapeAngle;
  }
  brain.windowStart = state.tick;
  brain.windowX = h.x;
  brain.windowY = h.y;
  brain.turnAcc = 0;
}

/** Nearest clearly-bigger snake whose head is close (any snake, human or bot). */
function findThreat(state: GameState, s: Snake, range: number): Snake | null {
  const h = s.body[0]!;
  let best: Snake | null = null;
  let bestD = range;
  for (const o of state.snakes) {
    if (o === s || !o.alive || o.length < s.length * 1.15) continue;
    const oh = o.body[0]!;
    const d = Math.hypot(oh.x - h.x, oh.y - h.y);
    if (d >= bestD) continue;
    // Only worry about heads that are pointing at us (or very close).
    const toUs = Math.atan2(h.y - oh.y, h.x - oh.x);
    if (Math.abs(angDiff(o.angle, toUs)) > 1.3 && d > range * 0.4) continue;
    best = o;
    bestD = d;
  }
  return best;
}

/** Keeps hunting the same snake for a while; otherwise maybe picks a new smaller one. */
function pickPrey(state: GameState, s: Snake, brain: BotBrain): Snake | null {
  const diff = DIFFICULTY[state.difficulty];
  const h = s.body[0]!;
  if (brain.targetId !== undefined && (brain.huntUntil ?? 0) > state.tick) {
    for (const o of state.snakes) {
      if (o.id !== brain.targetId) continue;
      const oh = o.body[0]!;
      if (
        o.alive &&
        o.length < s.length * 0.85 &&
        Math.hypot(oh.x - h.x, oh.y - h.y) < diff.huntRange * 1.3
      ) {
        return o;
      }
    }
    brain.targetId = undefined;
  }
  if (rand(state) >= diff.aggression) return null;
  let best: Snake | null = null;
  let bestScore = 0;
  for (const o of state.snakes) {
    if (o === s || !o.alive || o.length > s.length * 0.8) continue;
    const oh = o.body[0]!;
    const d = Math.hypot(oh.x - h.x, oh.y - h.y);
    if (d > diff.huntRange) continue;
    // Humans are juicier targets (that's what makes bots feel alive).
    const score = (o.isPlayer ? 1.6 : 1) * (1 - d / diff.huntRange) * (0.5 + o.length / s.length);
    if (score > bestScore) {
      bestScore = score;
      best = o;
    }
  }
  if (best) {
    brain.targetId = best.id;
    brain.huntUntil = state.tick + HUNT_COMMIT_TICKS;
  }
  return best;
}

function bestFood(
  state: GameState,
  grids: WorldGrids,
  s: Snake,
): { x: number; y: number; d: number; death: boolean } | null {
  const h = s.body[0]!;
  const ca = Math.cos(s.angle);
  const sa = Math.sin(s.angle);
  let bestScore = 0;
  let best: { x: number; y: number; d: number; death: boolean } | null = null;
  const limit = state.worldRadius - snakeRadius(s.length) * 3;
  gridQuery(grids.orbs, h.x, h.y, 460, (oi) => {
    const o = state.orbs[oi];
    if (!o) return;
    if (o.x * o.x + o.y * o.y > limit * limit) return; // not worth dying at the wall
    const dx = o.x - h.x;
    const dy = o.y - h.y;
    const d = Math.hypot(dx, dy);
    const facing = (dx * ca + dy * sa) / (d || 1);
    const death = o.kind === "death";
    const score = ((o.value * (death ? 2 : 1)) / (d + 40)) * (1.5 + facing);
    if (score > bestScore) {
      bestScore = score;
      best = { x: o.x, y: o.y, d, death };
    }
  });
  return best;
}

/** Would heading `a` run into a wall or another snake's body within `look`? */
function headingDanger(
  state: GameState,
  grids: WorldGrids,
  s: Snake,
  idx: number,
  a: number,
  look: number,
  r: number,
): boolean {
  const h = s.body[0]!;
  const wall = state.worldRadius - r * 2;
  for (const k of [0.3, 0.6, 1]) {
    const px = h.x + Math.cos(a) * look * k;
    const py = h.y + Math.sin(a) * look * k;
    if (px * px + py * py > wall * wall) return true;
    let hit = false;
    gridQuery(grids.bodies, px, py, r * 1.6 + MAX_BODY_HIT_RADIUS, (v) => {
      const si = Math.floor(v / SEGMENT_STRIDE);
      const seg = v % SEGMENT_STRIDE;
      // A snake never collides with its own body, so it must not avoid it either
      // (avoiding it made bots curl up and circle forever).
      if (si === idx) return false;
      const o = state.snakes[si];
      if (!o || !o.alive) return false;
      const p = o.body[seg];
      if (!p) return false;
      const rr =
        headHitRadius(r) + bodyHitRadius(snakeRadius(o.length), seg, o.body.length) + r * 0.6;
      if ((p.x - px) ** 2 + (p.y - py) ** 2 < rr * rr) {
        hit = true;
        return true;
      }
      return false;
    });
    if (hit) return true;
  }
  return false;
}

function blendAngles(a: number, b: number, t: number) {
  return a + angDiff(b, a) * t;
}
