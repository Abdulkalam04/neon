import { describe, expect, it } from "vitest";
import { CFG, createGame, DT, update } from "@/game/core";
import { SIM_STEP_MS } from "@/game/client/fixedStep";
import { decodeBody, encodeBody } from "./bodyCodec";
import { interpolate, type TimedSnapshot } from "./interpolate";
import {
  applyPrediction,
  createPredictor,
  PREDICTION_SNAP_DISTANCE,
  reconcilePredictor,
  stepPredictor,
} from "./prediction";
import { createSnapshotClock, stampSnapshot } from "./snapshotClock";
import type { NetSnake, NetSnapshot } from "./types";
import { createOrbStore } from "./orbSync";
import { wireToSnapshot } from "./WebSocketConnection";

function netSnake(
  id: number,
  body: { x: number; y: number }[],
  angle = 0,
  extra: Partial<NetSnake> = {},
): NetSnake {
  return {
    id,
    name: `s${id}`,
    isPlayer: false,
    hue: 100,
    skinIndex: 0,
    alive: true,
    angle,
    body,
    length: body.length,
    boosting: false,
    kills: 0,
    ...extra,
  };
}

function snapshot(tick: number, snakes: NetSnake[], youId = 1): NetSnapshot {
  return { tick, worldRadius: 3000, youId, snakes, orbs: [], events: [] };
}

describe("body codec", () => {
  it("round-trips bodies of odd and even length, keeping the exact tail", () => {
    for (const n of [1, 2, 3, 20, 21, 301]) {
      const body = Array.from({ length: n }, (_, i) => ({ x: i * 5.2, y: Math.sin(i / 4) * 30 }));
      const decoded = decodeBody(encodeBody(body), n);
      expect(decoded).toHaveLength(n);
      for (let i = 0; i < n; i++) {
        expect(Math.abs(decoded[i]!.x - body[i]!.x)).toBeLessThan(1);
        expect(Math.abs(decoded[i]!.y - body[i]!.y)).toBeLessThan(1.5);
      }
    }
  });

  it("is much smaller than {x, y} objects", () => {
    const body = Array.from({ length: 200 }, (_, i) => ({ x: 1234.56789 + i, y: -987.654321 }));
    expect(JSON.stringify(encodeBody(body)).length * 3).toBeLessThan(JSON.stringify(body).length);
  });

  it("turns a wire snapshot back into a full snapshot", () => {
    const body = Array.from({ length: 9 }, (_, i) => ({ x: i * 4, y: 0 }));
    const snap = wireToSnapshot(createOrbStore(), {
      tick: 5,
      worldRadius: 3000,
      youId: 1,
      snakes: [{ ...netSnake(1, []), b: encodeBody(body), n: body.length }],
      orbAdd: [{ id: 3, x: 1, y: 2, r: 4, value: 0.5, hue: 9 }],
      orbRemove: [],
      orbReset: true,
      events: [],
    });
    expect(snap.snakes[0]!.body).toHaveLength(9);
    expect(snap.snakes[0]!.body[8]).toEqual({ x: 32, y: 0 });
    expect(snap.orbs.map((o) => o.id)).toEqual([3]);
  });
});

describe("snapshot timing", () => {
  it("removes network jitter by stamping snapshots from the server tick", () => {
    const clock = createSnapshotClock();
    const stamps: number[] = [];
    for (let k = 0; k < 60; k++) {
      const tick = k * 2;
      const jitter = [0, 35, 5, 20, 0, 48][k % 6]!;
      stamps.push(stampSnapshot(clock, tick, 1000 + tick * SIM_STEP_MS + jitter));
    }
    const gaps = stamps.slice(1).map((v, i) => v - stamps[i]!);
    for (const gap of gaps.slice(6)) expect(Math.abs(gap - 2 * SIM_STEP_MS)).toBeLessThan(2);
  });
});

describe("interpolation", () => {
  it("extrapolates briefly when the next snapshot is late, then holds", () => {
    const buffer: TimedSnapshot[] = [
      { snap: snapshot(0, [netSnake(2, [{ x: 0, y: 0 }])]), at: 0 },
      { snap: snapshot(2, [netSnake(2, [{ x: 10, y: 0 }])]), at: 33 },
    ];
    expect(interpolate(buffer, 16.5, 100)!.snakes[0]!.body[0]!.x).toBeCloseTo(5, 0);
    // 33 ms late: keeps moving instead of freezing.
    expect(interpolate(buffer, 66, 100)!.snakes[0]!.body[0]!.x).toBeCloseTo(20, 0);
    // Far too late: capped at 100 ms of extrapolation.
    const capped = interpolate(buffer, 1000, 100)!.snakes[0]!.body[0]!.x;
    expect(capped).toBeCloseTo(10 + (10 * 100) / 33, 0);
    // Without extrapolation it holds the latest snapshot.
    expect(interpolate(buffer, 1000)!.snakes[0]!.body[0]!.x).toBe(10);
  });
});

