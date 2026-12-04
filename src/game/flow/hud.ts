import { CFG } from "@/game/core/config";
import type { GameState, Snake } from "@/game/core/types";

export interface LeaderRow {
  id: number;
  name: string;
  score: number;
  me: boolean;
  /** 1-based rank. */
  rank: number;
}

export interface HudData {
  /** Top 10 by length. */
  rows: LeaderRow[];
  /** The local player's row when they are outside the top 10, otherwise null. */
  myRow: LeaderRow | null;
  score: number;
  length: number;
  rank: number;
  total: number;
  kills: number;
  boosting: boolean;
  /** 0..1 how much boost fuel (length above the minimum) is left. */
  fuel: number;
  canBoost: boolean;
}

export const LEADERBOARD_SIZE = 10;
export const score = (len: number) => Math.floor(len * 10);

export interface HudScratch {
  top: Snake[];
}

export function createHudScratch(): HudScratch {
  return { top: [] };
}

function row(s: Snake, rank: number, me: boolean): LeaderRow {
  return { id: s.id, name: s.name, score: score(s.length), me, rank };
}

/**
 * Builds the HUD numbers from a game state. `player` is the local snake,
 * matched by identity/id (in rooms other humans also have isPlayer = true).
 * Returns fresh row objects so React sees changes; called a few times a second.
 */
export function buildHud(state: GameState, player: Snake, scratch: HudScratch): HudData {
  const top = scratch.top;
  top.length = 0;
  let total = 0;
  let rank = 1;
  for (const s of state.snakes) {
    if (!s.alive) continue;
    total++;
    if (s.id !== player.id) {
      // Ties: earlier-listed snakes rank ahead (stable, deterministic).
      if (s.length > player.length) rank++;
    }
    let at = top.length;
    while (at > 0 && top[at - 1]!.length < s.length) at--;
    if (at >= LEADERBOARD_SIZE) continue;
    top.splice(at, 0, s);
    if (top.length > LEADERBOARD_SIZE) top.length = LEADERBOARD_SIZE;
  }
  const rows = top.map((s, i) => row(s, i + 1, s.id === player.id));
  if (!player.alive) rank = 0;
  const inTop = rows.some((r) => r.me);
  return {
    rows,
    myRow: !inTop && player.alive ? row(player, rank, true) : null,
    score: score(player.length),
    length: Math.floor(player.length),
    rank,
    total,
    kills: player.kills,
    boosting: player.boosting,
    canBoost: player.length > CFG.minBoostLength,
    fuel: Math.max(0, Math.min(1, (player.length - CFG.minBoostLength) / 60)),
  };
}
