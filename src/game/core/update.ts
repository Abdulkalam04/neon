import { thinkBots, type WorldGrids } from "./ai";
import {
  bodyHitRadius,
  CFG,
  DIFFICULTY,
  headHitRadius,
  MAX_BODY_HIT_RADIUS,
  MAX_ORB_RADIUS,
  SEGMENT_STRIDE,
  snakeRadius,
} from "./config";
import { clearGrid, createGrid, gridInsert, gridQuery } from "./grid";
import { advanceBody, isShielded, pointSegmentDistance, turnToward } from "./motion";
import { rand } from "./rng";
import { addOrb, dropSnakeFood, spawnBot, spawnFood } from "./state";
import type { GameState, Inputs, Snake } from "./types";

interface UpdateScratch {
  grids: WorldGrids;
  eatenOrbs: Set<number>;
  doomedSnakes: Set<number>;
  deadSnakes: [Snake, Snake | null][];
  aliveSnakes: Snake[];
  aliveSnakeIndices: number[];
  /** Head position of each snake (by array index) before this tick's movement. */
  prevHeadX: number[];
  prevHeadY: number[];
}

const updateScratchByState = new WeakMap<GameState, UpdateScratch>();

function getUpdateScratch(state: GameState): UpdateScratch {
  let scratch = updateScratchByState.get(state);
  if (!scratch) {
    scratch = {
      grids: {
        bodies: createGrid(CFG.gridCell, state.worldRadius),
        orbs: createGrid(CFG.gridCell, state.worldRadius),
      },
      eatenOrbs: new Set(),
      doomedSnakes: new Set(),
      deadSnakes: [],
      aliveSnakes: [],
      aliveSnakeIndices: [],
      prevHeadX: [],
      prevHeadY: [],
    };
    updateScratchByState.set(state, scratch);
  }
  return scratch;
}

/**
 * Advances the simulation by dt seconds and returns the state.
 * For performance the state object is updated in place; callers should treat
 * the returned value as the new state. No React, DOM or canvas access here.
 */
export function update(state: GameState, inputs: Inputs, dt: number): GameState {
  const scratch = getUpdateScratch(state);
  state.tick++;
  state.events.length = 0;

  scratch.prevHeadX.length = state.snakes.length;
  scratch.prevHeadY.length = state.snakes.length;
  for (let i = 0; i < state.snakes.length; i++) {
    const s = state.snakes[i]!;
    const h = s.body[0];
    scratch.prevHeadX[i] = h ? h.x : 0;
    scratch.prevHeadY[i] = h ? h.y : 0;
    if (s.alive) moveSnake(state, s, inputs, dt);
  }

  const grids = buildGrids(state, scratch.grids);
  attractFood(state, grids, dt);
  eatFood(state, grids, scratch.eatenOrbs);
  for (const s of state.snakes) if (s.alive) applyGrowth(s, dt);
  const dead = findCollisions(state, grids, scratch);
  for (const [victim, killer] of dead) killSnake(state, victim, killer);

  thinkBots(state, grids);

  // Remove dead bots, schedule replacements, refill food.
  let writeSnake = 0;
  let currentBots = 0;
  for (let i = 0; i < state.snakes.length; i++) {
    const snake = state.snakes[i]!;
    if (!snake.alive && !snake.isPlayer) continue;
    state.snakes[writeSnake++] = snake;
    if (!snake.isPlayer) currentBots++;
  }
  state.snakes.length = writeSnake;

  let writeRespawn = 0;
  for (let i = 0; i < state.respawnAt.length; i++) {
    const tick = state.respawnAt[i]!;
    if (tick > state.tick) state.respawnAt[writeRespawn++] = tick;
    else if (currentBots < state.botTarget) {
      spawnBot(state);
      currentBots++; // count it, or a second replacement gets scheduled
    }
  }
  state.respawnAt.length = writeRespawn;
  // Constant AI population: the number of humans never changes it.
  const targetBots = state.botTarget;
  const missingBots = Math.max(0, targetBots - currentBots - state.respawnAt.length);
  for (let i = 0; i < missingBots; i++) state.respawnAt.push(state.tick + CFG.respawnDelayTicks);
  // Death drops do not count towards the ambient food target, otherwise a big
  // kill would starve the arena of ordinary food until the drops are eaten.
  expireDeathOrbs(state);
  let ambient = 0;
  for (const o of state.orbs) if (o.kind !== "death") ambient++;
  for (let i = 0; i < CFG.foodSpawnPerTick && ambient < CFG.orbTarget; i++, ambient++)
    spawnFood(state);

  return state;
}