describe("client-side prediction", () => {
  const straight = (x: number, n = 20) =>
    Array.from({ length: n }, (_, i) => ({ x: x - i * 5, y: 0 }));

  it("responds to steering immediately, before the server has seen the input", () => {
    const pred = createPredictor();
    reconcilePredictor(pred, snapshot(1, [netSnake(1, straight(0))]), 0, 0);
    for (let i = 0; i < 12; i++) stepPredictor(pred, Math.PI / 2, false);
    expect(pred.snake!.angle).toBeGreaterThan(0.5);
    expect(pred.snake!.body[0]!.y).toBeGreaterThan(5);
  });

  it("moves exactly like the authoritative simulation", () => {
    const state = createGame({ difficulty: "easy", seed: 4 });
    state.snakes = state.snakes.filter((s) => s.isPlayer);
    state.respawnAt = [];
    state.orbs = [];
    const me = state.snakes[0]!;
    const pred = createPredictor();
    reconcilePredictor(
      pred,
      snapshot(
        0,
        [
          netSnake(
            me.id,
            me.body.map((p) => ({ ...p })),
            me.angle,
            { length: me.length },
          ),
        ],
        me.id,
      ),
      0,
      0,
    );
    for (let i = 0; i < 90; i++) {
      const angle = i * 0.03;
      update(state, { [me.id]: { angle, boost: false } }, DT);
      stepPredictor(pred, angle, false);
    }
    expect(pred.snake!.body[0]!.x).toBeCloseTo(me.body[0]!.x, 3);
    expect(pred.snake!.body[0]!.y).toBeCloseTo(me.body[0]!.y, 3);
  });

  it("gently converges onto the server position and snaps on large errors", () => {
    const pred = createPredictor();
    reconcilePredictor(pred, snapshot(1, [netSnake(1, straight(0))]), 0, 0);
    // Server says we're 40 units further along: corrected over a few ticks, not instantly.
    reconcilePredictor(pred, snapshot(2, [netSnake(1, straight(40))]), 0, 0);
    stepPredictor(pred, 0, false);
    const afterOne = pred.snake!.body[0]!.x;
    expect(afterOne).toBeLessThan(40);
    for (let i = 0; i < 60; i++) {
      stepPredictor(pred, 0, false);
      reconcilePredictor(
        pred,
        snapshot(3 + i, [netSnake(1, straight(40 + (i + 2) * CFG.speed * DT))]),
        0,
        0,
      );
    }
    expect(Math.abs(pred.snake!.body[0]!.x - (40 + 62 * CFG.speed * DT))).toBeLessThan(8);
    // Teleport-sized disagreement (e.g. respawn): snap.
    reconcilePredictor(
      pred,
      snapshot(99, [netSnake(1, straight(PREDICTION_SNAP_DISTANCE * 5))]),
      0,
      0,
    );
    expect(pred.snake!.body[0]!.x).toBe(PREDICTION_SNAP_DISTANCE * 5);
  });

  it("takes length from the server and drops prediction when we die", () => {
    const pred = createPredictor();
    reconcilePredictor(pred, snapshot(1, [netSnake(1, straight(0), 0, { length: 20 })]), 0, 0);
    reconcilePredictor(pred, snapshot(2, [netSnake(1, straight(3), 0, { length: 33 })]), 0, 0);
    expect(pred.snake!.length).toBe(33);
    reconcilePredictor(pred, snapshot(3, [netSnake(1, straight(6), 0, { alive: false })]), 0, 0);
    expect(pred.snake).toBeNull();
  });

  it("draws the predicted snake in place of the delayed server copy", () => {
    const pred = createPredictor();
    reconcilePredictor(pred, snapshot(1, [netSnake(1, straight(0))]), 0, 0);
    stepPredictor(pred, 0, false);
    const buffer: TimedSnapshot[] = [
      { snap: snapshot(1, [netSnake(1, straight(-50)), netSnake(2, straight(500))]), at: 0 },
    ];
    const state = applyPrediction(pred, interpolate(buffer, 0)!, 1);
    expect(state.snakes.find((s) => s.id === 1)!.body[0]!.x).toBeCloseTo(CFG.speed * DT, 3);
    expect(state.snakes.find((s) => s.id === 2)!.body[0]!.x).toBe(500);
  });
});
