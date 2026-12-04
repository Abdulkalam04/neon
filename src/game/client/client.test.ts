import { describe, expect, it } from "vitest";
import { CFG, createGame, DT, update } from "@/game/core";
import { createCamera, snapCamera, updateCamera } from "@/game/render/renderGame";
import { createClientInput, KEY_TURN_LEAD, resolveSteering } from "./desktopInput";
import { advanceFixedStepper, createFixedStepper, MAX_FRAME_MS, SIM_STEP_MS } from "./fixedStep";
import {
  capturePreviousTick,
  createRenderInterpolator,
  interpolatedView,
} from "./renderInterpolation";
import {
  backingStoreSize,
  baseZoomFor,
  growthZoomFactor,
  MAX_DEVICE_PIXEL_RATIO,
  MIN_GROWTH_ZOOM,
  REFERENCE_VISIBLE_WORLD,
  visibleWorld,
} from "./viewport";

describe("canvas backing store", () => {
  it("renders at CSS size x min(devicePixelRatio, 2) — never below full resolution", () => {
    expect(backingStoreSize(400, 800, 1)).toEqual({ width: 400, height: 800, scale: 1 });
    expect(backingStoreSize(400, 800, 2)).toEqual({ width: 800, height: 1600, scale: 2 });
    // 3x phones are capped at 2x, not lowered further.
    expect(backingStoreSize(390, 844, 3)).toEqual({ width: 780, height: 1688, scale: 2 });
    expect(backingStoreSize(1280, 720, 1.5).scale).toBe(1.5);
    expect(MAX_DEVICE_PIXEL_RATIO).toBe(2);
  });

  it("handles bad inputs without producing a zero-size canvas", () => {
    expect(backingStoreSize(0, 0, 0)).toEqual({ width: 1, height: 1, scale: 1 });
    expect(backingStoreSize(Number.NaN, 100, Number.NaN).height).toBe(100);
  });
});

describe("device-independent camera", () => {
  it("shows the same world distance across the short axis on phones and laptops", () => {
    const laptop = visibleWorld(1600, 900, CFG.startLength);
    const phonePortrait = visibleWorld(390, 844, CFG.startLength);
    const phoneLandscape = visibleWorld(844, 390, CFG.startLength);
    expect(laptop.height).toBeCloseTo(REFERENCE_VISIBLE_WORLD);
    expect(phonePortrait.width).toBeCloseTo(REFERENCE_VISIBLE_WORLD);
    expect(phoneLandscape.height).toBeCloseTo(REFERENCE_VISIBLE_WORLD);
    // 4K at 2x and a tiny phone see the same arena on the short side.
    expect(visibleWorld(3840, 2160, CFG.startLength).height).toBeCloseTo(900);
    expect(visibleWorld(360, 640, CFG.startLength).width).toBeCloseTo(900);
  });

  it("zooms out as the snake grows, bounded", () => {
    expect(growthZoomFactor(CFG.startLength)).toBe(1);
    expect(growthZoomFactor(500)).toBeLessThan(1);
    expect(growthZoomFactor(CFG.maxSegments)).toBeGreaterThanOrEqual(MIN_GROWTH_ZOOM);
  });

  it("keeps the world framing on resize / rotation and eases frame-rate independently", () => {
    const state = createGame({ difficulty: "easy", seed: 3 });
    const cam = createCamera();
    snapCamera(cam, state, { w: 1600, h: 900 });
    expect(cam.zoom).toBeCloseTo(baseZoomFor(1600, 900));
    // Rotate a phone: the short side changes, zoom follows immediately.
    updateCamera(cam, state, { w: 390, h: 844 }, 0);
    expect(cam.zoom).toBeCloseTo(baseZoomFor(390, 844));

    // Same real time at 60 fps and 144 fps leaves the camera in the same place.
    const run = (fps: number) => {
      const c = createCamera();
      snapCamera(c, state, { w: 1600, h: 900 });
      c.x -= 300;
      for (let i = 0; i < fps; i++) updateCamera(c, state, { w: 1600, h: 900 }, 1 / fps);
      return c.x;
    };
    expect(run(60)).toBeCloseTo(run(144), 3);
  });
});

