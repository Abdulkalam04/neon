import { CFG } from "./config";
import { clearGrid, createGrid, gridInsert, type Grid } from "./grid";
import type { GameState, Orb } from "./types";

/**
 * Spatial index of `state.orbs` (payload = orb index) for viewport culling.
 * Rebuilt at most once per simulation tick (or when the orb array is replaced,
 * e.g. by a new network snapshot) — never once per rendered frame — so drawing
 * only touches the cells on screen instead of scanning every orb.
 */
interface OrbIndexCache {
  grid: Grid;
  orbs: Orb[] | null;
  tick: number;
  length: number;
  worldRadius: number;
}

const cache = new WeakMap<object, OrbIndexCache>();

export function getOrbIndex(state: GameState): Grid {
  let entry = cache.get(state);
  if (!entry || entry.worldRadius !== state.worldRadius) {
    entry = {
      grid: createGrid(CFG.gridCell, state.worldRadius || CFG.worldRadius),
      orbs: null,
      tick: -1,
      length: -1,
      worldRadius: state.worldRadius,
    };
    cache.set(state, entry);
  }
  if (
    entry.orbs !== state.orbs ||
    entry.tick !== state.tick ||
    entry.length !== state.orbs.length
  ) {
    const grid = entry.grid;
    clearGrid(grid);
    const orbs = state.orbs;
    for (let i = 0; i < orbs.length; i++) gridInsert(grid, orbs[i]!.x, orbs[i]!.y, i);
    entry.orbs = orbs;
    entry.tick = state.tick;
    entry.length = orbs.length;
  }
  return entry.grid;
}
