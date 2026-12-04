import {
  CFG,
  MAX_ORB_RADIUS,
  snakeRadius,
  type GameState,
  type Orb,
  type Snake,
  type Vec,
} from "@/game/core";
import { gridQueryRect } from "@/game/core/grid";
import { getOrbIndex } from "@/game/core/orbIndex";
import {
  drawSnake,
  type DrawSnakeOptions,
  type SkinPattern,
  type SnakeSkin,
  DEFAULT_SKIN,
  clearDrawSnakeCaches,
} from "./drawSnake";
import { VISUAL_PROFILE, type VisualProfile } from "@/lib/qualityProfile";
import { baseZoomFor, growthZoomFactor } from "@/game/client/viewport";

// Reusable scratch buffer for downsampled body points — avoids a new array allocation
// every frame per visible snake. Cleared and refilled in renderGame().
const ptsBuffer: Vec[] = [];
const orderedSnakes: Snake[] = [];
const visibleNormalOrbs: Orb[] = [];
const visibleDeathOrbs: Orb[] = [];
const snakeDrawOptions: DrawSnakeOptions = {};

export interface Camera {
  x: number;
  y: number;
  zoom: number;
  baseZoom: number;
}

export interface View {
  w: number;
  h: number;
}

export function createCamera(): Camera {
  return { x: 0, y: 0, zoom: 1, baseZoom: 1 };
}

/**
 * Follows the player's head and zooms out as it grows. `dt` is real elapsed
 * seconds, so the camera eases at the same speed at 30, 60 or 144 fps. The base
 * zoom comes from a fixed world-unit reference (see viewport.ts), so every
 * screen size sees the same amount of arena.
 */
export function updateCamera(cam: Camera, state: GameState, view: View, dt: number) {
  const base = baseZoomFor(view.w, view.h);
  const rescale = cam.baseZoom > 0 && base !== cam.baseZoom ? base / cam.baseZoom : 1;
  cam.baseZoom = base;
  // A resize / rotation keeps the same world framing instead of easing from the old zoom.
  if (rescale !== 1) cam.zoom *= rescale;
  const p = findPlayerSnake(state);
  if (!p || !p.alive) return;
  const h = p.body[0]!;
  const k = 1 - Math.exp(-Math.max(0, dt) * 12);
  cam.x += (h.x - cam.x) * k;
  cam.y += (h.y - cam.y) * k;
  const target = base * growthZoomFactor(p.length);
  cam.zoom += (target - cam.zoom) * (1 - Math.exp(-Math.max(0, dt) * 2));
}

/** Puts the camera on the player instantly (spawn, respawn, first frame). */
export function snapCamera(cam: Camera, state: GameState, view: View) {
  const base = baseZoomFor(view.w, view.h);
  cam.baseZoom = base;
  const p = findPlayerSnake(state);
  if (!p) {
    cam.zoom = base;
    return;
  }
  cam.x = p.body[0]!.x;
  cam.y = p.body[0]!.y;
  cam.zoom = base * growthZoomFactor(p.length);
}

/** Food is never drawn smaller than this many CSS pixels (core radius), at any zoom. */
export const MIN_FOOD_SCREEN_RADIUS = 2.6;

/**
 * Collects every orb whose centre lies inside the rectangle, split into
 * ordinary food and death drops. No count cap of any kind: what is on screen
 * is drawn. Uses the per-tick spatial orb index instead of scanning all orbs.
 */
export function collectVisibleOrbs(
  state: GameState,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  normalOut: Orb[],
  deathOut: Orb[],
) {
  normalOut.length = 0;
  deathOut.length = 0;
  const orbs = state.orbs;
  gridQueryRect(getOrbIndex(state), minX, minY, maxX, maxY, (i) => {
    const o = orbs[i];
    if (!o || o.x < minX || o.x > maxX || o.y < minY || o.y > maxY) return;
    if (o.kind === "death") deathOut.push(o);
    else normalOut.push(o);
  });
}

/** 0..1 scale-in for freshly spawned food so it appears smoothly instead of popping. */
export function orbPopIn(o: Orb, tick: number): number {
  if (o.born === undefined || o.kind === "death") return 1;
  const age = (tick - o.born) / 18;
  return age >= 1 ? 1 : Math.max(0.15, age);
}

