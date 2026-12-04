import type { Difficulty } from "./types";

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

export const CFG = {
  worldRadius: 3000, // 6000 x 6000 world
  /**
   * Ambient food kept in the arena (death drops excluded). 3600 on a 3000-radius
   * circle is ~180 orbs in a 1600x900 view — plentiful, Slither-like.
   */
  orbTarget: 1800,
  /** Ambient food spawned per tick while below orbTarget. */
  foodSpawnPerTick: 12,
  /** Share of respawned food placed around a living snake (so food keeps flowing near players). */
  foodNearSnakeShare: 0.3,
  foodNearSnakeMin: 260,
  foodNearSnakeMax: 1100,
  startLength: 20,
  minBoostLength: 14,
  speed: 190, // px/s
  boostSpeed: 380,
  turnRate: 5, // rad/s
  boostCost: 5, // segments per second
  boostDropEvery: 1.6, // segments spent per dropped orb
  boostOrbValue: 0.9,
  /** Magnetic food: orbs drift toward a head that comes within (reach + magnetRange). */
  magnetRange: 70, // px beyond the normal eat radius
  magnetSpeed: 320, // px/s pull when an orb is right at the edge of eating range
  deathOrbShare: 0.7, // fraction of a dead snake's length that becomes food
  /** Death drops: a visible cluster of big, valuable orbs (see killSnake). */
  deathOrbMin: 8,
  deathOrbMax: 60, // cap so huge snakes do not flood the network/renderer
  deathOrbBaseRadius: 11, // normal food is 3..8 px, so drops are >= ~2x larger
  deathOrbMaxRadius: 26,
  deathOrbLifeTicks: 60 * 75, // uncollected drops fade away after 75 s
  /** Growth is paid out over time so the snake swells smoothly instead of popping. */
  growBase: 4, // segments/s always available while growth is pending
  growEase: 5, // plus this fraction (per second) of the pending amount
  maxSegments: 3000,
  gridCell: 120,
  respawnDelayTicks: 180,
  /** Freshly spawned snakes are shielded (can't die from / can't kill with bodies) for 1.5 s. */
  spawnShieldTicks: 90,
};

/** Grid payload for body segments is `snakeIndex * SEGMENT_STRIDE + segmentIndex`. */
export const SEGMENT_STRIDE = 4096;
if (CFG.maxSegments >= SEGMENT_STRIDE) {
  throw new Error("CFG.maxSegments must stay below SEGMENT_STRIDE for grid payload packing");
}

export interface DifficultyProfile {
  bots: number;
  turn: number;
  /** Ticks between bot decisions (lower = sharper). */
  think: number;
  aggression: number;
  huntRange: number;
  /** Chance per think to notice a bigger snake nearby and flee from it. */
  caution: number;
  fleeRange: number;
  /** Chance per think to boost when a boost would help (chase, flee, big food). */
  boostChance: number;
  /** Look-ahead distance in body radii. */
  look: number;
  boost: boolean;
}

export const DIFFICULTY: Record<Difficulty, DifficultyProfile> = {
  easy: {
    bots: 15,
    turn: 0.7,
    think: 18,
    aggression: 0.08,
    huntRange: 420,
    caution: 0.35,
    fleeRange: 260,
    boostChance: 0.05,
    look: 5,
    boost: true,
  },
  normal: {
    bots: 20,
    turn: 0.9,
    think: 10,
    aggression: 0.25,
    huntRange: 650,
    caution: 0.65,
    fleeRange: 340,
    boostChance: 0.3,
    look: 7,
    boost: true,
  },
  hard: {
    bots: 25,
    turn: 1.05,
    think: 5,
    aggression: 0.5,
    huntRange: 950,
    caution: 0.9,
    fleeRange: 420,
    boostChance: 0.6,
    look: 9,
    boost: true,
  },
};

/** Largest body radius (a fully grown snake is ~4.3x as thick as a new one). */
export const MAX_SNAKE_RADIUS = 50;
/**
 * Body radius for a given length: 11.6 for a new snake, then a gentle square
 * root curve (~21 at 100, ~36 at 500, ~46 at 1000, capped at 50). Thickness
 * grows slowly so the camera never has to zoom far out to keep a big snake on
 * screen: big snakes look like a bigger version of a small one.
 */
export const snakeRadius = (length: number) =>
  Math.min(MAX_SNAKE_RADIUS, 11.6 + 1.1 * Math.sqrt(Math.max(length - 20, 0)));
