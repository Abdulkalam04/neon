import { pointSegmentDistance } from "./motion";
import {
  bodySegmentCount,
  bodyWorldLength,
  CFG,
  DIFFICULTY,
  foodRadius,
  segmentSpacing,
  snakeRadius,
} from "./config";
import { rand, randPick, randRange } from "./rng";
import type { Difficulty, GameState, Orb, Snake, Vec } from "./types";

/** Bot names styled like real players' names. */
const NAMES = [
  "kevin",
  "Shadow",
  "xXViperXx",
  "NoobMaster",
  "lil snek",
  "Mara",
  "ttv_zane",
  "Pixel",
  "jojo",
  "SirSlither",
  "Nova",
  "ghost_42",
  "Lena <3",
  "Blitz",
  "big chungus",
  "Kaito",
  "pro gamer",
  "Mamba",
  "ZeroCool",
  "anna.k",
  "Rex",
  "CobraKai",
  "dani",
  "TurboTom",
  "Yuki",
  "noodle",
  "Ronin",
  "hungry boi",
  "Echo",
  "MrWiggles",
  "Sofia",
  "Drift",
  "Luca",
  "Quinn",
  "TheEel",
  "Milo",
  "Frosty",
  "Ava",
  "Danger Noodle",
  "bruh",
  "Kraken",
  "Iris",
  "Snek Lord",
  "Omar",
  "Viktor",
  "pls no",
  "Nyx",
  "Hugo",
  "Wiggly",
  "Ember",
  "Zed",
];

export interface CreateGameOptions {
  difficulty: Difficulty;
  playerName?: string | undefined;
  playerHue?: number | undefined;
  seed?: number | undefined;
  /** AI snakes to keep in the arena. Defaults to the difficulty's bot count. */
  bots?: number | undefined;
  noPlayer?: boolean | undefined;
}

export function createGame(opts: CreateGameOptions): GameState {
  const state: GameState = {
    tick: 0,
    seed: opts.seed ?? 12345,
    worldRadius: CFG.worldRadius,
    difficulty: opts.difficulty,
    snakes: [],
    orbs: [],
    nextId: 1,
    playerId: 0,
    events: [],
    respawnAt: [],
    botTarget: Math.max(0, Math.floor(opts.bots ?? DIFFICULTY[opts.difficulty].bots)),
  };
  for (let i = 0; i < CFG.orbTarget; i++) spawnFood(state, false);
  // The initial field is already there when the game starts: no pop-in animation.
  for (const orb of state.orbs) orb.born = undefined;
  if (!opts.noPlayer) {
    const player = spawnSnake(state, {
      name: opts.playerName || "Player",
      isPlayer: true,
      hue: opts.playerHue ?? 180,
      at: { x: 0, y: 0 },
    });
    state.playerId = player.id;
  }
  for (let i = 0; i < state.botTarget; i++) spawnBot(state);
  return state;
}

export function addPlayerSnake(state: GameState, name: string, hue: number, skinIndex = 0): number {
  const { at, angle } = findClearSpawn(state, CFG.startLength, 0.5);
  const snake = spawnSnake(state, {
    name: name || "Player",
    isPlayer: true,
    hue,
    at,
    angle,
  });
  snake.skinIndex = skinIndex;
  if (!state.playerId) {
    state.playerId = snake.id;
  }

  // Bots are NOT removed when humans join: rooms always stay full of AI.
  return snake.id;
}

export function removeSnake(state: GameState, id: number): void {
  const idx = state.snakes.findIndex((s) => s.id === id);
  if (idx !== -1) {
    state.snakes.splice(idx, 1);
  }
}

export function randomPointInWorld(state: GameState, maxFrac = 0.92): Vec {
  const a = rand(state) * Math.PI * 2;
  const d = Math.sqrt(rand(state)) * state.worldRadius * maxFrac;
  return { x: Math.cos(a) * d, y: Math.sin(a) * d };
}

/** Minimum gap (world units) between a new snake's body line and any other body. */
export const SPAWN_CLEARANCE = 220;
const SPAWN_TRIES = 40;