/** Compensates for camera zoom while keeping the starting-size rendering unchanged. */
export function orbScreenScale(zoom: number, refZoom = 1): number {
  if (!Number.isFinite(zoom) || zoom <= 0 || !Number.isFinite(refZoom) || refZoom <= 0) return 1;
  return Math.max(1, Math.min(2.6, refZoom / zoom));
}

export function worldToScreen(cam: Camera, view: View, p: Vec, out: Vec = { x: 0, y: 0 }): Vec {
  out.x = (p.x - cam.x) * cam.zoom + view.w / 2;
  out.y = (p.y - cam.y) * cam.zoom + view.h / 2;
  return out;
}

export function screenToWorld(cam: Camera, view: View, p: Vec, out: Vec = { x: 0, y: 0 }): Vec {
  out.x = (p.x - view.w / 2) / cam.zoom + cam.x;
  out.y = (p.y - view.h / 2) / cam.zoom + cam.y;
  return out;
}

function findPlayerSnake(state: GameState): Snake | undefined {
  for (const snake of state.snakes) if (snake.id === state.playerId) return snake;
  return undefined;
}

const PATTERNS: SkinPattern[] = ["solid", "stripes", "gradient", "dots", "checker", "zebra"];
const botSkinCache = new Map<number, SnakeSkin>();
function botSkin(s: Snake): SnakeSkin {
  let skin = botSkinCache.get(s.id);
  if (!skin) {
    skin = {
      ...DEFAULT_SKIN,
      primary: hslToHex(s.hue, 95, 58),
      secondary: hslToHex((s.hue + 40 + (s.skinIndex % 5) * 30) % 360, 90, 50),
      pattern: PATTERNS[s.skinIndex % PATTERNS.length]!,
      eyes: {
        ...DEFAULT_SKIN.eyes,
        shape: (["round", "oval", "angry", "cute"] as const)[s.skinIndex % 4]!,
        followMouse: false,
      },
      glow: 0.25,
    };
    if (botSkinCache.size > 500) botSkinCache.clear();
    botSkinCache.set(s.id, skin);
  }
  return skin;
}

export interface RenderOptions {
  time: number;
  playerSkin: SnakeSkin;
  mouseWorld: Vec | null;
  /** Decorative-effects profile (Performance mode). Never changes food, snakes or resolution. */
  profile?: Readonly<VisualProfile>;
  /** 0..1 screen shake strength. */
  shake?: number;
  floaters?: Floater[];
}

export interface Floater {
  x: number;
  y: number;
  text: string;
  born: number;
}

