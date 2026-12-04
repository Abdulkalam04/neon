import { describe, expect, it } from "vitest";
import { collectVisibleOrbs } from "@/game/render/renderGame";
import { applyOrbDelta, createOrbStore, createOrbView, diffOrbs } from "@/game/net/orbSync";
import { CFG, DT, MAX_ORB_RADIUS, snakeRadius, viewRadiusFor } from "./config";
import { createGame, dropSnakeFood, spawnSnake } from "./state";
import type { GameState, Orb } from "./types";
import { update } from "./update";

function soloState(seed = 7): GameState {
  const state = createGame({ difficulty: "easy", seed });
  state.snakes = state.snakes.filter((s) => s.isPlayer);
  state.respawnAt = [];
  return state;
}

describe("food visibility", () => {
  it("draws every orb in view: no quality-based cap", () => {
    const state = soloState();
    state.orbs = [];
    for (let i = 0; i < 3000; i++) {
      state.orbs.push({
        id: 10_000 + i,
        x: (i % 60) * 25,
        y: Math.floor(i / 60) * 18,
        r: 5,
        value: 0.5,
        hue: i % 360,
      });
    }
    state.orbs.push({ id: 1, x: 5000, y: 5000, r: 5, value: 0.5, hue: 0 });
    state.orbs.push({ id: 2, x: 30, y: 30, r: 20, value: 3, hue: 0, kind: "death", born: 0 });
    const normal: Orb[] = [];
    const death: Orb[] = [];
    collectVisibleOrbs(state, -10, -10, 1600, 900, normal, death);
    expect(normal).toHaveLength(3000);
    expect(death.map((o) => o.id)).toEqual([2]);
    expect(normal.some((o) => o.id === 1)).toBe(false);
  });

  it("stays correct when the orb list changes between ticks", () => {
    const state = soloState();
    const normal: Orb[] = [];
    const death: Orb[] = [];
    state.orbs = [{ id: 1, x: 0, y: 0, r: 4, value: 0.5, hue: 0 }];
    collectVisibleOrbs(state, -100, -100, 100, 100, normal, death);
    expect(normal).toHaveLength(1);
    state.orbs.push({ id: 2, x: 10, y: 10, r: 4, value: 0.5, hue: 0 });
    collectVisibleOrbs(state, -100, -100, 100, 100, normal, death);
    expect(normal).toHaveLength(2);
  });

  it("keeps the arena plentiful: well over 100 orbs in a laptop-sized view", () => {
    const state = soloState(11);
    const normal: Orb[] = [];
    const death: Orb[] = [];
    let total = 0;
    const samples = [
      [0, 0],
      [1200, -600],
      [-1500, 900],
      [600, 1600],
    ] as const;
    for (const [x, y] of samples) {
      collectVisibleOrbs(state, x - 800, y - 450, x + 800, y + 450, normal, death);
      total += normal.length;
    }
    const average = total / samples.length;
    // Plenty to eat, but not a carpet of food (players found 3600 orbs cluttered).
    expect(average).toBeGreaterThan(60);
    expect(average).toBeLessThan(160);
  });
});