function moveSnake(state: GameState, s: Snake, inputs: Inputs, dt: number) {
  let target: number | null;
  let wantBoost: boolean;
  if (s.isPlayer) {
    const inp = inputs[s.id];
    target = inp?.angle ?? null;
    wantBoost = !!inp?.boost;
  } else {
    target = s.ai!.targetAngle;
    wantBoost = s.ai!.boost;
  }
  turnToward(s, target, s.isPlayer ? 1 : DIFFICULTY[state.difficulty].turn, dt);

  s.boosting = wantBoost && s.length > CFG.minBoostLength;
  if (s.boosting) {
    const cost = CFG.boostCost * dt;
    s.length = Math.max(CFG.minBoostLength, s.length - cost);
    s.boostAcc += cost;
    if (s.boostAcc >= CFG.boostDropEvery) {
      s.boostAcc -= CFG.boostDropEvery;
      const t = s.body[s.body.length - 1]!;
      addOrb(
        state,
        t.x + (rand(state) - 0.5) * 10,
        t.y + (rand(state) - 0.5) * 10,
        CFG.boostOrbValue * 0.6,
        s.hue,
      );
    }
  }
  advanceBody(s, dt);
}

function buildGrids(state: GameState, grids: WorldGrids): WorldGrids {
  clearGrid(grids.bodies);
  clearGrid(grids.orbs);
  for (let si = 0; si < state.snakes.length; si++) {
    const snake = state.snakes[si]!;
    if (!snake.alive) continue;
    for (let i = 0; i < snake.body.length; i++)
      gridInsert(grids.bodies, snake.body[i]!.x, snake.body[i]!.y, si * SEGMENT_STRIDE + i);
  }
  for (let i = 0; i < state.orbs.length; i++) {
    const orb = state.orbs[i]!;
    gridInsert(grids.orbs, orb.x, orb.y, i);
  }
  return grids;
}

/**
 * Magnetic food: orbs near a snake's head drift toward it so collecting feels
 * smooth. The pull grows as the orb gets closer (quadratic falloff), never
 * overshoots the head, and is scaled by dt so it is frame-rate independent.
 * Boosting snakes do not attract, otherwise they would instantly re-eat the
 * orbs their boost just dropped.
 */
function attractFood(state: GameState, grids: WorldGrids, dt: number) {
  for (const s of state.snakes) {
    if (!s.alive || s.boosting) continue;
    const h = s.body[0]!;
    const reach = snakeRadius(s.length) + 10;
    const range = reach + CFG.magnetRange;
    gridQuery(grids.orbs, h.x, h.y, range, (oi) => {
      const o = state.orbs[oi]!;
      const dx = h.x - o.x,
        dy = h.y - o.y;
      const d = Math.hypot(dx, dy);
      if (d >= range || d < 1e-6) return;
      const k = 1 - d / range;
      const step = Math.min(d, CFG.magnetSpeed * k * k * dt);
      o.x += (dx / d) * step;
      o.y += (dy / d) * step;
    });
  }
}