/**
 * Smallest gap between the straight spawn line (head `at`, tail `tail`) and
 * any living snake's body (sampled points, minus that snake's radius).
 */
function spawnClearance(state: GameState, at: Vec, tail: Vec): number {
  let best = Infinity;
  for (const s of state.snakes) {
    if (!s.alive) continue;
    const r = snakeRadius(s.length);
    const body = s.body;
    for (let i = 0; i < body.length; i += 3) {
      const p = body[i]!;
      const d = pointSegmentDistance(p.x, p.y, at.x, at.y, tail.x, tail.y) - r;
      if (d < best) best = d;
    }
  }
  return best;
}

/**
 * Picks a spawn point + heading whose whole body line is clear of other
 * snakes (and, for bots, away from human heads). Bots have no spawn shield,
 * so they must never appear on top of anyone. Deterministic (seeded RNG).
 */
export function findClearSpawn(
  state: GameState,
  length: number,
  maxFrac: number,
  avoidHumansBy = 0,
): { at: Vec; angle: number } {
  const bodyLen = bodyWorldLength(length);
  const limit = state.worldRadius * 0.9;
  let best = { at: randomPointInWorld(state, maxFrac), angle: 0 };
  let bestScore = -Infinity;
  for (let tries = 0; tries < SPAWN_TRIES; tries++) {
    const at = tries === 0 ? best.at : randomPointInWorld(state, maxFrac);
    // Face roughly towards the centre so the tail trails outward-safe.
    const angle = Math.atan2(-at.y, -at.x) + (rand(state) - 0.5) * 2.4;
    const tail = { x: at.x - Math.cos(angle) * bodyLen, y: at.y - Math.sin(angle) * bodyLen };
    if (Math.hypot(tail.x, tail.y) > limit) continue;
    let score = spawnClearance(state, at, tail);
    if (avoidHumansBy > 0) {
      for (const s of state.snakes) {
        if (!s.alive || !s.isPlayer) continue;
        const h = s.body[0]!;
        const d = Math.hypot(h.x - at.x, h.y - at.y);
        if (d < avoidHumansBy) score = Math.min(score, d - avoidHumansBy);
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = { at, angle };
    }
    if (score >= SPAWN_CLEARANCE) break;
  }
  return best;
}

export function spawnSnake(
  state: GameState,
  o: {
    name: string;
    isPlayer: boolean;
    hue: number;
    at: Vec;
    length?: number;
    angle?: number;
  },
): Snake {
  const length = o.length ?? CFG.startLength;
  const angle = o.angle ?? rand(state) * Math.PI * 2;
  const sp = segmentSpacing(snakeRadius(length));
  const body: Vec[] = [];
  for (let i = 0; i < bodySegmentCount(length); i++) {
    body.push({ x: o.at.x - Math.cos(angle) * sp * i, y: o.at.y - Math.sin(angle) * sp * i });
  }
  const snake: Snake = {
    id: state.nextId++,
    name: o.name,
    isPlayer: o.isPlayer,
    hue: o.hue,
    skinIndex: Math.floor(rand(state) * 1000),
    alive: true,
    angle,
    body,
    length,
    growth: 0,
    boosting: false,
    boostAcc: 0,
    kills: 0,
    ai: o.isPlayer ? null : { targetAngle: angle, boost: false },
    // Only humans get the short spawn shield (time to get your bearings after
    // joining). Bots have none, like Slither, so they never ghost through
    // other snakes; findClearSpawn keeps them from spawning inside anyone.
    spawnTick: o.isPlayer ? state.tick : undefined,
  };
  state.snakes.push(snake);
  return snake;
}

export function spawnBot(state: GameState): Snake {
  const length = CFG.startLength + Math.floor(rand(state) * 60);
  const { at, angle } = findClearSpawn(state, length, 0.8, 700);
  const used = new Set(state.snakes.map((s) => s.name));
  let name = randPick(state, NAMES);
  for (let tries = 0; tries < 6 && used.has(name); tries++) name = randPick(state, NAMES);
  if (used.has(name)) name = `${name}${Math.floor(randRange(state, 2, 99))}`;
  return spawnSnake(state, {
    name,
    isPlayer: false,
    hue: Math.floor(rand(state) * 360),
    at,
    angle,
    length,
  });
}

export function addOrb(
  state: GameState,
  x: number,
  y: number,
  value: number,
  hue: number,
  r?: number,
  kind?: "food" | "death",
): Orb {
  const orb: Orb = { id: state.nextId++, x, y, value, hue, r: r ?? foodRadius(value) };
  orb.born = state.tick;
  if (kind === "death") orb.kind = "death";
  state.orbs.push(orb);
  return orb;
}

export function dropSnakeFood(state: GameState, snake: Snake): void {
  if (snake.body.length === 0) return;

  const mass = (snake.length + snake.growth) * CFG.deathOrbShare;
  const count = Math.max(
    CFG.deathOrbMin,
    // From length, not body points: long bodies have relatively fewer points.
    Math.min(CFG.deathOrbMax, Math.round(snake.length / 3)),
  );
  const value = mass / count;
  const baseRadius = Math.min(CFG.deathOrbMaxRadius, CFG.deathOrbBaseRadius + Math.sqrt(value) * 4);
  const occupied = state.orbs.filter((orb) => orb.kind === "death");
  const last = snake.body.length - 1;
  const directions = 16;

  for (let i = 0; i < count; i++) {
    const point = snake.body[count === 1 ? 0 : Math.round((i * last) / (count - 1))]!;
    const radius = baseRadius * (0.85 + rand(state) * 0.3);
    const hue = (snake.hue + (rand(state) - 0.5) * 40 + 360) % 360;
    const phase = rand(state) * Math.PI * 2;
    const ringSpacing = radius + CFG.deathOrbMaxRadius + 4;
    let x = point.x;
    let y = point.y;
    let placed = false;

    for (let ring = 0; !placed; ring++) {
      const offset = ring * ringSpacing;
      const samples = ring === 0 ? 1 : directions;
      for (let direction = 0; direction < samples; direction++) {
        const angle = phase + (direction * Math.PI * 2) / directions;
        let candidateX = point.x + Math.cos(angle) * offset;
        let candidateY = point.y + Math.sin(angle) * offset;
        // Never drop food outside the arena (a snake that dies on the wall used to
        // leave orbs beyond the boundary where nobody could ever eat them).
        const maxR = state.worldRadius - radius - 12;
        const dist = Math.hypot(candidateX, candidateY);
        if (dist > maxR) {
          candidateX *= maxR / dist;
          candidateY *= maxR / dist;
        }
        const overlaps = occupied.some((orb) => {
          const minDistance = radius + orb.r + 4;
          return (orb.x - candidateX) ** 2 + (orb.y - candidateY) ** 2 < minDistance ** 2;
        });
        if (overlaps) continue;
        x = candidateX;
        y = candidateY;
        placed = true;
        break;
      }
    }

    const orb = addOrb(state, x, y, value, hue, radius, "death");
    occupied.push(orb);
  }
}

/**
 * Ambient food. Most of it lands uniformly (by area) across the whole arena;
 * `foodNearSnakeShare` of respawns land in a ring around a random living snake
 * (never right under its head) so food keeps flowing where people actually play.
 */
export function spawnFood(state: GameState, nearSnakes = true) {
  let p: Vec | null = null;
  if (nearSnakes && state.snakes.length > 0 && rand(state) < CFG.foodNearSnakeShare) {
    const s = state.snakes[Math.floor(rand(state) * state.snakes.length)]!;
    const h = s.alive ? s.body[0] : undefined;
    if (h) {
      const a = rand(state) * Math.PI * 2;
      const d = randRange(state, CFG.foodNearSnakeMin, CFG.foodNearSnakeMax);
      const x = h.x + Math.cos(a) * d;
      const y = h.y + Math.sin(a) * d;
      if (Math.hypot(x, y) < state.worldRadius * 0.97) p = { x, y };
    }
  }
  p ??= randomPointInWorld(state, 0.97);
  const value = randRange(state, 0.2, 1);
  addOrb(state, p.x, p.y, value, Math.floor(rand(state) * 360));
}
