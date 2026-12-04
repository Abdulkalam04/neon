import type { VisualProfile } from "@/lib/qualityProfile";

/**
 * Short-lived, purely cosmetic particles (eat pops, death bursts). They live
 * in world space, never touch the simulation and are pooled so a big fight
 * does not allocate. Counts come from the visual profile, so Performance mode
 * only thins them out.
 */
export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** ms timestamps */
  born: number;
  life: number;
  size: number;
  hue: number;
  ring: boolean;
}

export interface Effects {
  particles: Particle[];
  pool: Particle[];
}

export const MAX_PARTICLES = 900;

export function createEffects(): Effects {
  return { particles: [], pool: [] };
}

function acquire(fx: Effects): Particle | null {
  if (fx.particles.length >= MAX_PARTICLES) return null;
  const p = fx.pool.pop() ?? {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    born: 0,
    life: 0,
    size: 0,
    hue: 0,
    ring: false,
  };
  fx.particles.push(p);
  return p;
}

/** Deterministic-looking spread without Math.random (index-based golden angle). */
const GOLDEN = 2.399963229728653;

/** Small sparkle + ring where food was eaten. */
export function spawnEatPop(
  fx: Effects,
  x: number,
  y: number,
  hue: number,
  now: number,
  profile: VisualProfile,
) {
  const ring = acquire(fx);
  if (ring)
    Object.assign(ring, { x, y, vx: 0, vy: 0, born: now, life: 260, size: 10, hue, ring: true });
  const n = profile.eatParticles;
  for (let i = 0; i < n; i++) {
    const p = acquire(fx);
    if (!p) return;
    const a = i * GOLDEN + now * 0.01;
    const speed = 0.06 + (i % 3) * 0.03;
    Object.assign(p, {
      x,
      y,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed,
      born: now,
      life: 320 + (i % 4) * 40,
      size: 2.2,
      hue,
      ring: false,
    });
  }
}

/** Explosion of sparks and an expanding shock ring where a snake died. */
export function spawnDeathBurst(
  fx: Effects,
  x: number,
  y: number,
  hue: number,
  length: number,
  now: number,
  profile: VisualProfile,
) {
  const scale = Math.min(3, 1 + length / 400);
  const ring = acquire(fx);
  if (ring)
    Object.assign(ring, {
      x,
      y,
      vx: 0,
      vy: 0,
      born: now,
      life: 650,
      size: 60 * scale,
      hue,
      ring: true,
    });
  const n = Math.round(profile.burstParticles * Math.min(2, scale));
  for (let i = 0; i < n; i++) {
    const p = acquire(fx);
    if (!p) return;
    const a = i * GOLDEN;
    const speed = (0.12 + ((i * 7) % 10) * 0.025) * scale;
    Object.assign(p, {
      x,
      y,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed,
      born: now,
      life: 600 + ((i * 13) % 5) * 90,
      size: 3 + (i % 3) * 1.5,
      hue: (hue + (i % 2) * 30) % 360,
      ring: false,
    });
  }
}

/** Advances and draws all particles (call inside the world transform). */
export function drawEffects(ctx: CanvasRenderingContext2D, fx: Effects, now: number, zoom: number) {
  const list = fx.particles;
  if (list.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  let write = 0;
  for (let i = 0; i < list.length; i++) {
    const p = list[i]!;
    const age = now - p.born;
    if (age >= p.life || age < -50) {
      fx.pool.push(p);
      continue;
    }
    list[write++] = p;
    const k = Math.max(0, age) / p.life;
    const fade = 1 - k;
    if (p.ring) {
      ctx.strokeStyle = `hsla(${p.hue}, 100%, 70%, ${fade * 0.8})`;
      ctx.lineWidth = Math.max(1 / zoom, 3 * fade);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.3 + k * 1.2), 0, Math.PI * 2);
      ctx.stroke();
      continue;
    }
    // Ease out: fast at first, then drifting.
    const travel = age * (1 - k * 0.5);
    const x = p.x + p.vx * travel;
    const y = p.y + p.vy * travel;
    ctx.fillStyle = `hsla(${p.hue}, 100%, ${65 + fade * 20}%, ${fade})`;
    const s = Math.max(1.2 / zoom, p.size * (0.5 + fade * 0.5));
    ctx.beginPath();
    ctx.arc(x, y, s, 0, Math.PI * 2);
    ctx.fill();
  }
  list.length = write;
  ctx.restore();
}

export function clearEffects(fx: Effects) {
  for (const p of fx.particles) fx.pool.push(p);
  fx.particles.length = 0;
}
