import { CFG, DIFFICULTY, foodRadius, segmentSpacing, snakeRadius } from "./config";
import { rand, randPick, randRange } from "./rng";
import type { Difficulty, GameState, Orb, Snake, Vec } from "./types";

const NAMES = [
  "Viper",
  "NeonFang",
  "Glitch",
  "Byte",
  "Hexa",
  "Zapper",
  "Nova",
  "Pixel",
  "Ronin",
  "Sable",
  "Quark",
  "Echo",
  "Blitz",
  "Mamba",
  "Cobra",
  "Drift",
  "Vortex",
  "Static",
  "Lumen",
  "Kraken",
  "Orbit",
  "Shade",
  "Turbo",
  "Jinx",
  "Ziggy",
  "Pulse",
  "Rogue",
  "Nyx",
  "Comet",
  "Taipan",
  "Fizz",
  "Wraith",
  "Sonic",
  "Ember",
  "Frost",
  "Bolt",
];

export interface CreateGameOptions {
  difficulty: Difficulty;
  playerName?: string | undefined;
  playerHue?: number | undefined;
  seed?: number | undefined;
  minTotalSnakes?: number | undefined;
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
    minTotalSnakes: opts.minTotalSnakes,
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
  const initialBots =
    opts.minTotalSnakes !== undefined
      ? Math.max(0, opts.minTotalSnakes - (opts.noPlayer ? 0 : 1))
      : DIFFICULTY[opts.difficulty].bots;
  for (let i = 0; i < initialBots; i++) spawnBot(state);
  return state;
}

export function addPlayerSnake(state: GameState, name: string, hue: number, skinIndex = 0): number {
  const at = randomPointInWorld(state, 0.35);
  const snake = spawnSnake(state, {
    name: name || "Player",
    isPlayer: true,
    hue,
    at,
  });
  snake.skinIndex = skinIndex;
  if (!state.playerId) {
    state.playerId = snake.id;
  }

  // If arena has a target snake count, shrink bot count as humans join
  if (state.minTotalSnakes !== undefined) {
    const aliveHumans = state.snakes.filter((s) => s.isPlayer && s.alive).length;
    const targetBots = Math.max(0, state.minTotalSnakes - aliveHumans);
    const aliveBots = state.snakes.filter((s) => !s.isPlayer && s.alive);
    if (aliveBots.length > targetBots) {
      let furthestBot: Snake | null = null;
      let maxDist = -1;
      for (const bot of aliveBots) {
        const d = Math.hypot(bot.body[0]!.x - at.x, bot.body[0]!.y - at.y);
        if (d > maxDist) {
          maxDist = d;
          furthestBot = bot;
        }
      }
      if (furthestBot) {
        removeSnake(state, furthestBot.id);
      }
    }
  }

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

export function spawnSnake(
  state: GameState,
  o: { name: string; isPlayer: boolean; hue: number; at: Vec; length?: number },
): Snake {
  const length = o.length ?? CFG.startLength;
  const angle = rand(state) * Math.PI * 2;
  const sp = segmentSpacing(snakeRadius(length));
  const body: Vec[] = [];
  for (let i = 0; i < Math.floor(length); i++) {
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
    spawnTick: state.tick,
  };
  state.snakes.push(snake);
  return snake;
}

export function spawnBot(state: GameState): Snake {
  const player = state.snakes.find((s) => s.isPlayer);
  let at = randomPointInWorld(state, 0.8);
  for (let tries = 0; tries < 10 && player; tries++) {
    const h = player.body[0]!;
    if (Math.hypot(at.x - h.x, at.y - h.y) > 700) break;
    at = randomPointInWorld(state, 0.8);
  }
  const used = new Set(state.snakes.map((s) => s.name));
  let name = randPick(state, NAMES);
  if (used.has(name)) name = `${name}${Math.floor(randRange(state, 2, 99))}`;
  return spawnSnake(state, {
    name,
    isPlayer: false,
    hue: Math.floor(rand(state) * 360),
    at,
    length: CFG.startLength + Math.floor(rand(state) * 60),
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
    Math.min(CFG.deathOrbMax, Math.round(snake.body.length / 3)),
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
