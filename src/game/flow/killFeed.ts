import type { GameEvent } from "@/game/core/types";

export interface KillFeedEntry {
  key: number;
  killer: string | null;
  victim: string;
  /** The local player is the killer or the victim. */
  mine: boolean;
  at: number;
}

export const KILL_FEED_MAX = 4;
export const KILL_FEED_TTL_MS = 5000;
let nextKey = 1;

/** Adds a death to the kill feed (newest first, capped). */
export function pushKillFeed(
  ref: { current: KillFeedEntry[] },
  event: Extract<GameEvent, { type: "death" }>,
  youId: number,
  now = typeof performance === "undefined" ? Date.now() : performance.now(),
) {
  const entry: KillFeedEntry = {
    key: nextKey++,
    killer: event.killerName,
    victim: event.victimName,
    mine: event.snakeId === youId || event.killerId === youId,
    at: now,
  };
  ref.current = [entry, ...ref.current.filter((e) => now - e.at < KILL_FEED_TTL_MS)].slice(
    0,
    KILL_FEED_MAX,
  );
}

export function visibleKillFeed(entries: KillFeedEntry[], now: number): KillFeedEntry[] {
  return entries.filter((e) => now - e.at < KILL_FEED_TTL_MS);
}
