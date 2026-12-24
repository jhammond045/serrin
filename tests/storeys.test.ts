import { describe, expect, test } from 'bun:test';
import { Vector3 } from 'three';
import { planRooms, readModel } from '../src/scene/model';
import { arrange, findNode, Storeys } from '../src/scene/storeys';
import { Swipe } from '../src/scene/swipe';
import type { State } from '../src/types';
import { exampleModel, exampleStoreys } from '../tools/example';

const entry = (id: string) => ({ id, name: id, mesh: id });
const rooms = ['living', 'kitchen', 'bedroom', 'landing'].map((id) => ({ ...entry(id), light: false, brightness: 0 }));
const read = (data: Uint8Array) => readModel(data.slice().buffer);
const settle = (storeys: Storeys): number => {
  let frames = 0;
  while (storeys.tick(1 / 60, 1)) frames += 1;
  return frames;
};

describe('storeys', () => {
  test('stack by height, whatever the order they are listed in', async () => {
    const storeys = new Storeys(await read(exampleStoreys()), [entry('upper'), entry('ground')], rooms);
    expect(storeys.levels.map((level) => level.id)).toEqual(['ground', 'upper']);
    storeys.show('ground', true);
    expect([storeys.next(1), storeys.next(-1)]).toEqual(['upper', undefined]);
  });

  test('only the storey on show has rooms to tap', async () => {
    const storeys = new Storeys(await read(exampleStoreys()), [entry('ground'), entry('upper')], rooms);
    const shown = () => rooms.filter((room) => storeys.hasRoom(room.id)).map((room) => room.id);
    storeys.show('ground', true);
    expect(shown()).toEqual(['living', 'kitchen']);
    storeys.show('upper', false);
    expect(shown()).toEqual(['bedroom', 'landing']);
    storeys.show('missing', true);
    expect(shown()).toEqual(['bedroom', 'landing']);
  });

  test('neighbours float away and fade, then come home', async () => {
    const root = await read(exampleStoreys());
    const bed = findNode(root, 'bedroom')!;
    const place = bed.getWorldPosition(new Vector3());
    const storeys = new Storeys(root, [entry('ground'), entry('upper')], rooms);
    const [ground, upper] = storeys.levels;
    storeys.show('ground', true);
    storeys.tick(0, 1);
    expect([ground!.rise, ground!.strength]).toEqual([0, 1]);
    expect(upper!.rise).toBeCloseTo(storeys.reach.up, 0);
    expect(upper!.strength).toBeCloseTo(0.5);
    expect([ground!.blur, upper!.blur]).toEqual([0, 1]);
    expect(bed.getWorldPosition(new Vector3()).y - place.y).toBeCloseTo(upper!.rise);

    storeys.show('upper', false);
    storeys.tick(1 / 60, 1);
    expect(upper!.rise).toBeGreaterThan(storeys.reach.up * 0.9);
    const frames = settle(storeys);
    expect(frames).toBeGreaterThan(30);
    expect(frames).toBeLessThan(200);
    expect(upper!.strength).toBe(1);
    expect(ground!.rise).toBeLessThan(0);
    expect(bed.getWorldPosition(new Vector3()).distanceTo(place)).toBeLessThan(0.001);
  });

  test('follow a drag, and spring back from either end', async () => {
    const storeys = new Storeys(await read(exampleStoreys()), [entry('ground'), entry('upper')], rooms);
    const [ground] = storeys.levels;
    const lean = (by: number) => { storeys.lean(by); settle(storeys); return ground!.rise; };
    storeys.show('ground', true);
    expect(lean(0.5)).toBeLessThan(-storeys.reach.down * 0.4);
    expect(lean(-0.5)).toBeLessThan(storeys.reach.up * 0.2);
    expect(lean(0)).toBe(0);
    storeys.bump(-1);
    storeys.tick(1 / 60, 1);
    expect(ground!.rise).toBeGreaterThan(0);
    settle(storeys);
    expect(ground!.rise).toBe(0);
  });

  test('can be held anywhere, and says where it is', async () => {
    const storeys = new Storeys(await read(exampleStoreys()), [entry('upper'), entry('ground')], rooms);
    storeys.show('ground', true);
    expect(storeys.move).toEqual({ id: 'ground', from: 'ground', to: 'upper', part: 0 });
    // The switch can list them the other way round.
    storeys.hold('upper', 'ground', 0.25);
    settle(storeys);
    expect(storeys.move).toEqual({ id: 'ground', from: 'ground', to: 'upper', part: 0.75 });
    storeys.show('upper', false);
    settle(storeys);
    expect(storeys.move).toEqual({ id: 'upper', from: 'upper', to: 'upper', part: 0 });
  });

  test('shrink to their rooms for a floor plan without 3D', async () => {
    const storeys = new Storeys(await read(exampleStoreys()), [entry('ground'), entry('upper')], rooms);
    const before = storeys.levels[1]!.box.clone();
    storeys.trim([{ id: rooms[0]!.id, x0: -1, z0: -2, x1: 3, z1: 1 }]);
    const { min, max } = storeys.home(rooms[0]!.id)!.box;
    expect([min.x, min.z, max.x, max.z]).toEqual([-1, -2, 3, 1]);
    // A storey without rooms keeps its size.
    expect(storeys.levels[1]!.box.equals(before)).toBe(true);
  });

  test('lie next to each other as floor plans, level and lined up', async () => {
    const storeys = new Storeys(await read(exampleStoreys()), [entry('ground'), entry('upper')], rooms);
    storeys.show('upper', true);
    storeys.lay(true, 1, false);
    settle(storeys);
    const [ground, upper] = storeys.levels;
    expect(rooms.every((room) => storeys.hasRoom(room.id))).toBe(true);
    expect([ground!.strength, upper!.strength, ground!.blur, upper!.blur]).toEqual([1, 1, 0, 0]);
    // The upper one goes behind, clear of the lower one, and comes down to its level.
    expect(ground!.moved.toArray()).toEqual([0, 0, 0]);
    expect(upper!.moved.x).toBe(0);
    expect(upper!.box.max.z + upper!.moved.z).toBeLessThan(ground!.box.min.z);
    expect(upper!.box.min.y + upper!.moved.y).toBeCloseTo(ground!.box.min.y);
    expect(storeys.frame.containsBox(ground!.box)).toBe(true);
    storeys.lay(false, 1, false);
    settle(storeys);
    expect(upper!.moved.length()).toBe(0);
    expect(storeys.hasRoom('living')).toBe(false);
  });

  test('floor plans fill the view they are given', () => {
    const shape = (count: number, width: number, depth: number, aspect: number) => {
      const spots = arrange(count, width, depth, aspect);
      return [new Set(spots.map((spot) => spot.x)).size, new Set(spots.map((spot) => spot.z)).size];
    };
    expect(shape(2, 10, 10, 2)).toEqual([2, 1]);
    expect(shape(2, 10, 10, 0.5)).toEqual([1, 2]);
    expect(shape(2, 14, 7, 1.4)).toEqual([1, 2]);
    expect(shape(4, 10, 10, 1)).toEqual([2, 2]);
    expect(shape(1, 10, 10, 1)).toEqual([1, 1]);
  });

  test('seen from straight above, only one storey is visible', async () => {
    const storeys = new Storeys(await read(exampleStoreys()), [entry('ground'), entry('upper')], rooms);
    storeys.show('ground', true);
    storeys.tick(0, 0);
    expect(storeys.levels.map((level) => level.strength)).toEqual([1, 0]);
  });

  test('a model without storeys is left alone', async () => {
    const root = await read(exampleModel());
    const storeys = new Storeys(root, [], rooms);
    expect(storeys.shown).toBeUndefined();
    expect(storeys.tick(1 / 60, 1)).toBe(false);
    expect(rooms.every((room) => storeys.hasRoom(room.id))).toBe(true);
  });

  test('stacked rooms keep their own place on the floor plan', async () => {
    const plan = planRooms(await read(exampleStoreys()), { rooms } as State);
    expect(plan.map((room) => room.id)).toEqual(rooms.map((room) => room.id));
    const [living, , bedroom] = plan;
    expect(bedroom!.x0).toBeCloseTo(living!.x0);
    expect(bedroom!.x1).toBeGreaterThan(living!.x1);
  });
});