function eatFood(state: GameState, grids: WorldGrids, eaten: Set<number>) {
  eaten.clear();
  for (const s of state.snakes) {
    if (!s.alive) continue;
    const h = s.body[0]!;
    const reach = snakeRadius(s.length) + 10;
    // The eat test is `distance < reach + o.r`, so the query must cover the
    // biggest orb radius (death drops reach 26 px). It used to be `reach + 10`,
    // which silently skipped big death orbs whose centre sat in a farther cell.
    gridQuery(grids.orbs, h.x, h.y, reach + MAX_ORB_RADIUS, (oi) => {
      if (eaten.has(oi)) return;
      const o = state.orbs[oi]!;
      const rr = reach + o.r;
      if ((o.x - h.x) ** 2 + (o.y - h.y) ** 2 < rr * rr) {
        eaten.add(oi);
        // Queue the food; applyGrowth() pays it out over the next few ticks so
        // both length and thickness swell smoothly instead of popping.
        s.growth += o.value;
        if (s.isPlayer)
          state.events.push({
            type: "eat",
            snakeId: s.id,
            x: o.x,
            y: o.y,
            value: o.value,
            hue: o.hue,
          });
      }
    });
  }
  if (eaten.size) {
    let write = 0;
    for (let i = 0; i < state.orbs.length; i++) {
      if (eaten.has(i)) continue;
      state.orbs[write++] = state.orbs[i]!;
    }
    state.orbs.length = write;
  }
}

/**
 * Moves pending food into `length` at a rate that scales with how much is
 * pending: small bites are near-instant, a huge death-drop feast is spread over
 * a fraction of a second. Because radius is a function of length this also
 * animates the thickness smoothly. Deterministic (depends only on dt).
 */
function applyGrowth(s: Snake, dt: number) {
  if (s.growth <= 0) return;
  const room = CFG.maxSegments - s.length;
  if (room <= 0) {
    s.growth = 0;
    return;
  }
  const step = Math.min(s.growth, room, (CFG.growBase + s.growth * CFG.growEase) * dt);
  s.length += step;
  s.growth -= step;
}

function expireDeathOrbs(state: GameState) {
  if (state.tick % 30 !== 0) return;
  let any = false;
  for (const o of state.orbs) {
    if (o.kind === "death" && o.born !== undefined && state.tick - o.born > CFG.deathOrbLifeTicks) {
      any = true;
      break;
    }
  }
  if (!any) return;
  let write = 0;
  for (let i = 0; i < state.orbs.length; i++) {
    const orb = state.orbs[i]!;
    if (
      orb.kind === "death" &&
      orb.born !== undefined &&
      state.tick - orb.born > CFG.deathOrbLifeTicks
    ) {
      continue;
    }
    state.orbs[write++] = orb;
  }
  state.orbs.length = write;
}

/**
 * Returns [victim, killer|null] pairs. Slither rules:
 *   - Leaving the arena kills (no killer).
 *   - Head-to-head: the longer snake survives and gets the kill; within one
 *     segment of each other both die.
 *   - A head touching another snake's BODY kills the snake whose head it is.
 *   - A snake never collides with its own body.
 *   - Snakes killed this tick stop colliding immediately; shielded (just
 *     spawned) snakes neither die from nor cause body/head collisions.
 *
 * Hit circles match the drawn body (see drawnSegmentRadius in config.ts) and
 * the head test is SWEPT from last tick's head position to the new one, so a
 * boosting snake cannot tunnel through a thin tail between two ticks.
 */
