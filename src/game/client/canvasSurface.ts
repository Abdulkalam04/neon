import { backingStoreSize } from "./viewport";

export interface CanvasSurface {
  ctx: CanvasRenderingContext2D;
  /** CSS-pixel size of the canvas (what the renderer and camera work in). */
  view: { w: number; h: number };
  /** Re-reads the CSS size and devicePixelRatio and resizes the backing store if needed. */
  resize: () => void;
  /** Maps CSS pixels to device pixels for this frame. */
  beginFrame: () => void;
  dispose: () => void;
}

/**
 * Keeps a canvas's backing store at CSS size x min(devicePixelRatio, 2).
 * Reacts to element resizes (ResizeObserver), window / visual-viewport resizes,
 * orientation changes and devicePixelRatio changes (moving between monitors,
 * browser zoom), so the picture is never stretched or blurry.
 */
export function createCanvasSurface(canvas: HTMLCanvasElement): CanvasSurface {
  const ctx = canvas.getContext("2d", { alpha: false }) ?? canvas.getContext("2d")!;
  const view = { w: 0, h: 0 };
  let scaleX = 1;
  let scaleY = 1;

  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    view.w = rect.width || canvas.clientWidth;
    view.h = rect.height || canvas.clientHeight;
    const store = backingStoreSize(view.w, view.h, window.devicePixelRatio || 1);
    if (canvas.width !== store.width) canvas.width = store.width;
    if (canvas.height !== store.height) canvas.height = store.height;
    scaleX = view.w > 0 ? canvas.width / view.w : 1;
    scaleY = view.h > 0 ? canvas.height / view.h : 1;
  };

  let dprQuery: MediaQueryList | null = null;
  const onDprChange = () => {
    resize();
    watchDpr();
  };
  const watchDpr = () => {
    dprQuery?.removeEventListener("change", onDprChange);
    if (typeof window.matchMedia !== "function") return;
    dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    dprQuery.addEventListener?.("change", onDprChange);
  };

  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => resize()) : null;
  observer?.observe(canvas);
  window.addEventListener("resize", resize);
  window.addEventListener("orientationchange", resize);
  window.visualViewport?.addEventListener("resize", resize);
  watchDpr();
  resize();

  return {
    ctx,
    view,
    resize,
    beginFrame: () => ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0),
    dispose: () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("orientationchange", resize);
      window.visualViewport?.removeEventListener("resize", resize);
      dprQuery?.removeEventListener("change", onDprChange);
    },
  };
}
