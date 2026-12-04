import type { WebSocket } from "ws";
import {
  addPlayerSnake,
  createGame,
  DT,
  dropSnakeFood,
  removeSnake,
  update,
} from "../../src/game/core";
import { CFG, viewRadiusFor } from "../../src/game/core/config";
import type {
  Difficulty,
  GameEvent,
  GameState,
  Inputs,
  Orb,
  PlayerInput,
} from "../../src/game/core/types";
import type { SnakeSkin, WireSnake, WireSnapshot } from "../../src/game/net/types";
import { encodeBody } from "../../src/game/net/bodyCodec";
import { createOrbView, diffOrbs, type OrbView } from "../../src/game/net/orbSync";
import type { RoomInfo, ServerMessage } from "../../shared/protocol";
import { clampAngle, hexToHue } from "./validation";

export interface ConnectedClient {
  ws: WebSocket;
  snakeId: number;
  name: string;
  skin: SnakeSkin;
  lastInputSec: number;
  inputCountThisSec: number;
  pendingEvents: GameEvent[];
  lastKnownHead: { x: number; y: number };
  lastKnownLength: number;
  /** Orbs this client has been sent (delta streaming). */
  orbView: OrbView;
  orbReset: boolean;
}

/** Extra distance beyond the visible radius for snake bodies (they enter from off-screen). */
const SNAKE_VIEW_MARGIN = 500;
const SIM_TICK_RATE = 60;
/** 30 Hz snapshots let clients interpolate only ~70 ms in the past. */
const SNAPSHOT_HZ = 30;
const MAX_INPUTS_PER_SEC = 120;
const TICK_BUDGET_MS = 1000 / SIM_TICK_RATE;

export const ROOM_MAX_PLAYERS = 30;

export class Room {
  /** The room code. */
  public readonly id: string;
  public readonly difficulty: Difficulty;
  public readonly maxPlayers: number = ROOM_MAX_PLAYERS;
  /** Snake id of the host (creator; passes to the next human when they leave). */
  public hostId = 0;

  public state: GameState;
  public clients: Map<number, ConnectedClient> = new Map();
  public emptySince: number | null = null;
  public lastTickMs = 0;

  private inputs: Inputs = {};
  private simTimer: NodeJS.Timeout | null = null;
  private snapTimer: NodeJS.Timeout | null = null;
  private destroyed = false;

  constructor(id: string, difficulty: Difficulty = "normal", seed = Date.now()) {
    this.id = id;
    this.difficulty = difficulty;

    // Same AI population as solo play on this difficulty, and it stays constant
    // however many humans join: rooms are always full of bots.
    this.state = createGame({
      difficulty,
      noPlayer: true,
      seed: seed & 0x7fffffff || 12345,
    });

    this.emptySince = Date.now();
    this.startLoop();
  }

  public get clientCount(): number {
    return this.clients.size;
  }

  public info(): RoomInfo {
    let bots = 0;
    for (const s of this.state.snakes) if (!s.isPlayer && s.alive) bots++;
    return {
      code: this.id,
      difficulty: this.difficulty,
      humans: this.clients.size,
      maxPlayers: this.maxPlayers,
      bots,
      hostId: this.hostId,
    };
  }

  public hasSpace(): boolean {
    return this.clients.size < this.maxPlayers;
  }

  public addClient(ws: WebSocket, name: string, skin: SnakeSkin): number {
    const hue = hexToHue(skin.primary);
    const skinIndex = Math.floor(Math.random() * 1000);
    const snakeId = addPlayerSnake(this.state, name, hue, skinIndex);

    const client: ConnectedClient = {
      ws,
      snakeId,
      name,
      skin,
      lastInputSec: Math.floor(Date.now() / 1000),
      inputCountThisSec: 0,
      pendingEvents: [],
      lastKnownHead: { x: 0, y: 0 },
      lastKnownLength: CFG.startLength,
      orbView: createOrbView(),
      orbReset: true,
    };

    this.clients.set(snakeId, client);
    this.inputs[snakeId] = { angle: null, boost: false };
    this.emptySince = null;
    if (!this.hostId || !this.clients.has(this.hostId)) this.hostId = snakeId;

    const welcome: ServerMessage = {
      t: "welcome",
      youId: snakeId,
      worldRadius: this.state.worldRadius,
      room: this.info(),
    };
    this.send(ws, welcome);

    return snakeId;
  }

  public removeClient(snakeId: number): void {
    const client = this.clients.get(snakeId);
    if (client) {
      this.clients.delete(snakeId);
      delete this.inputs[snakeId];
      this.dropDisconnectedSnakeFood(snakeId);
      removeSnake(this.state, snakeId);

      if (this.hostId === snakeId) {
        // Host left: the longest-connected remaining human becomes host.
        this.hostId = this.clients.keys().next().value ?? 0;
      }
      if (this.clients.size === 0) {
        this.emptySince = Date.now();
      }
    }
  }

  public handleInput(snakeId: number, rawAngle: unknown, rawBoost: unknown): void {
    const client = this.clients.get(snakeId);
    if (!client) return;

    // Rate-limiting check: max 120 inputs per second
    const nowSec = Math.floor(Date.now() / 1000);
    if (nowSec !== client.lastInputSec) {
      client.lastInputSec = nowSec;
      client.inputCountThisSec = 1;
    } else {
      client.inputCountThisSec++;
      if (client.inputCountThisSec > MAX_INPUTS_PER_SEC) {
        return; // drop excess input
      }
    }

    const angle = clampAngle(rawAngle);
    const boost = Boolean(rawBoost);

    const inp: PlayerInput = { angle, boost };
    this.inputs[snakeId] = inp;
  }

