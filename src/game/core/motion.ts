import { bodySegmentCount, CFG, segmentSpacing, snakeRadius } from "./config";
import type { Snake } from "./types";

const TAU = Math.PI * 2;

export const angDiff = (a: number, b: number) => {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
};

/** Max turn rate (rad/s) for a snake; long snakes turn more slowly. */
export function turnRateFor(s: Snake, turnMultiplier = 1): number {
  return (CFG.turnRate * turnMultiplier) / (1 + Math.max(0, s.length - CFG.startLength) / 700);
}

/** Rotates the heading toward `target` by at most the snake's turn rate. */
export function turnToward(s: Snake, target: number | null, turnMultiplier: number, dt: number) {
  if (target === null) return;
  const d = angDiff(target, s.angle);
  const m = turnRateFor(s, turnMultiplier) * dt;
  s.angle += Math.max(-m, Math.min(m, d));
}

/**
 * Moves the head forward (boost speed when `s.boosting`) and drags the body
 * along with the chain constraint, then grows/shrinks the segment list to
 * match `s.length`. Pure: used by the simulation and by client prediction.
 */
export function advanceBody(s: Snake, dt: number) {
  const speed = s.boosting ? CFG.boostSpeed : CFG.speed;
  const head = s.body[0]!;
  head.x += Math.cos(s.angle) * speed * dt;
  head.y += Math.sin(s.angle) * speed * dt;

  const sp = segmentSpacing(snakeRadius(s.length));
  for (let i = 1; i < s.body.length; i++) {
    const prev = s.body[i - 1]!,
      cur = s.body[i]!;
    const dx = prev.x - cur.x,
      dy = prev.y - cur.y;
    const d = Math.hypot(dx, dy);
    if (d > sp) {
      const k = (d - sp) / d;
      cur.x += dx * k;
      cur.y += dy * k;
    }
  }

  const n = bodySegmentCount(s.length);
  while (s.body.length < n) {
    // Extend the tail along its own direction. Stacking new points on the
    // last one made the tail unspool from a single spot while eating, which
    // looked like the snake crawling out of a hole.
    const last = s.body.length - 1;
    const t = s.body[last]!;
    const before = s.body[Math.max(0, last - 1)]!;
    let dx = t.x - before.x;
    let dy = t.y - before.y;
    let d = Math.hypot(dx, dy);
    if (d < 1e-6) {
      dx = -Math.cos(s.angle);
      dy = -Math.sin(s.angle);
      d = 1;
    }
    s.body.push({ x: t.x + (dx / d) * sp, y: t.y + (dy / d) * sp });
  }
  if (s.body.length > n) s.body.length = n;
}

/** Shortest distance from point (px,py) to the segment (ax,ay)-(bx,by). */
export function pointSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax,
    dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq > 0 ? ((px - ax) * dx + (py - ay) * dy) / lenSq : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + dx * t - px,
    cy = ay + dy * t - py;
  return Math.sqrt(cx * cx + cy * cy);
}

export function isShielded(s: Snake, tick: number): boolean {
  return s.spawnTick !== undefined && tick - s.spawnTick < CFG.spawnShieldTicks;
}