export function renderGame(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  cam: Camera,
  view: View,
  opts: RenderOptions,
) {
  const { w, h } = view;
  const R = state.worldRadius;
  const profile = opts.profile ?? VISUAL_PROFILE;
  ctx.fillStyle = "#03040a";
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  const shake = opts.shake ?? 0;
  ctx.translate(
    w / 2 + Math.sin(opts.time * 0.031) * shake * 10,
    h / 2 + Math.cos(opts.time * 0.037) * shake * 10,
  );
  ctx.scale(cam.zoom, cam.zoom);
  ctx.translate(-cam.x, -cam.y);

  const halfW = w / 2 / cam.zoom,
    halfH = h / 2 / cam.zoom;
  const left = cam.x - halfW,
    right = cam.x + halfW,
    top = cam.y - halfH,
    bottom = cam.y + halfH;

  // Arena floor + grid (clipped to the circle)
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.fillStyle = getArenaGradients(ctx, R).floor;
  ctx.fill();
  ctx.clip();
  ctx.strokeStyle = "rgba(34,228,255,0.055)";
  ctx.lineWidth = 1 / cam.zoom;
  const step = 80;
  ctx.beginPath();
  for (let x = Math.floor(left / step) * step; x < right; x += step) {
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
  }
  for (let y = Math.floor(top / step) * step; y < bottom; y += step) {
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
  }
  ctx.stroke();
  {
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    for (let x = Math.floor(left / 120) * 120; x < right; x += 120)
      for (let y = Math.floor(top / 120) * 120; y < bottom; y += 120) {
        ctx.beginPath();
        ctx.arc(x + 40, y + 24, 1, 0, Math.PI * 2);
        ctx.fill();
      }
  }
  {
    ctx.fillStyle = "rgba(130,210,255,0.2)";
    const parallax = 0.18;
    for (let i = 0; i < profile.ambientParticles; i++) {
      const x = cam.x * parallax + cam.x + (((i * 127) % view.w) - view.w / 2) / cam.zoom;
      const y = cam.y * parallax + cam.y + (((i * 83) % view.h) - view.h / 2) / cam.zoom;
      ctx.beginPath();
      ctx.arc(x, y, 0.8 / cam.zoom, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // Boundary ring and the final danger band.
  ctx.save();
  ctx.fillStyle = getArenaGradients(ctx, R).danger;
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,43,214,0.8)";
  ctx.lineWidth = 5;
  ctx.setLineDash([18, 14]);
  ctx.lineDashOffset = -opts.time * 0.025;
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Food: EVERY orb in the viewport (+ margin) is drawn, above the floor and
  // below all snakes. Culling uses the spatial orb index (only on-screen grid
  // cells are visited); sprites are cached per hue and blitted additively.
  const t = opts.time;
  const orbScale = orbScreenScale(cam.zoom, cam.baseZoom);
  const margin = Math.max(MAX_ORB_RADIUS * 4, 40 / cam.zoom);
  collectVisibleOrbs(
    state,
    left - margin,
    top - margin,
    right + margin,
    bottom + margin,
    visibleNormalOrbs,
    visibleDeathOrbs,
  );
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const minCore = MIN_FOOD_SCREEN_RADIUS / cam.zoom;
  for (let i = 0; i < visibleNormalOrbs.length; i++) {
    const o = visibleNormalOrbs[i]!;
    const pulse = 0.88 + 0.12 * Math.sin(t / 280 + o.id);
    const grow = orbPopIn(o, state.tick);
    const core = Math.max(minCore, o.r * orbScale) * pulse * grow;
    const s = core * 5.2;
    ctx.drawImage(orbSprite(o.hue), o.x - s / 2, o.y - s / 2, s, s);
  }
  for (let i = 0; i < visibleDeathOrbs.length; i++)
    drawDeathOrb(ctx, visibleDeathOrbs[i]!, state.tick, t, false, orbScale, cam.zoom);
  ctx.restore();
  visibleNormalOrbs.length = 0;
  visibleDeathOrbs.length = 0;

  // Snakes (player last so it's on top).
  orderedSnakes.length = 0;
  let playerSnake: Snake | undefined;
  let boostingPlayer: Snake | undefined;
  for (const snake of state.snakes) {
    if (!snake.alive) continue;
    if (snake.isPlayer) playerSnake = snake;
    else orderedSnakes.push(snake);
    if (profile.speedLines && !boostingPlayer && snake.id === state.playerId && snake.boosting) {
      boostingPlayer = snake;
    }
  }
  if (playerSnake) orderedSnakes.push(playerSnake);
  const ordered = orderedSnakes;
  for (const s of ordered) {
    const head = s.body[0]!;
    const r = snakeRadius(s.length);
    const reach = s.body.length * r * 0.5 + 50;
    if (
      head.x < left - reach ||
      head.x > right + reach ||
      head.y < top - reach ||
      head.y > bottom + reach
    )
      continue;
    // Reuse the module-level ptsBuffer instead of allocating a new Vec[] each frame.
    ptsBuffer.length = 0;
    for (let i = 0; i < s.body.length; i += 2) ptsBuffer.push(s.body[i]!);
    const sk = s.isPlayer ? opts.playerSkin : botSkin(s);
    snakeDrawOptions.radius = r;
    snakeDrawOptions.time = t;
    snakeDrawOptions.lookAt = s.isPlayer ? opts.mouseWorld : null;
    snakeDrawOptions.boosting = s.boosting;
    snakeDrawOptions.glow = true;
    snakeDrawOptions.particles = profile.boostParticles;
    drawSnake(ctx, sk, ptsBuffer, snakeDrawOptions);
  }

  if (boostingPlayer) {
    const head = boostingPlayer.body[0]!;
    ctx.save();
    ctx.strokeStyle = "rgba(120,235,255,0.22)";
    ctx.lineWidth = 1 / cam.zoom;
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2 + t * 0.0006;
      const length = 28 + (i % 3) * 12;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      ctx.beginPath();
      ctx.moveTo(head.x - dx * length, head.y - dy * length);
      ctx.lineTo(head.x - dx * (length + 18), head.y - dy * (length + 18));
      ctx.stroke();
    }
    ctx.restore();
  }

  // Names
  ctx.textAlign = "center";
  ctx.font = `600 ${Math.round(13 / Math.max(cam.zoom, 0.6))}px 'Chakra Petch', sans-serif`;
  for (const s of ordered) {
    const hd = s.body[0]!;
    if (hd.x < left || hd.x > right || hd.y < top || hd.y > bottom) continue;
    const label = s.name;
    {
      const width = ctx.measureText(label).width + 12 / Math.max(cam.zoom, 0.6);
      ctx.fillStyle = "rgba(3,6,16,0.72)";
      ctx.fillRect(
        hd.x - width / 2,
        hd.y - snakeRadius(s.length) - 25 / Math.max(cam.zoom, 0.6),
        width,
        18 / Math.max(cam.zoom, 0.6),
      );
    }
    ctx.fillStyle = s.isPlayer ? "rgba(255,255,255,0.98)" : "rgba(220,230,255,0.82)";
    ctx.strokeStyle = "rgba(0,0,0,0.9)";
    ctx.lineWidth = 2 / Math.max(cam.zoom, 0.6);
    ctx.strokeText(label, hd.x, hd.y - snakeRadius(s.length) - 12);
    ctx.fillText(label, hd.x, hd.y - snakeRadius(s.length) - 12);
  }

  // Floating "+N" text
  if (opts.floaters?.length) {
    ctx.font = `700 ${Math.round(16 / Math.max(cam.zoom, 0.6))}px 'Audiowide', sans-serif`;
    for (const f of opts.floaters) {
      const age = (t - f.born) / 800;
      if (age < 0 || age > 1) continue;
      if (f.x < left - 60 || f.x > right + 60 || f.y < top - 60 || f.y > bottom + 60) continue;
      ctx.globalAlpha = 1 - age;
      ctx.fillStyle = "#9dff3a";
      ctx.drawImage(orbSprite(110), f.x - 12, f.y - age * 40 - 12, 24, 24);
      ctx.fillText(f.text, f.x, f.y - age * 40);
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  if (cam.zoom < cam.baseZoom * 0.8) {
    drawDeathOrbIndicators(ctx, state, cam, view);
  }

  const player = findPlayerSnake(state);
  if (player?.alive) {
    const distance = R - Math.hypot(player.body[0]!.x, player.body[0]!.y);
    if (distance < 250) {
      const dangerAlpha = Math.min(0.24, (250 - distance) / 850);
      ctx.fillStyle = getVignetteGradient(ctx, w, h);
      ctx.globalAlpha = dangerAlpha / 0.24;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#ff789c";
      ctx.font = "700 12px 'Chakra Petch', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("DANGER ZONE", w / 2, h - 24);
    }
  }

  if (
    opts.time - minimapCache.updatedAt >= MINIMAP_INTERVAL_MS ||
    opts.time < minimapCache.updatedAt
  ) {
    updateMinimapCache(state, cam, view);
    minimapCache.updatedAt = opts.time;
  }
  if (minimapCache.canvas) ctx.drawImage(minimapCache.canvas, 0, 0, w, h);
  else drawMinimap(ctx, state, cam, view);
}

const MINIMAP_INTERVAL_MS = 50;

interface ArenaGradients {
  radius: number;
  floor: CanvasGradient;
  danger: CanvasGradient;
}

let arenaGradientCache = new WeakMap<CanvasRenderingContext2D, ArenaGradients>();
let vignetteCache = new WeakMap<
  CanvasRenderingContext2D,
  { width: number; height: number; gradient: CanvasGradient }
>();
function getArenaGradients(ctx: CanvasRenderingContext2D, radius: number): ArenaGradients {
  const existing = arenaGradientCache.get(ctx);
  if (existing?.radius === radius) return existing;
  const floor = ctx.createRadialGradient(0, 0, radius * 0.08, 0, 0, radius * 1.08);
  floor.addColorStop(0, "#17264a");
  floor.addColorStop(0.55, "#0b132b");
  floor.addColorStop(1, "#040611");
  const danger = ctx.createRadialGradient(0, 0, Math.max(0, radius - 300), 0, 0, radius);
  danger.addColorStop(0, "rgba(255,30,110,0)");
  danger.addColorStop(0.86, "rgba(255,30,110,0)");
  danger.addColorStop(1, "rgba(255,30,110,0.28)");
  const gradients = { radius, floor, danger };
  arenaGradientCache.set(ctx, gradients);
  return gradients;
}

function getVignetteGradient(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const cached = vignetteCache.get(ctx);
  if (cached?.width === width && cached.height === height) return cached.gradient;
  const gradient = ctx.createRadialGradient(
    width / 2,
    height / 2,
    Math.min(width, height) * 0.22,
    width / 2,
    height / 2,
    Math.max(width, height) * 0.72,
  );
  gradient.addColorStop(0.65, "rgba(255,24,90,0)");
  gradient.addColorStop(1, "rgba(255,24,90,0.24)");
  vignetteCache.set(ctx, { width, height, gradient });
  return gradient;
}

const minimapCache: { canvas: HTMLCanvasElement | null; updatedAt: number } = {
  canvas: null,
  updatedAt: -Infinity,
};

function updateMinimapCache(state: GameState, cam: Camera, view: View) {
  if (typeof document === "undefined") return;
  const canvas = (minimapCache.canvas ??= document.createElement("canvas"));
  const width = Math.min(2048, Math.max(1, Math.round(view.w)));
  const height = Math.min(2048, Math.max(1, Math.round(view.h)));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(canvas.width / view.w, 0, 0, canvas.height / view.h, 0, 0);
  drawMinimap(ctx, state, cam, view);
}

export function clearRenderCaches() {
  clearDrawSnakeCaches();
  for (const canvas of orbSpriteCache.values()) canvas.width = canvas.height = 1;
  orbSpriteCache.clear();
  botSkinCache.clear();
  arenaGradientCache = new WeakMap();
  vignetteCache = new WeakMap();
  if (minimapCache.canvas) {
    minimapCache.canvas.width = minimapCache.canvas.height = 1;
    minimapCache.canvas = null;
  }
  minimapCache.updatedAt = -Infinity;
}

const TICKS_PER_SEC = 60;
const easeOutBack = (x: number) => {
  const c1 = 1.70158,
    c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};

export function deathOrbOpacity(secondsRemaining: number): number {
  return Math.max(0, Math.min(1, secondsRemaining / 8));
}

/**
 * One death-drop orb. Layers (all additive): wide soft beacon, hue-tinted glow
 * sprite, white-hot core, pulsing golden ring and a slowly spinning sparkle.
 * Pops in with an overshoot when it spawns and fades smoothly before it expires.
 */
function drawDeathOrb(
  ctx: CanvasRenderingContext2D,
  o: Orb,
  tick: number,
  t: number,
  low: boolean,
  orbScale: number,
  zoom: number,
) {
  const age = (tick - (o.born ?? tick)) / TICKS_PER_SEC;
  const pop = age < 0.45 ? Math.max(0, easeOutBack(age / 0.45)) : 1;
  const left = (CFG.deathOrbLifeTicks - (tick - (o.born ?? tick))) / TICKS_PER_SEC;
  const fade = deathOrbOpacity(left);
  const pulse = 1 + 0.12 * Math.sin(t / 260 + o.id * 0.7);
  const screenRadius = Math.min(14, o.r * orbScale * zoom * pop * pulse);
  const r = Math.max(7, screenRadius) / zoom;
  if (r <= 0) return;
  ctx.globalAlpha = fade;

  // Wide, faint beacon so clusters read as a glowing patch from far away.
  const b = Math.min(r * 7, 42 / zoom);
  ctx.globalAlpha = fade * 0.55;
  ctx.drawImage(orbSprite(o.hue), o.x - b / 2, o.y - b / 2, b, b);
  // Body glow
  ctx.globalAlpha = fade;
  const g = Math.min(r * 3.2, 28 / zoom);
  ctx.drawImage(orbSprite(o.hue), o.x - g / 2, o.y - g / 2, g, g);
  // White-hot core
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(o.x, o.y, r * 0.42, 0, Math.PI * 2);
  ctx.fill();
  // Pulsing golden ring (expands and fades on a 1.2 s loop, offset per orb)
  const ph = (((t / 1200 + o.id * 0.137) % 1) + 1) % 1;
  ctx.strokeStyle = "#ffd23a";
  ctx.lineWidth = Math.max(1.5, r * 0.14);
  ctx.globalAlpha = fade * (1 - ph) * 0.9;
  ctx.beginPath();
  ctx.arc(o.x, o.y, r * (0.7 + ph * 1.1), 0, Math.PI * 2);
  ctx.stroke();
  if (!low) {
    // Slowly spinning four-point sparkle
    ctx.globalAlpha = fade * 0.85;
    ctx.fillStyle = "#fff6c8";
    const a = t / 900 + o.id;
    const L = r * 1.5,
      w = r * 0.14;
    for (let k = 0; k < 2; k++) {
      const ang = a + (k * Math.PI) / 2;
      const c = Math.cos(ang),
        s = Math.sin(ang);
      ctx.beginPath();
      ctx.moveTo(o.x + c * L, o.y + s * L);
      ctx.lineTo(o.x - s * w, o.y + c * w);
      ctx.lineTo(o.x - c * L, o.y - s * L);
      ctx.lineTo(o.x + s * w, o.y - c * w);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

const deathArrowCandidates = [
  { x: 0, y: 0, distanceSq: Infinity, angle: 0 },
  { x: 0, y: 0, distanceSq: Infinity, angle: 0 },
  { x: 0, y: 0, distanceSq: Infinity, angle: 0 },
];

function drawDeathOrbIndicators(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  cam: Camera,
  view: View,
) {
  for (let i = 0; i < deathArrowCandidates.length; i++)
    deathArrowCandidates[i]!.distanceSq = Infinity;
  const maxDistanceSq = 1500 * 1500;
  const halfW = view.w / 2;
  const halfH = view.h / 2;

  for (let i = 0; i < state.orbs.length; i++) {
    const orb = state.orbs[i]!;
    if (orb.kind !== "death") continue;
    const dx = orb.x - cam.x;
    const dy = orb.y - cam.y;
    const distanceSq = dx * dx + dy * dy;
    if (distanceSq > maxDistanceSq) continue;
    const screenX = halfW + dx * cam.zoom;
    const screenY = halfH + dy * cam.zoom;
    if (screenX >= 24 && screenX <= view.w - 24 && screenY >= 24 && screenY <= view.h - 24)
      continue;

    const angle = Math.atan2(dy, dx);
    let duplicate = false;
    for (let i = 0; i < deathArrowCandidates.length; i++) {
      const candidate = deathArrowCandidates[i]!;
      if (candidate.distanceSq === Infinity) continue;
      let angleDelta = Math.abs(angle - candidate.angle);
      if (angleDelta > Math.PI) angleDelta = Math.PI * 2 - angleDelta;
      if (angleDelta < 0.18) {
        duplicate = true;
        if (distanceSq < candidate.distanceSq) {
          candidate.x = dx;
          candidate.y = dy;
          candidate.distanceSq = distanceSq;
          candidate.angle = angle;
        }
        break;
      }
    }
    if (duplicate) continue;

    let insertAt = -1;
    for (let i = 0; i < deathArrowCandidates.length; i++) {
      if (distanceSq < deathArrowCandidates[i]!.distanceSq) {
        insertAt = i;
        break;
      }
    }
    if (insertAt < 0) continue;
    for (let i = deathArrowCandidates.length - 1; i > insertAt; i--) {
      const from = deathArrowCandidates[i - 1]!;
      const to = deathArrowCandidates[i]!;
      to.x = from.x;
      to.y = from.y;
      to.distanceSq = from.distanceSq;
      to.angle = from.angle;
    }
    const candidate = deathArrowCandidates[insertAt]!;
    candidate.x = dx;
    candidate.y = dy;
    candidate.distanceSq = distanceSq;
    candidate.angle = angle;
  }

  ctx.save();
  ctx.fillStyle = "#ffd23a";
  ctx.strokeStyle = "#fff3a0";
  ctx.lineWidth = 1.5;
  for (let i = 0; i < deathArrowCandidates.length; i++) {
    const candidate = deathArrowCandidates[i]!;
    if (candidate.distanceSq === Infinity) continue;
    const dx = candidate.x;
    const dy = candidate.y;
    const rayScale = Math.min(
      (halfW - 20) / Math.max(1, Math.abs(dx)),
      (halfH - 20) / Math.max(1, Math.abs(dy)),
    );
    const x = halfW + dx * rayScale;
    const y = halfH + dy * rayScale;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(candidate.angle);
    ctx.beginPath();
    ctx.moveTo(11, 0);
    ctx.lineTo(-7, -6);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-7, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

// Pre-rendered orb glow sprites, one per quantized hue, so we blit instead of
// drawing radial gradients for every orb every frame.
const orbSpriteCache = new Map<number, HTMLCanvasElement>();
function orbSprite(hue: number): HTMLCanvasElement {
  const key = (((Math.round(hue / 12) * 12) % 360) + 360) % 360;
  let c = orbSpriteCache.get(key);
  if (!c) {
    c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d")!;
    const grad = g.createRadialGradient(32, 32, 1, 32, 32, 32);
    grad.addColorStop(0, `hsla(${key} 100% 92% / 1)`);
    grad.addColorStop(0.18, `hsl(${key} 100% 72%)`);
    grad.addColorStop(0.3, `hsl(${key} 100% 62%)`);
    grad.addColorStop(0.46, `hsla(${key} 100% 60% / 0.34)`);
    grad.addColorStop(1, `hsla(${key} 100% 60% / 0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    if (orbSpriteCache.size >= 24) {
      const oldest = orbSpriteCache.keys().next().value;
      if (oldest !== undefined) {
        const old = orbSpriteCache.get(oldest);
        if (old) old.width = old.height = 1;
        orbSpriteCache.delete(oldest);
      }
    }
    orbSpriteCache.set(key, c);
  }
  return c;
}

function drawMinimap(ctx: CanvasRenderingContext2D, state: GameState, cam: Camera, view: View) {
  const size = Math.min(view.w >= 700 ? 164 : 112, view.w * 0.24);
  const cx = view.w - size / 2 - 14,
    cy = size / 2 + 14;
  const k = size / 2 / state.worldRadius;
  ctx.save();
  ctx.fillStyle = "rgba(10,14,32,0.7)";
  ctx.strokeStyle = "rgba(255,43,214,0.6)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  const me = findPlayerSnake(state);
  const mh = me?.body[0];
  // Death-drop beacons: pulsing gold dots so a fresh kill is visible at a glance.
  const mt = performance.now();
  ctx.fillStyle = "#ffd23a";
  ctx.globalAlpha = 0.55 + 0.45 * Math.sin(mt / 250);
  for (const o of state.orbs) {
    if (o.kind !== "death") continue;
    ctx.fillRect(cx + o.x * k - 1.7, cy + o.y * k - 1.7, 3.4, 3.4);
  }
  ctx.globalAlpha = 1;
  for (const s of state.snakes) {
    if (!s.alive) continue;
    const hd = s.body[0]!;
    if (!s.isPlayer && mh && Math.hypot(hd.x - mh.x, hd.y - mh.y) > 1600) continue;
    ctx.fillStyle = s.isPlayer ? "#ffffff" : `hsl(${s.hue} 90% 60%)`;
    ctx.beginPath();
    ctx.arc(
      cx + hd.x * k,
      cy + hd.y * k,
      s.isPlayer ? 3.5 : 1.8 + Math.min(3, s.length / 150),
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  ctx.strokeStyle = "rgba(34,228,255,0.5)";
  ctx.strokeRect(
    cx + (cam.x - view.w / 2 / cam.zoom) * k,
    cy + (cam.y - view.h / 2 / cam.zoom) * k,
    (view.w / cam.zoom) * k,
    (view.h / cam.zoom) * k,
  );
  ctx.restore();
}

function hslToHex(h: number, s: number, l: number) {
  s /= 100;
  l /= 100;
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

export function hexToHue(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255,
    g = ((n >> 8) & 255) / 255,
    b = (n & 255) / 255;
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b),
    d = max - min;
  if (d === 0) return 0;
  let hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hue *= 60;
  return (hue + 360) % 360;
}