  private startLoop(): void {
    // 60 Hz simulation loop
    this.simTimer = setInterval(() => {
      if (this.destroyed) return;
      this.tick();
    }, 1000 / SIM_TICK_RATE);

    // 20 Hz snapshot loop
    this.snapTimer = setInterval(() => {
      if (this.destroyed) return;
      this.broadcastSnapshots();
    }, 1000 / SNAPSHOT_HZ);
  }

  private tick(): void {
    const startedAt = performance.now();
    update(this.state, this.inputs, DT);
    this.lastTickMs = performance.now() - startedAt;
    if (this.lastTickMs > TICK_BUDGET_MS && Date.now() - this.lastSlowTickWarningAt >= 5000) {
      this.lastSlowTickWarningAt = Date.now();
      console.warn(
        JSON.stringify({
          event: "slow_simulation_tick",
          room: this.id,
          tickMs: Number(this.lastTickMs.toFixed(3)),
          budgetMs: Number(TICK_BUDGET_MS.toFixed(3)),
        }),
      );
    }

    // Queue events to all connected clients
    if (this.state.events.length > 0) {
      for (const client of this.clients.values()) {
        client.pendingEvents.push(...this.state.events);
      }
    }
  }

  private lastSlowTickWarningAt = 0;

  private dropDisconnectedSnakeFood(snakeId: number): void {
    const snake = this.state.snakes.find((candidate) => candidate.id === snakeId);
    if (!snake?.alive || snake.body.length === 0) return;
    dropSnakeFood(this.state, snake);
  }

  private broadcastSnapshots(): void {
    if (this.clients.size === 0) return;

    // Compute room-wide top 10 leaderboard
    const aliveSnakes = this.state.snakes.filter((s) => s.alive);
    aliveSnakes.sort((a, b) => b.length - a.length);
    const leaderboard = aliveSnakes.slice(0, 10).map((s) => ({
      name: s.name,
      score: Math.floor(s.length * 10),
    }));

    const room = this.info();
    const orbsById = new Map<number, Orb>();
    for (const orb of this.state.orbs) orbsById.set(orb.id, orb);

    for (const [snakeId, client] of this.clients.entries()) {
      if (client.ws.readyState !== client.ws.OPEN) continue;

      const mySnake = this.state.snakes.find((s) => s.id === snakeId);
      if (mySnake && mySnake.body.length > 0) {
        client.lastKnownHead = { x: mySnake.body[0]!.x, y: mySnake.body[0]!.y };
        client.lastKnownLength = mySnake.length;
      }
      const h = client.lastKnownHead;
      const radius = viewRadiusFor(client.lastKnownLength);
      const snakeRadiusSq = (radius + SNAKE_VIEW_MARGIN) ** 2;

      // A snake is sent when its head OR any part of its body is near the
      // player, so long bodies crossing the screen never pop in late.
      const nearbySnakes: WireSnake[] = [];
      for (const s of this.state.snakes) {
        const isSelf = s.id === snakeId;
        if (!isSelf && !snakeNear(s.body, h.x, h.y, snakeRadiusSq)) continue;
        nearbySnakes.push({
          id: s.id,
          name: s.name,
          isPlayer: isSelf,
          hue: s.hue,
          skinIndex: s.skinIndex,
          alive: s.alive,
          angle: s.angle,
          b: encodeBody(s.body),
          n: s.body.length,
          length: s.length,
          boosting: s.boosting,
          kills: s.kills,
        });
      }

      const delta = diffOrbs(client.orbView, this.state.orbs, orbsById, h.x, h.y, radius);
      const snapshot: WireSnapshot = {
        tick: this.state.tick,
        worldRadius: this.state.worldRadius,
        youId: snakeId,
        snakes: nearbySnakes,
        orbAdd: delta.add,
        orbRemove: delta.remove,
        ...(client.orbReset ? { orbReset: true } : {}),
        events: client.pendingEvents,
        leaderboard,
      };
      client.orbReset = false;
      client.pendingEvents = [];

      const msg: ServerMessage = {
        t: "state",
        ...snapshot,
        room,
      };
      this.send(client.ws, msg);
    }
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  public destroy(code = 1001, reason = "Room closed"): void {
    this.destroyed = true;
    if (this.simTimer) clearInterval(this.simTimer);
    if (this.snapTimer) clearInterval(this.snapTimer);
    this.simTimer = null;
    this.snapTimer = null;

    for (const client of this.clients.values()) {
      if (client.ws.readyState === client.ws.OPEN) {
        client.ws.close(code, reason);
      }
    }
    this.clients.clear();
    this.inputs = {};
  }
}

function snakeNear(body: readonly { x: number; y: number }[], x: number, y: number, rSq: number) {
  const n = body.length;
  if (n === 0) return false;
  const step = Math.max(1, Math.floor(n / 24));
  for (let i = 0; i < n; i += step) {
    const p = body[i]!;
    if ((p.x - x) ** 2 + (p.y - y) ** 2 <= rSq) return true;
  }
  const tail = body[n - 1]!;
  return (tail.x - x) ** 2 + (tail.y - y) ** 2 <= rSq;
}