describe("eating", () => {
  it("always eats a big death orb that touches the head, even across grid cells", () => {
    const state = soloState();
    const player = state.snakes[0]!;
    // Head just left of a 120px grid-cell boundary, moving away from the orb.
    player.angle = Math.PI;
    player.body.forEach((p, i) => {
      p.x = 88 + i * 5;
      p.y = 40;
    });
    const headAfterMove = 88 - CFG.speed * DT;
    const reach = snakeRadius(player.length) + 10;
    const orb: Orb = {
      id: 99_999,
      x: headAfterMove + reach + MAX_ORB_RADIUS - 2,
      y: 40,
      r: MAX_ORB_RADIUS,
      value: 4,
      hue: 30,
      kind: "death",
      born: 0,
    };
    state.orbs = [orb];
    update(state, { [player.id]: { angle: Math.PI, boost: false } }, DT);
    expect(state.orbs.some((o) => o.id === orb.id)).toBe(false);
    expect(player.growth + player.length).toBeGreaterThan(CFG.startLength + 3.9);
  });

  it("death drops from a snake that died on the wall stay inside the arena", () => {
    const state = soloState();
    const victim = spawnSnake(state, {
      name: "wall",
      isPlayer: false,
      hue: 0,
      at: { x: state.worldRadius + 30, y: 0 },
      length: 120,
    });
    victim.body.forEach((p, i) => {
      p.x = state.worldRadius + 30 - i * 3;
      p.y = 0;
    });
    state.orbs = [];
    dropSnakeFood(state, victim);
    expect(state.orbs.length).toBeGreaterThan(0);
    for (const o of state.orbs) {
      expect(Math.hypot(o.x, o.y) + o.r).toBeLessThan(state.worldRadius);
    }
  });

  it("respawns food across the arena and around the player", () => {
    const state = soloState(21);
    const player = state.snakes[0]!;
    state.orbs = [];
    for (let i = 0; i < 400; i++) update(state, { [player.id]: { angle: null, boost: false } }, DT);
    const ambient = state.orbs.filter((o) => o.kind !== "death");
    expect(ambient.length).toBeGreaterThan(CFG.orbTarget * 0.9);
    const h = player.body[0]!;
    const near = ambient.filter(
      (o) => Math.hypot(o.x - h.x, o.y - h.y) < CFG.foodNearSnakeMax,
    ).length;
    const far = ambient.filter((o) => Math.hypot(o.x, o.y) > state.worldRadius * 0.7).length;
    expect(near).toBeGreaterThan(150);
    expect(far).toBeGreaterThan(CFG.orbTarget * 0.3);
  });
});

describe("room orb streaming", () => {
  it("never loses or flickers orbs across snapshots while the player moves", () => {
    const state = createGame({ difficulty: "normal", seed: 31 });
    const player = state.snakes.find((s) => s.isPlayer)!;
    const view = createOrbView();
    const store = createOrbStore();
    let reset = true;
    const missing: string[] = [];
    const misplaced: number[] = [];
    const stale: number[] = [];
    for (let tick = 1; tick <= 600; tick++) {
      update(state, { [player.id]: { angle: tick * 0.004, boost: tick % 200 < 50 } }, DT);
      if (!player.alive) break;
      if (tick % 2 !== 0) continue; // 30 Hz snapshots
      const byId = new Map(state.orbs.map((o) => [o.id, o]));
      const h = player.body[0]!;
      const radius = viewRadiusFor(player.length);
      const delta = diffOrbs(view, state.orbs, byId, h.x, h.y, radius);
      const clientOrbs = applyOrbDelta(store, delta.add, delta.remove, reset);
      reset = false;
      const clientById = new Map(clientOrbs.map((o) => [o.id, o]));
      // Everything the server has inside the view radius is on the client, in place.
      for (const o of state.orbs) {
        if (Math.hypot(o.x - h.x, o.y - h.y) > radius) continue;
        const c = clientById.get(o.id);
        if (!c) missing.push(`${o.id}@${tick}`);
        else if (Math.abs(c.x - o.x) + Math.abs(c.y - o.y) >= 2.5) misplaced.push(o.id);
      }
      // Nothing the server already removed lingers on the client.
      for (const c of clientOrbs) if (!byId.has(c.id)) stale.push(c.id);
    }
    expect(missing).toEqual([]);
    expect(misplaced).toEqual([]);
    expect(stale).toEqual([]);
    expect(store.byId.size).toBeGreaterThan(100);
  });

  it("keeps orbs just outside the view radius instead of dropping and re-adding them", () => {
    const view = createOrbView();
    const store = createOrbStore();
    const orb: Orb = { id: 5, x: 990, y: 0, r: 4, value: 0.5, hue: 1 };
    const byId = new Map([[5, orb]]);
    applyOrbDelta(store, diffOrbs(view, [orb], byId, 0, 0, 1000).add, [], true);
    // Player drifts so the orb sits just outside the add radius: it must stay.
    const d = diffOrbs(view, [orb], byId, -50, 0, 1000);
    expect(d.remove).toEqual([]);
    expect(applyOrbDelta(store, d.add, d.remove)).toHaveLength(1);
    // Far away: removed.
    expect(diffOrbs(view, [orb], byId, -2000, 0, 1000).remove).toEqual([5]);
  });
});
