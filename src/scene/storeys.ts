import { Box3, Group, type Object3D, PropertyBinding, Vector3 } from 'three';
import type { Room, Storey, StoreyMove } from '../types';
import { ease } from './view';

/** How solid the storeys above and below are, and how quickly the stack moves by itself and in the hand. */
const GHOST = 0.5, GLIDE = 5.2, HELD = 18;

export function findNode(root: Object3D, name: string): Object3D | null {
  const clean = PropertyBinding.sanitizeNodeName(name); let found: Object3D | null = null;
  root.traverse((o) => { if (!found && (o.name === name || o.name === clean || o.userData.name === name)) found = o; }); return found;
}

const smooth = (x: number): number => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

/**
 * Where to put floor plans of the same size so that they fill a view of this shape best: the lowest
 * first, then to the right, then upwards. They share one frame, so walls above each other line up.
 */
export function arrange(count: number, width: number, depth: number, aspect: number): { x: number; z: number }[] {
  const gap = 0.09 * Math.max(width, depth); let across = 1, best = 0;
  for (let c = count; c > 0; c--) { const rows = Math.ceil(count / c), size = Math.min(aspect / (c * (width + gap) - gap), 1 / (rows * (depth + gap) - gap)); if (size > best * 1.0001) { best = size; across = c; } }
  return Array.from({ length: count }, (_, i) => ({ x: (i % across) * (width + gap), z: i < across ? 0 : -Math.floor(i / across) * (depth + gap) }));
}

export interface Level {
  readonly id: string; readonly box: Box3;
  /** Carries the storey's object, so it can rise and sink. */
  readonly lift: Group;
  /** The layer its objects are on, as a mask. Layer 0 holds what is outside every storey. */
  readonly mask: number;
  /** Height above its own place, how solid it looks and how far out of focus it is, the last two from 0 to 1. */
  rise: number; strength: number; blur: number;
  /** Its place among the floor plans, and how far it has moved from its own place on the way there. */
  spot: { x: number; z: number }; readonly moved: Vector3;
}

/**
 * The storeys of an owner's model as a stack that moves past the camera. The storey on show stands
 * in its own place. Its neighbours float far above and below, see-through. Each storey is an object
 * in the model with everything inside it. Whatever is outside every storey never moves.
 */
export class Storeys {
  /** From the lowest to the highest. Storeys at the same height keep the order they are listed in. */
  readonly levels: Level[] = [];
  /** How far a neighbour floats above and below, in world units. */
  reach = { up: 12, down: 12 };
  private readonly homes = new Map<string, Level>(); private goal = 0; private at = 0; private speed = 0; private pull = 0; private held = false; private clock = 0;
  /** Set while the storeys lie next to each other as floor plans. */
  private flat = false; private spread = 0;

  constructor(private readonly root: Object3D, storeys: readonly Storey[], rooms: readonly Room[]) {
    const found = storeys.flatMap((s) => { const object = findNode(root, s.mesh); return object ? [{ id: s.id, object, box: new Box3().setFromObject(object) }] : []; });
    found.sort((a, b) => a.box.isEmpty() || b.box.isEmpty() ? 0 : Math.abs(a.box.min.y - b.box.min.y) < 0.05 ? 0 : a.box.min.y - b.box.min.y);
    for (const [i, { id, object, box }] of found.entries()) {
      const lift = new Group(); root.add(lift); lift.attach(object); object.traverse((o) => o.layers.set(i + 1));
      const level: Level = { id, box, lift, mask: 1 << i + 1, rise: 0, strength: 1, blur: 0, spot: { x: 0, z: 0 }, moved: new Vector3() }; this.levels.push(level);
      for (const r of rooms) if (findNode(object, r.mesh)) this.homes.set(r.id, level);
    }
  }

  /** The storey on show, or undefined when the model has none. */
  get shown(): Level | undefined { return this.levels[this.goal]; }
  home(room: string): Level | undefined { return this.homes.get(room); }
  hasRoom(room: string): boolean { const home = this.homes.get(room); return this.flat || !home || home === this.shown; }