function findCollisions(
  state: GameState,
  grids: WorldGrids,
  scratch: UpdateScratch,
): [Snake, Snake | null][] {
  const doomed = scratch.doomedSnakes;
  const out = scratch.deadSnakes;
  const alive = scratch.aliveSnakes;
  const aliveIndices = scratch.aliveSnakeIndices;
  doomed.clear();
  out.length = 0;
  alive.length = 0;
  aliveIndices.length = 0;

  // Boundary kills (no killer).
  for (const s of state.snakes) {
    if (!s.alive) continue;
    const h = s.body[0]!;
    if (Math.hypot(h.x, h.y) > state.worldRadius - snakeRadius(s.length)) {
      scheduleCollision(scratch, s, null);
    }
  }

  for (let i = 0; i < state.snakes.length; i++) {
    const snake = state.snakes[i]!;
    if (!snake.alive || doomed.has(snake.id) || isShielded(snake, state.tick)) continue;
    alive.push(snake);
    aliveIndices.push(i);
  }

  // Head-to-head first, so its outcome is committed before head-to-body.
  for (let a = 0; a < alive.length; a++) {
    const sa = alive[a]!;
    const ha = sa.body[0]!;
    const hra = headHitRadius(snakeRadius(sa.length));
    for (let b = a + 1; b < alive.length; b++) {
      const sb = alive[b]!;
      const hb = sb.body[0]!;
      const rr = hra + headHitRadius(snakeRadius(sb.length));
      if ((hb.x - ha.x) ** 2 + (hb.y - ha.y) ** 2 >= rr * rr) continue;
      const lenA = sa.length,
        lenB = sb.length;
      if (Math.abs(lenA - lenB) <= 1) {
        scheduleCollision(scratch, sa, null);
        scheduleCollision(scratch, sb, null);
      } else if (lenA > lenB) scheduleCollision(scratch, sb, sa);
      else scheduleCollision(scratch, sa, sb);
    }
  }

  // Head-to-body, swept along this tick's head movement.
  for (let k = 0; k < alive.length; k++) {
    const s = alive[k]!;
    const si = aliveIndices[k]!;
    if (doomed.has(s.id)) continue;
    const h = s.body[0]!;
    const px = scratch.prevHeadX[si] ?? h.x;
    const py = scratch.prevHeadY[si] ?? h.y;
    const hr = headHitRadius(snakeRadius(s.length));
    const midX = (h.x + px) / 2,
      midY = (h.y + py) / 2;
    const reach = Math.hypot(h.x - px, h.y - py) / 2 + hr + MAX_BODY_HIT_RADIUS;
    let killer: Snake | null = null;
    let best = Infinity;
    gridQuery(grids.bodies, midX, midY, reach, (v) => {
      const oi = Math.floor(v / SEGMENT_STRIDE);
      if (oi === si) return false; // never collide with yourself
      const segIdx = v % SEGMENT_STRIDE;
      if (segIdx === 0) return false; // heads are handled above
      const o = state.snakes[oi]!;
      if (!o.alive || doomed.has(o.id) || isShielded(o, state.tick)) return false;
      const p = o.body[segIdx];
      if (!p) return false;
      const rr = hr + bodyHitRadius(snakeRadius(o.length), segIdx, o.body.length);
      const d = pointSegmentDistance(p.x, p.y, px, py, h.x, h.y);
      if (d < rr && d - rr < best) {
        best = d - rr;
        killer = o;
      }
      return false;
    });
    if (killer) scheduleCollision(scratch, s, killer);
  }

  return out;
}

function scheduleCollision(scratch: UpdateScratch, victim: Snake, killer: Snake | null) {
  if (scratch.doomedSnakes.has(victim.id)) return;
  scratch.doomedSnakes.add(victim.id);
  scratch.deadSnakes.push([victim, killer]);
}

function killSnake(state: GameState, s: Snake, killer: Snake | null) {
  if (!s.alive) return;
  s.alive = false;
  s.boosting = false;

  dropSnakeFood(state, s);
  s.growth = 0;
  if (killer) {
    killer.kills++;
    state.events.push({ type: "kill", snakeId: killer.id, victimId: s.id });
  }
  state.events.push({
    type: "death",
    snakeId: s.id,
    victimName: s.name,
    x: s.body[0]?.x ?? 0,
    y: s.body[0]?.y ?? 0,
    hue: s.hue,
    length: Math.round(s.length),
    killerId: killer?.id ?? null,
    killerName: killer?.name ?? null,
    isPlayer: s.isPlayer,
  });
}