describe('swipe', () => {
  /** Feeds movements 16 ms apart and returns the steps they made. */
  const feed = (swipe: Swipe, start: number, moves: number[]) =>
    moves.map((move, index) => swipe.feed(move, start + index * 16)).filter(Boolean);
  const coast = Array.from({ length: 70 }, (_, index) => 90 * 0.94 ** index);

  test('one swipe is one step, however long it coasts', () => {
    const swipe = new Swipe();
    expect(feed(swipe, 0, [4, 12, 30, 60, 90, 110, ...coast])).toEqual([1]);
    expect(feed(swipe, 3000, [-4, -30, -60, -90, -110])).toEqual([-1]);
  });

  test('a fresh push while coasting is another step', () => {
    expect(feed(new Swipe(), 0, [30, 60, 90, 100, ...coast.slice(0, 40), 40, 70, 90, 110])).toEqual([1, 1]);
  });

  test('each separate wheel notch is a step', () => {
    const swipe = new Swipe();
    expect([0, 300, 600].map((time) => swipe.feed(100, time))).toEqual([1, 1, 1]);
    expect(swipe.feed(-100, 900)).toBe(-1);
  });

  test('a swipe that rests on the way goes to the nearest storey', () => {
    const swipe = new Swipe();
    expect(feed(swipe, 0, [26, 26, 26])).toEqual([]);
    expect(swipe.part).toBeCloseTo(0.3);
    expect(swipe.settle(300)).toBe(0);
    expect(swipe.part).toBe(0);
    expect(feed(swipe, 1000, [-40, -50, -60])).toEqual([]);
    expect(swipe.settle(1300)).toBe(-1);
  });
});
