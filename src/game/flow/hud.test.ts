import { describe, expect, it } from "vitest";
import { createGame } from "@/game/core";
import type { Snake } from "@/game/core/types";
import { buildHud, createHudScratch, LEADERBOARD_SIZE } from "./hud";
import { KILL_FEED_MAX, KILL_FEED_TTL_MS, pushKillFeed, visibleKillFeed } from "./killFeed";

function arena(lengths: number[], meIndex: number) {
  const state = createGame({ difficulty: "easy", seed: 1, noPlayer: true, bots: lengths.length });
  state.snakes.forEach((s, i) => {
    s.length = lengths[i]!;
    s.isPlayer = i === meIndex || i === 0; // another human in the room, too
  });
  return { state, me: state.snakes[meIndex]! };
}

describe("HUD leaderboard", () => {
  it("lists the top 10 by length and appends your rank when you're outside it", () => {
    const lengths = Array.from({ length: 15 }, (_, i) => 1000 - i * 50);
    const { state, me } = arena(lengths, 13);
    const hud = buildHud(state, me, createHudScratch());
    expect(hud.rows).toHaveLength(LEADERBOARD_SIZE);
    expect(hud.rows.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(hud.rows[0]!.score).toBeGreaterThan(hud.rows[9]!.score);
    expect(hud.rank).toBe(14);
    expect(hud.myRow).toMatchObject({ id: me.id, rank: 14, me: true });
  });

  it("highlights only the local snake, not every human in a room", () => {
    const { state, me } = arena([500, 400, 300], 1);
    const hud = buildHud(state, me, createHudScratch());
    expect(hud.rows.filter((r) => r.me).map((r) => r.id)).toEqual([me.id]);
    expect(hud.myRow).toBeNull();
    expect(hud.rank).toBe(2);
    expect(hud.length).toBe(400);
  });

  it("returns new row objects each time so React re-renders", () => {
    const { state, me } = arena([50, 40], 0);
    const scratch = createHudScratch();
    const a = buildHud(state, me, scratch);
    (state.snakes[1] as Snake).length = 90;
    const b = buildHud(state, me, scratch);
    expect(b.rows).not.toBe(a.rows);
    expect(b.rows[0]!.id).toBe(state.snakes[1]!.id);
    expect(a.rows[0]!.id).toBe(me.id);
  });
});

describe("kill feed", () => {
  const death = (snakeId: number, killerId: number | null) =>
    ({
      type: "death",
      snakeId,
      victimName: `v${snakeId}`,
      x: 0,
      y: 0,
      hue: 0,
      length: 10,
      killerId,
      killerName: killerId === null ? null : `k${killerId}`,
      isPlayer: false,
    }) as const;

  it("keeps the newest few, flags your own, and expires old entries", () => {
    const ref = { current: [] as ReturnType<typeof visibleKillFeed> };
    for (let i = 0; i < 6; i++) pushKillFeed(ref, death(i + 10, 1), 99, i * 10);
    expect(ref.current).toHaveLength(KILL_FEED_MAX);
    expect(ref.current[0]!.victim).toBe("v15");
    pushKillFeed(ref, death(99, 3), 99, 100);
    expect(ref.current[0]).toMatchObject({ mine: true, killer: "k3", victim: "v99" });
    expect(visibleKillFeed(ref.current, 100 + KILL_FEED_TTL_MS)).toHaveLength(0);
  });
});
