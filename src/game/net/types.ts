import type { Difficulty, GameEvent, Orb, Snake } from "@/game/core/types";
import type { SnakeSkin } from "@/game/render/drawSnake";

export type { SnakeSkin };

export type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "disconnected";

/** Network view of a snake: same fields the renderer reads, minus server-only AI state. */
export type NetSnake = Pick<
  Snake,
  | "id"
  | "name"
  | "isPlayer"
  | "hue"
  | "skinIndex"
  | "alive"
  | "angle"
  | "body"
  | "length"
  | "boosting"
  | "kills"
>;

export interface LeaderboardEntry {
  name: string;
  score: number;
}

export interface NetSnapshot {
  /** Server simulation tick this snapshot was taken at. */
  tick: number;
  worldRadius: number;
  /** Id of the snake controlled by this client. */
  youId: number;
  snakes: NetSnake[];
  orbs: Orb[];
  /** Events that happened since the previous snapshot. */
  events: GameEvent[];
  /** Top 10 scores in the room. */
  leaderboard?: LeaderboardEntry[] | undefined;
}

/** A snake on the wire: body packed by bodyCodec.ts (`b`) with its point count `n`. */
export interface WireSnake extends Omit<NetSnake, "body"> {
  b: number[];
  n: number;
}

/**
 * What actually goes over the wire for a room snapshot: orbs are streamed as a
 * delta (see orbSync.ts). The connection turns it back into a NetSnapshot.
 */
export interface WireSnapshot extends Omit<NetSnapshot, "orbs" | "snakes"> {
  snakes: WireSnake[];
  orbAdd: Orb[];
  orbRemove: number[];
  /** True on the first snapshot after (re)joining: forget all known orbs. */
  orbReset?: boolean | undefined;
}

/** How to enter a room: create a new one (host picks difficulty) or join by code. */
export type RoomTarget = { create: Difficulty } | { join: string };

/** Room details from the server (mirrors shared/protocol RoomInfo). */
export interface RoomDetails {
  code: string;
  difficulty: Difficulty;
  humans: number;
  maxPlayers: number;
  bots: number;
  hostId: number;
}

export interface GameConnection {
  /** Resolves with the room once the server has welcomed us into it. */
  connect(name: string, skin: SnakeSkin, target: RoomTarget): Promise<RoomDetails>;
  /** Latest room details (updated by snapshots), or null before joining. */
  readonly room: RoomDetails | null;
  sendInput(angle: number | null, boost: boolean): void;
  onState(cb: (snapshot: NetSnapshot) => void): void;
  onStatus(cb: (status: ConnectionStatus, pingMs: number) => void): void;
  disconnect(): void;
}
