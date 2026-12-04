import { CFG, DT } from "@/game/core/config";
import { advanceBody, turnToward } from "@/game/core/motion";
import type { GameState, Snake, Vec } from "@/game/core/types";
import type { NetSnapshot } from "./types";

/**
 * Client-side prediction for the local snake in rooms.
 *
 * The server stays the authority (eating, length, collisions, death), but the
 * local snake is simulated on the client with the same pure motion code
 * (core/motion.ts) at 60 Hz from local input, so steering responds instantly
 * instead of a round trip + interpolation delay later. Every snapshot the
 * server head is projected forward by half the round trip and the difference
 * is bled in gently (a few % per tick); big disagreements snap to the server.
 */
export interface Predictor {
  snake: Snake | null;
  /** Body at the previous local tick, for render interpolation. */
  prev: Vec[];
  correctionX: number;
  correctionY: number;
  youId: number;
}

/** Errors larger than this (world units) snap to the server instead of easing. */
export const PREDICTION_SNAP_DISTANCE = 140;
/** Fraction of the remaining error removed per 60 Hz tick. */
export const PREDICTION_CORRECTION_RATE = 0.12;
/** Lead is capped so a ping spike can't throw the snake far ahead. */
export const MAX_PREDICTION_LEAD_MS = 200;

export function createPredictor(): Predictor {
  return { snake: null, prev: [], correctionX: 0, correctionY: 0, youId: 0 };
}

function copyBody(src: readonly Vec[], dst: Vec[], dx = 0, dy = 0) {
  for (let i = 0; i < src.length; i++) {
    const p = dst[i] ?? (dst[i] = { x: 0, y: 0 });
    p.x = src[i]!.x + dx;
    p.y = src[i]!.y + dy;
  }
  dst.length = src.length;
}

export function reconcilePredictor(
  pred: Predictor,
  snap: NetSnapshot,
  _now: number,
  pingMs: number,
) {
  let me: NetSnapshot["snakes"][number] | undefined;
  for (const s of snap.snakes) if (s.id === snap.youId) me = s;
  if (!me || !me.alive || me.body.length === 0) {
    pred.snake = null;
    return;
  }
  const lead = Math.max(0, Math.min(MAX_PREDICTION_LEAD_MS, pingMs / 2)) / 1000;
  const speed = me.boosting ? CFG.boostSpeed : CFG.speed;
  const leadX = Math.cos(me.angle) * speed * lead;
  const leadY = Math.sin(me.angle) * speed * lead;

  if (!pred.snake || pred.youId !== snap.youId) {
    pred.youId = snap.youId;
    pred.snake = {
      id: me.id,
      name: me.name,
      isPlayer: true,
      hue: me.hue,
      skinIndex: me.skinIndex,
      alive: true,
      angle: me.angle,
      body: [],
      length: me.length,
      growth: 0,
      boosting: me.boosting,
      boostAcc: 0,
      kills: me.kills,
      ai: null,
    };
    copyBody(me.body, pred.snake.body, leadX, leadY);
    copyBody(pred.snake.body, pred.prev);
    pred.correctionX = pred.correctionY = 0;
    return;
  }

  const s = pred.snake;
  s.length = me.length; // the server decides how long we are
  s.kills = me.kills;
  s.name = me.name;
  s.hue = me.hue;
  const head = s.body[0]!;
  const ex = me.body[0]!.x + leadX - head.x;
  const ey = me.body[0]!.y + leadY - head.y;
  if (Math.hypot(ex, ey) > PREDICTION_SNAP_DISTANCE) {
    copyBody(me.body, s.body, leadX, leadY);
    copyBody(s.body, pred.prev);
    s.angle = me.angle;
    pred.correctionX = pred.correctionY = 0;
  } else {
    pred.correctionX = ex;
    pred.correctionY = ey;
  }
}

/** Advances the predicted snake by one 60 Hz tick with the local input. */
export function stepPredictor(pred: Predictor, angle: number | null, boost: boolean) {
  const s = pred.snake;
  if (!s) return;
  copyBody(s.body, pred.prev);
  turnToward(s, angle, 1, DT);
  s.boosting = boost && s.length > CFG.minBoostLength;
  advanceBody(s, DT);
  const dx = pred.correctionX * PREDICTION_CORRECTION_RATE;
  const dy = pred.correctionY * PREDICTION_CORRECTION_RATE;
  if (dx !== 0 || dy !== 0) {
    for (const p of s.body) {
      p.x += dx;
      p.y += dy;
    }
    pred.correctionX -= dx;
    pred.correctionY -= dy;
  }
}

/**
 * Replaces the local snake in an interpolated render state with the predicted
 * one, blended between the last two local ticks by `alpha`.
 */
export function applyPrediction(pred: Predictor, state: GameState, alpha: number): GameState {
  const s = pred.snake;
  if (!s) return state;
  let target: Snake | undefined;
  for (const candidate of state.snakes) if (candidate.id === s.id) target = candidate;
  if (!target || !target.alive) return state;
  const t = Math.max(0, Math.min(1, alpha));
  const body = target.body;
  const prev = pred.prev;
  for (let i = 0; i < s.body.length; i++) {
    const p = body[i] ?? (body[i] = { x: 0, y: 0 });
    const cur = s.body[i]!;
    const old = prev[i];
    p.x = old ? old.x + (cur.x - old.x) * t : cur.x;
    p.y = old ? old.y + (cur.y - old.y) * t : cur.y;
  }
  body.length = s.body.length;
  target.angle = s.angle;
  target.boosting = s.boosting;
  target.isPlayer = true;
  return state;
}