describe("fixed 60 Hz timestep", () => {
  const simulate = (hz: number, seconds: number) => {
    const stepper = createFixedStepper();
    let now = 1000;
    let steps = 0;
    advanceFixedStepper(stepper, now);
    for (let i = 0; i < hz * seconds; i++) {
      now += 1000 / hz;
      steps += advanceFixedStepper(stepper, now).steps;
    }
    return steps;
  };

  it("runs the same number of ticks on 30/60/120/144 Hz displays", () => {
    for (const hz of [30, 60, 120, 144]) {
      expect(Math.abs(simulate(hz, 10) - 600)).toBeLessThanOrEqual(1);
    }
  });

  it("clamps long frames so a stall never fast-forwards the game", () => {
    const stepper = createFixedStepper();
    advanceFixedStepper(stepper, 0);
    const result = advanceFixedStepper(stepper, 5000);
    expect(result.elapsedMs).toBe(MAX_FRAME_MS);
    expect(result.steps).toBe(Math.floor(MAX_FRAME_MS / SIM_STEP_MS));
  });

  it("reports interpolation alpha between ticks", () => {
    const stepper = createFixedStepper();
    advanceFixedStepper(stepper, 0);
    const half = advanceFixedStepper(stepper, SIM_STEP_MS / 2);
    expect(half.steps).toBe(0);
    expect(half.alpha).toBeCloseTo(0.5);
  });

  it("moves the snake the same distance per second at any refresh rate", () => {
    const distance = (hz: number) => {
      const state = createGame({ difficulty: "easy", seed: 5, noPlayer: false });
      state.snakes = state.snakes.filter((s) => s.isPlayer);
      state.respawnAt = [];
      const player = state.snakes[0]!;
      const start = { ...player.body[0]! };
      const stepper = createFixedStepper();
      let now = 0;
      advanceFixedStepper(stepper, now);
      for (let i = 0; i < hz; i++) {
        now += 1000 / hz;
        const { steps } = advanceFixedStepper(stepper, now);
        for (let s = 0; s < steps; s++)
          update(state, { [player.id]: { angle: null, boost: false } }, DT);
      }
      return Math.hypot(player.body[0]!.x - start.x, player.body[0]!.y - start.y);
    };
    const d60 = distance(60);
    expect(distance(144)).toBeCloseTo(d60, 0);
    expect(distance(120)).toBeCloseTo(d60, 0);
  });
});

describe("render interpolation", () => {
  it("blends snake bodies between the previous and current tick", () => {
    const state = createGame({ difficulty: "easy", seed: 9 });
    const player = state.snakes.find((s) => s.isPlayer)!;
    const interp = createRenderInterpolator();
    const before = { ...player.body[0]! };
    capturePreviousTick(interp, state);
    update(state, { [player.id]: { angle: null, boost: false } }, DT);
    const after = { ...player.body[0]! };
    const view = interpolatedView(interp, state, 0.25);
    const head = view.snakes.find((s) => s.id === player.id)!.body[0]!;
    expect(head.x).toBeCloseTo(before.x + (after.x - before.x) * 0.25, 4);
    expect(head.y).toBeCloseTo(before.y + (after.y - before.y) * 0.25, 4);
    // The simulation state itself is untouched.
    expect(player.body[0]!.x).toBe(after.x);
    expect(view.orbs).toBe(state.orbs);
  });
});

describe("steering input", () => {
  it("prioritises joystick, then arrow keys, then A/D turning, then the mouse", () => {
    const inp = createClientInput();
    inp.mouse = { x: 110, y: 100 };
    expect(resolveSteering(inp, { x: 100, y: 100 }, 1)).toBeCloseTo(0);
    inp.keyTurn = 1;
    expect(resolveSteering(inp, { x: 100, y: 100 }, 1)).toBeCloseTo(1 + KEY_TURN_LEAD);
    inp.keyAngle = Math.PI / 2;
    expect(resolveSteering(inp, { x: 100, y: 100 }, 1)).toBeCloseTo(Math.PI / 2);
    inp.joyAngle = Math.PI;
    expect(resolveSteering(inp, { x: 100, y: 100 }, 1)).toBeCloseTo(Math.PI);
  });
});
