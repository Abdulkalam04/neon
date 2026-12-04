/** Mutable input shared by the play loop, mouse/keyboard handlers and the touch joystick. */
export interface ClientInput {
  /** Desired heading sent to the simulation. */
  angle: number | null;
  boost: boolean;
  /** Last mouse position in CSS pixels, or null when the mouse is not steering. */
  mouse: { x: number; y: number } | null;
  /** Joystick heading, or null when the stick is idle. */
  joyAngle: number | null;
  /** Keyboard steering: -1 left, +1 right, 0 none. */
  keyTurn: number;
  /** Keyboard "point" steering from arrow keys (absolute direction), or null. */
  keyAngle: number | null;
}

export function createClientInput(): ClientInput {
  return { angle: null, boost: false, mouse: null, joyAngle: null, keyTurn: 0, keyAngle: null };
}

export function resetClientInput(inp: ClientInput) {
  inp.angle = null;
  inp.boost = false;
  inp.mouse = null;
  inp.joyAngle = null;
  inp.keyTurn = 0;
  inp.keyAngle = null;
}

/** Radians the target heading leads the current heading while A/D is held. */
export const KEY_TURN_LEAD = 1.2;

/**
 * Resolves the steering target. Priority: joystick, keyboard, mouse.
 * `headScreen` is the player head in CSS pixels; `heading` its current angle.
 */
export function resolveSteering(
  inp: ClientInput,
  headScreen: { x: number; y: number } | null,
  heading: number,
): number | null {
  if (inp.joyAngle !== null) return inp.joyAngle;
  if (inp.keyAngle !== null) return inp.keyAngle;
  if (inp.keyTurn !== 0) return heading + inp.keyTurn * KEY_TURN_LEAD;
  if (inp.mouse && headScreen) {
    const dx = inp.mouse.x - headScreen.x;
    const dy = inp.mouse.y - headScreen.y;
    // Mouse right on top of the head: keep going straight instead of jittering.
    if (dx * dx + dy * dy < 9) return inp.angle;
    return Math.atan2(dy, dx);
  }
  return inp.angle;
}

const ARROWS: Record<string, [number, number]> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

/**
 * Mouse steers toward the pointer; left click or Space boosts. Keyboard fallback:
 * arrow keys point the snake (combine for diagonals), A/D turn left/right,
 * W/Shift also boost. Returns a disposer.
 */
export function attachDesktopInput(
  canvas: HTMLCanvasElement,
  inp: ClientInput,
  isBlocked: () => boolean,
): () => void {
  const arrowsDown = new Set<string>();
  const turnKeys = new Set<string>();
  const boostKeys = new Set<string>();
  let mouseBoost = false;
  const syncBoost = () => {
    inp.boost = !isBlocked() && (mouseBoost || boostKeys.size > 0);
  };
  const syncArrows = () => {
    let x = 0,
      y = 0;
    for (const key of arrowsDown) {
      const v = ARROWS[key]!;
      x += v[0];
      y += v[1];
    }
    inp.keyAngle = x === 0 && y === 0 ? null : Math.atan2(y, x);
    inp.keyTurn = (turnKeys.has("KeyD") ? 1 : 0) - (turnKeys.has("KeyA") ? 1 : 0);
  };

  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    if (inp.mouse) {
      inp.mouse.x = e.clientX;
      inp.mouse.y = e.clientY;
    } else inp.mouse = { x: e.clientX, y: e.clientY };
  };
  const onDown = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    mouseBoost = true;
    syncBoost();
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    mouseBoost = false;
    syncBoost();
  };
  const onKey = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest?.("input, textarea, select, [contenteditable='true']")) return;
    const down = e.type === "keydown";
    const code = e.code;
    if (code === "Space" || code === "KeyW" || code === "ShiftLeft" || code === "ShiftRight") {
      if (code === "Space") e.preventDefault();
      if (down) boostKeys.add(code);
      else boostKeys.delete(code);
      syncBoost();
    } else if (code in ARROWS) {
      e.preventDefault();
      if (down) arrowsDown.add(code);
      else arrowsDown.delete(code);
      syncArrows();
    } else if (code === "KeyA" || code === "KeyD") {
      if (down) turnKeys.add(code);
      else turnKeys.delete(code);
      syncArrows();
    }
  };
  const clear = () => {
    mouseBoost = false;
    arrowsDown.clear();
    turnKeys.clear();
    boostKeys.clear();
    inp.boost = false;
    inp.keyAngle = null;
    inp.keyTurn = 0;
  };
  const onVisibility = () => {
    if (document.hidden) clear();
  };

  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerdown", onDown);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("keydown", onKey);
  window.addEventListener("keyup", onKey);
  window.addEventListener("blur", clear);
  window.addEventListener("neon-reset-input", clear);
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    canvas.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerdown", onDown);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("keyup", onKey);
    window.removeEventListener("blur", clear);
    window.removeEventListener("neon-reset-input", clear);
    document.removeEventListener("visibilitychange", onVisibility);
    clear();
  };
}
