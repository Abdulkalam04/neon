import type { Vec } from "@/game/core/types";

/**
 * Compact snake bodies for the wire: every second point (plus the exact tail)
 * as a flat array of rounded numbers. The renderer only ever draws every
 * second point anyway, so the decoded body looks identical while snapshots are
 * roughly 4x smaller than arrays of {x, y} objects with full float precision.
 */
export function encodeBody(body: readonly Vec[]): number[] {
  const n = body.length;
  const out: number[] = [];
  for (let i = 0; i < n; i += 2) out.push(Math.round(body[i]!.x), Math.round(body[i]!.y));
  if (n > 1 && (n - 1) % 2 !== 0) out.push(Math.round(body[n - 1]!.x), Math.round(body[n - 1]!.y));
  return out;
}

/** Inverse of encodeBody: rebuilds all `n` points (odd ones are midpoints). Reuses `out`. */
export function decodeBody(packed: readonly number[], n: number, out: Vec[] = []): Vec[] {
  const evens = Math.ceil(n / 2);
  const hasTail = n > 1 && (n - 1) % 2 !== 0;
  const available = packed.length / 2;
  if (n <= 0 || available < evens + (hasTail ? 1 : 0)) {
    out.length = 0;
    return out;
  }
  for (let i = 0; i < n; i++) {
    const p = out[i] ?? (out[i] = { x: 0, y: 0 });
    if (i % 2 === 0) {
      p.x = packed[i]!;
      p.y = packed[i + 1]!;
    } else if (i === n - 1) {
      p.x = packed[evens * 2]!;
      p.y = packed[evens * 2 + 1]!;
    } else {
      p.x = (packed[i - 1]! + packed[i + 1]!) / 2;
      p.y = (packed[i]! + packed[i + 2]!) / 2;
    }
  }
  out.length = n;
  return out;
}