  show(id: string, now: boolean): void { const i = this.levels.findIndex((l) => l.id === id); if (i < 0) return; this.goal = i; this.pull = 0; this.held = false; if (now) { this.at = i; this.speed = 0; } }
  /** Shrinks each storey to its rooms, for a floor plan that shows nothing else. */
  trim(rooms: readonly { id: string; x0: number; z0: number; x1: number; z1: number }[]): void {
    for (const l of this.levels) { const own = rooms.filter((r) => this.homes.get(r.id) === l); if (own.length) { l.box.min.x = Math.min(...own.map((r) => r.x0)); l.box.min.z = Math.min(...own.map((r) => r.z0)); l.box.max.x = Math.max(...own.map((r) => r.x1)); l.box.max.z = Math.max(...own.map((r) => r.z1)); } }
  }
  /** Lays the storeys next to each other to suit a view of this shape, or stacks them again. */
  lay(flat: boolean, aspect: number, now: boolean): void {
    this.flat = flat; this.lean(0); if (now) this.spread = flat ? 1 : 0; if (!flat) return;
    const all = new Box3(); for (const l of this.levels) all.union(l.box); const size = all.getSize(new Vector3()), spots = arrange(this.levels.length, size.x, size.z, aspect); this.levels.forEach((l, i) => { l.spot = spots[i]!; });
  }
  /** The space taken by what the camera should show. */
  get frame(): Box3 {
    const all = new Box3(); if (!this.flat) return this.shown ? all.copy(this.shown.box) : all;
    for (const l of this.levels) all.union(l.box.clone().translate(new Vector3(l.spot.x, this.drop(l), l.spot.z))); return all;
  }
  /** Brings a storey down to the lowest one. */
  private drop(level: Level): number { return level.box.isEmpty() ? 0 : this.levels[0]!.box.min.y - level.box.min.y; }
  /** The storey one up or down. */
  next(way: number): string | undefined { return this.levels[this.goal + way]?.id; }
  /** True while the storeys are laid out as floor plans. */
  get laid(): boolean { return this.flat; }
  /** Where the stack is right now. */
  get move(): StoreyMove | undefined {
    const { levels, shown } = this, at = Math.max(0, Math.min(levels.length - 1, this.at)), low = Math.floor(at); return shown && { id: shown.id, from: levels[low]!.id, to: levels[Math.min(levels.length - 1, low + 1)]!.id, part: at - low };
  }
  /** The same as a number, where 0 is the lowest storey. */
  get place(): number { return this.at; }
  /** Drags the stack part of the way to the next storey. There is little give at either end. 0 lets go. */
  lean(by: number): void { this.held = by !== 0; this.pull = Math.max(-1, Math.min(1, by)) * (this.next(Math.sign(by)) ? 1 : 0.2); }
  /** Holds the stack anywhere between two storeys. */
  hold(from: string, to: string, part: number): void { const a = this.levels.findIndex((l) => l.id === from), b = this.levels.findIndex((l) => l.id === to); if (a < 0 || b < 0) return; this.held = true; this.pull = a + (b - a) * part - this.goal; }
  /** A small knock, for when there is no further storey that way. */
  bump(way: number): void { this.lean(0); this.speed += way * 1.1; }

  /** Follows the goal like a damped spring. `level` is 1 seen from the side and 0 from straight above. Returns true while moving. */
  tick(dt: number, level: number): boolean {
    const to = this.goal + this.pull, w = this.held ? HELD : GLIDE, x = this.at - to, k = (this.speed + w * x) * dt, e = Math.exp(-w * dt); this.clock += dt;
    this.at = to + (x + k) * e; this.speed = (this.speed - w * k) * e;
    if (Math.abs(this.at - to) < 0.0005 && Math.abs(this.speed) < 0.004) { this.at = to; this.speed = 0; }
    const open = this.flat ? 1 : 0; this.spread = ease(this.spread, open, dt, 5.5); const s = smooth(this.spread);
    for (const [i, l] of this.levels.entries()) {
      const d = i - this.at, far = Math.min(1, Math.abs(d)), ghost = GHOST * level;
      l.rise = (d + Math.sin(this.clock * 0.7 + i * 2) * 0.014 * smooth(far)) * (d > 0 ? this.reach.up : this.reach.down);
      l.strength = Math.abs(d) < 1 ? 1 + (ghost - 1) * smooth(far) : ghost * smooth(2 - Math.abs(d)); l.blur = smooth(far);
      l.rise *= 1 - s; l.strength += (1 - l.strength) * s; l.blur *= 1 - s;
      l.moved.set(l.spot.x * s, l.rise + this.drop(l) * s, l.spot.z * s); l.lift.position.copy(l.moved).divide(this.root.scale);
    }
    return this.at !== to || this.speed !== 0 || this.spread !== open;
  }
}