export const segmentSpacing = (radius: number) => radius * 0.45;

/*
 * Body length in the world. Up to LONG_BODY_FROM it is one segment per length
 * point (as before). Past that the body keeps getting longer but only gently
 * (power LONG_BODY_EXPONENT), the way Slither snakes do: a length-1000 snake is
 * ~3k units long instead of 30k (the arena is 6k wide), so big snakes look
 * like a bigger version of a small one rather than a screen-filling coil.
 */
export const LONG_BODY_FROM = 100;
export const LONG_BODY_EXPONENT = 0.45;

/** Target length of the body in world units for a snake of this length. */
export function bodyWorldLength(length: number): number {
  const l = Math.max(0, length);
  if (l <= LONG_BODY_FROM) return l * segmentSpacing(snakeRadius(l));
  const atKnee = LONG_BODY_FROM * segmentSpacing(snakeRadius(LONG_BODY_FROM));
  return atKnee * Math.pow(l / LONG_BODY_FROM, LONG_BODY_EXPONENT);
}

/** Number of body points (head included) for a snake of this length. */
export function bodySegmentCount(length: number): number {
  const sp = segmentSpacing(snakeRadius(length));
  const n = Math.floor(Math.min(length, bodyWorldLength(length) / sp + 1e-9));
  return Math.min(CFG.maxSegments, Math.max(2, n));
}

/*
 * Body shape shared by the renderer (drawSnake) and the collision code, so a
 * hit happens exactly where bodies visibly touch.
 */
/** How much thinner the tail is than the neck (0.35 => tail is 65% of full width). */
export const BODY_TAPER = 0.35;
/** The head is drawn a bit larger than the neck. */
export const HEAD_SCALE = 1.14;
/** Collision circles are this fraction of the drawn circles (forgiving by a hair). */
export const HIT_FRACTION = 0.92;
/** Width multiplier for segment i of n (0 = head end). */
export const segmentTaper = (i: number, n: number) => 1 - (n <= 1 ? 0 : i / n) * BODY_TAPER;
/** Drawn radius of segment i (head included) for a snake of body radius r. */
export const drawnSegmentRadius = (r: number, i: number, n: number) =>
  r * segmentTaper(i, n) * (i === 0 ? HEAD_SCALE : 1);
export const headHitRadius = (r: number) => r * HEAD_SCALE * HIT_FRACTION;
export const bodyHitRadius = (r: number, i: number, n: number) =>
  r * segmentTaper(i, n) * HIT_FRACTION;
/** Largest body hit radius any snake can have (grid query reach). */
export const MAX_BODY_HIT_RADIUS = MAX_SNAKE_RADIUS * HIT_FRACTION;

/** Ordinary food radius for a value in 0.2..1 (see addOrb). */
export const foodRadius = (value: number) => 3 + value * 5;
/** Largest radius any orb can have: eat/magnet queries must reach at least this far. */
export const MAX_ORB_RADIUS = Math.max(CFG.deathOrbMaxRadius, foodRadius(1));

/**
 * World units visible across the shorter screen axis at spawn size. Shared by
 * the client camera and by the server's snapshot area so they always agree.
 */
export const REFERENCE_VISIBLE_WORLD = 900;
export const MIN_GROWTH_ZOOM = 0.6;
/**
 * How strongly the camera zooms out as the snake thickens (1 = thickness stays
 * constant on screen). Together with MIN_GROWTH_ZOOM the view widens from 900
 * to at most 1500 world units (never "minified"), while on-screen thickness
 * grows ~1.4x at length 100, ~1.9x at 500 and at most ~2.6x.
 */
export const GROWTH_ZOOM_EXPONENT = 0.45;

/** Camera zoom multiplier for a snake of this length (bigger snake => sees more). */
export function growthZoomFactor(length: number): number {
  const ratio = snakeRadius(CFG.startLength) / snakeRadius(Math.max(length, CFG.startLength));
  return Math.max(MIN_GROWTH_ZOOM, Math.pow(ratio, GROWTH_ZOOM_EXPONENT));
}

/**
 * Radius around a snake's head that any screen can show (up to a 21:9 screen),
 * plus a margin. The server streams orbs/snakes inside it.
 */
export function viewRadiusFor(length: number): number {
  const halfDiagonal = (REFERENCE_VISIBLE_WORLD / 2) * Math.hypot(1, 21 / 9);
  return halfDiagonal / growthZoomFactor(length) + 250;
}
