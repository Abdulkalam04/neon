import { CFG, snakeRadius } from "@/game/core/config";

/** Never render above 2x device pixels: sharp everywhere without 3x phones melting. */
export const MAX_DEVICE_PIXEL_RATIO = 2;
/** Hard ceiling on the backing store's longest side (GPU texture limits on mobile). */
export const MAX_BACKING_SIDE = 8192;
/**
 * World units visible across the SHORTER screen axis at spawn size. A laptop in
 * landscape (short axis = height) and a phone in portrait (short axis = width)
 * both see 900 world units of arena in their tightest direction, so nobody gets
 * a gameplay advantage from a bigger or higher-DPI screen.
 */
export const REFERENCE_VISIBLE_WORLD = 900;
/** Larger snakes zoom out, but never beyond this factor of the base zoom. */
export const MIN_GROWTH_ZOOM = 0.5;

export interface BackingStore {
  width: number;
  height: number;
  /** Device pixels per CSS pixel actually used for this canvas. */
  scale: number;
}

/** Canvas backing size for a CSS size: CSS size x min(devicePixelRatio, 2). */
export function backingStoreSize(cssWidth: number, cssHeight: number, dpr: number): BackingStore {
  const w = Math.max(0, Number.isFinite(cssWidth) ? cssWidth : 0);
  const h = Math.max(0, Number.isFinite(cssHeight) ? cssHeight : 0);
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  let scale = Math.min(ratio, MAX_DEVICE_PIXEL_RATIO);
  const longest = Math.max(w, h, 1);
  if (longest * scale > MAX_BACKING_SIDE) scale = MAX_BACKING_SIDE / longest;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    scale,
  };
}

/** Zoom (CSS px per world unit) at spawn size for a viewport of this CSS size. */
export function baseZoomFor(viewWidth: number, viewHeight: number): number {
  const shortSide = Math.min(viewWidth, viewHeight);
  if (!Number.isFinite(shortSide) || shortSide <= 0) return 1;
  return shortSide / REFERENCE_VISIBLE_WORLD;
}

/** Zoom multiplier for a snake of this length (bigger snake => see more). */
export function growthZoomFactor(length: number): number {
  const ratio = snakeRadius(CFG.startLength) / snakeRadius(Math.max(length, CFG.startLength));
  return Math.max(MIN_GROWTH_ZOOM, Math.pow(ratio, 0.3));
}

/** World units visible on each axis for a viewport and snake length. */
export function visibleWorld(viewWidth: number, viewHeight: number, length: number) {
  const zoom = baseZoomFor(viewWidth, viewHeight) * growthZoomFactor(length);
  return { width: viewWidth / zoom, height: viewHeight / zoom, zoom };
}
