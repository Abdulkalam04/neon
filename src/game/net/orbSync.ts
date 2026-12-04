import type { Orb } from "@/game/core/types";

/**
 * Orb streaming for rooms.
 *
 * Snapshots used to carry every orb within 2500 units of the player (~1000
 * orbs, tens of KB, 20 times per second), and an orb near the edge of that
 * circle popped in and out as the player moved. Now the server tells each
 * client only which orbs appeared/moved (`orbAdd`) and which went away
 * (`orbRemove`). The client keeps the set, so an orb is never dropped unless
 * the server says so, and the stream is a few hundred bytes per snapshot.
 */

/** Server side: what one client currently knows about. */
export interface OrbView {
  known: Map<number, { x: number; y: number }>;
}

export interface OrbDelta {
  add: Orb[];
  remove: number[];
}

/** Orbs are only forgotten once they are this much farther than the add radius. */
export const ORB_REMOVE_HYSTERESIS = 1.2;
/** An orb that moved more than this (magnet pull) is re-sent with its new position. */
export const ORB_MOVE_EPSILON = 1.5;

export function createOrbView(): OrbView {
  return { known: new Map() };
}

const round1 = (v: number) => Math.round(v * 10) / 10;

function wireOrb(o: Orb): Orb {
  const out: Orb = {
    id: o.id,
    x: round1(o.x),
    y: round1(o.y),
    r: round1(o.r),
    value: o.value,
    hue: o.hue,
  };
  if (o.kind === "death") out.kind = "death";
  if (o.born !== undefined) out.born = o.born;
  return out;
}

export function diffOrbs(
  view: OrbView,
  orbs: readonly Orb[],
  byId: ReadonlyMap<number, Orb>,
  cx: number,
  cy: number,
  radius: number,
): OrbDelta {
  const add: Orb[] = [];
  const remove: number[] = [];
  const addSq = radius * radius;
  const keepSq = addSq * ORB_REMOVE_HYSTERESIS * ORB_REMOVE_HYSTERESIS;
  for (const [id, last] of view.known) {
    const o = byId.get(id);
    if (!o || (o.x - cx) ** 2 + (o.y - cy) ** 2 > keepSq) {
      remove.push(id);
      view.known.delete(id);
    } else if (Math.abs(o.x - last.x) + Math.abs(o.y - last.y) > ORB_MOVE_EPSILON) {
      last.x = o.x;
      last.y = o.y;
      add.push(wireOrb(o));
    }
  }
  for (let i = 0; i < orbs.length; i++) {
    const o = orbs[i]!;
    if (view.known.has(o.id)) continue;
    if ((o.x - cx) ** 2 + (o.y - cy) ** 2 > addSq) continue;
    view.known.set(o.id, { x: o.x, y: o.y });
    add.push(wireOrb(o));
  }
  return { add, remove };
}

/** Client side: the orbs the client knows about, keyed by id. */
export interface OrbStore {
  byId: Map<number, Orb>;
}

export function createOrbStore(): OrbStore {
  return { byId: new Map() };
}

/**
 * Applies a delta and returns a fresh array of every known orb (a new array per
 * snapshot so render-side caches notice the change).
 */
export function applyOrbDelta(
  store: OrbStore,
  add: readonly Orb[] | undefined,
  remove: readonly number[] | undefined,
  reset = false,
): Orb[] {
  if (reset) store.byId.clear();
  if (remove) for (const id of remove) store.byId.delete(id);
  if (add) {
    for (const o of add) {
      const existing = store.byId.get(o.id);
      if (existing) {
        existing.x = o.x;
        existing.y = o.y;
        existing.r = o.r;
        existing.value = o.value;
        existing.hue = o.hue;
        existing.kind = o.kind;
        existing.born = o.born;
      } else store.byId.set(o.id, { ...o });
    }
  }
  return Array.from(store.byId.values());
}
