export type Difficulty = "easy" | "normal" | "hard";

export interface Vec {
  x: number;
  y: number;
}

export type BotMode = "food" | "hunt" | "flee" | "wall" | "wander" | "escape";

export interface BotBrain {
  targetAngle: number;
  boost: boolean;
  /** What the bot decided to do on its last think (debug / tests). */
  mode?: BotMode | undefined;
  /** Snake currently being hunted (sticky for a while so bots commit). */
  targetId?: number | undefined;
  huntUntil?: number | undefined;
  /** Anti-circling bookkeeping: heading change accumulated over a window. */
  turnAcc?: number | undefined;
  lastAngle?: number | undefined;
  windowStart?: number | undefined;
  windowX?: number | undefined;
  windowY?: number | undefined;
  escapeUntil?: number | undefined;
  escapeAngle?: number | undefined;
  wander?: number | undefined;
}

export interface Snake {
  id: number;
  name: string;
  isPlayer: boolean;
  /** Base hue (0-360) used for death orbs and bot skins. */
  hue: number;
  /** Skin variant for bots (render decides what it means). */
  skinIndex: number;
  alive: boolean;
  angle: number;
  /** Head first. */
  body: Vec[];
  /** Target length in segments (float, grows with food). */
  length: number;
  /** Food already eaten but not yet added to `length` (paid out smoothly each tick). */
  growth: number;
  boosting: boolean;
  boostAcc: number;
  kills: number;
  ai: BotBrain | null;
  /** Tick the snake spawned at (drives the spawn-in shield). */
  spawnTick?: number | undefined;
}

export interface Orb {
  id: number;
  x: number;
  y: number;
  r: number;
  value: number;
  hue: number;
  /** "death" = big drop from a dead snake. Absent/"food" = ordinary food. */
  kind?: "food" | "death" | undefined;
  /** Simulation tick the orb was created (drives pop-in / fade-out animations). */
  born?: number | undefined;
}

export type GameEvent =
  | {
      type: "death";
      snakeId: number;
      /** Name of the snake that died (for the kill feed). */
      victimName: string;
      /** Where the head was, the victim's hue and final length (death burst, stats). */
      x: number;
      y: number;
      hue: number;
      length: number;
      killerId: number | null;
      killerName: string | null;
      isPlayer: boolean;
    }
  | { type: "eat"; snakeId: number; x: number; y: number; value: number; hue: number }
  | { type: "kill"; snakeId: number; victimId: number };

export interface GameState {
  tick: number;
  seed: number;
  worldRadius: number;
  difficulty: Difficulty;
  snakes: Snake[];
  orbs: Orb[];
  nextId: number;
  playerId: number;
  /** Events produced by the most recent update() call. */
  events: GameEvent[];
  /** Ticks at which a replacement bot should spawn. */
  respawnAt: number[];
  /**
   * AI snakes kept alive in the arena, regardless of how many humans are in it
   * (solo and rooms use the same per-difficulty number). Dead bots respawn.
   */
  botTarget: number;
}

export interface PlayerInput {
  /** Desired heading in radians, or null to keep going straight. */
  angle: number | null;
  boost: boolean;
}

export type Inputs = Record<number, PlayerInput>;
