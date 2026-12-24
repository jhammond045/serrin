import {
  ACESFilmicToneMapping, Box3, Color, DirectionalLight, Group, HemisphereLight, type Light, LoadingManager, Material, Mesh, NoToneMapping, type Object3D, PCFSoftShadowMap, type PerspectiveCamera, PMREMGenerator, PointLight,
  type Ray, Raycaster, Scene, SRGBColorSpace, Texture, Vector3, type WebGLRenderer, type WebGLRenderTarget,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { State } from '../types';
import { Haze } from './haze';
import type { PlanRoom } from './plan';
import { findNode, type Level, type Storeys } from './storeys';
import { ease, type View } from './view';

/** Refuses any file that points outside itself, before anything is loaded. */
function checkContained(data: ArrayBuffer): void {
  const view = new DataView(data); let text: string;
  if (data.byteLength > 20 && view.getUint32(0, true) === 0x46546c67) { if (view.getUint32(16, true) !== 0x4e4f534a) throw new Error('Unexpected GLB layout'); text = new TextDecoder().decode(new Uint8Array(data, 20, view.getUint32(12, true))); } else text = new TextDecoder().decode(data);
  const json = JSON.parse(text) as { buffers?: { uri?: string }[]; images?: { uri?: string }[] };
  for (const part of [...(json.buffers ?? []), ...(json.images ?? [])]) if (part.uri !== undefined && !part.uri.startsWith('data:')) throw new Error('The model links to another file');
}

export async function readModel(data: ArrayBuffer): Promise<Group> {
  checkContained(data);
  const manager = new LoadingManager(); manager.setURLModifier((url) => { if (/^(blob:|data:)/.test(url)) return url; throw new Error('Outside resources are not allowed'); });
  const gltf = await new GLTFLoader(manager).parseAsync(data, ''), root = new Group(), extra: Object3D[] = []; root.add(gltf.scene);
  root.traverse((o) => { if ('isLight' in o || 'isCamera' in o) extra.push(o); }); extra.forEach((o) => o.removeFromParent());
  root.updateMatrixWorld(true); const box = new Box3().setFromObject(root); if (box.isEmpty()) throw new Error('The model is empty');
  // Any unit, any origin: bring it to a familiar size, centred on the floor.
  const size = box.getSize(new Vector3()), k = 14 / Math.max(size.x, size.z, 1e-6), mid = box.getCenter(new Vector3()); root.scale.setScalar(k); root.position.set(-mid.x * k, -box.min.y * k, -mid.z * k); root.updateMatrixWorld(true); return root;
}

export function planRooms(root: Object3D, state: State): PlanRoom[] {
  return state.rooms.flatMap((r) => { const o = findNode(root, r.mesh); if (!o) return []; const b = new Box3().setFromObject(o); return b.isEmpty() ? [] : [{ id: r.id, x0: b.min.x, z0: b.min.z, x1: b.max.x, z1: b.max.z }]; });
}

/** How far out of focus the storeys above and below are, as a part of the height. */
const BLUR = 0.0065;

interface Lit { id: string; box: Box3; lamp: PointLight; home?: Level; power: number; goal: number; glow: number; over: number }

/** An owner's own model, lit by one lamp per named room. */
export class ModelView implements View {
  outline: Vector3[] = []; readonly centre = new Vector3(); readonly ready = true; readonly settled = true;
  private readonly scene = new Scene(); private readonly rooms: Lit[] = []; private readonly owner = new Map<Object3D, string>();
  private readonly sun = new DirectionalLight(0xffdfb8, 3); private readonly sky = new HemisphereLight(0xdfe8ff, 0xc79a6a, 1); private readonly environment: WebGLRenderTarget;
  private day = 1; private dayGoal = 1; private hovered: string | null = null; private readonly caster = new Raycaster(); private readonly half: number;
  private readonly haze: Haze;
  private readonly dayColour = new Color(0xffdfb8); private readonly nightColour = new Color(0x7d92e0);

  constructor(private readonly renderer: WebGLRenderer, private readonly root: Group, private readonly storeys: Storeys, state: State) {
    this.scene.add(root); this.measure();
    root.traverse((o) => { if (o instanceof Mesh) { o.castShadow = o.receiveShadow = true; } });
    for (const r of state.rooms) {
      const o = findNode(root, r.mesh); if (!o) continue; o.traverse((c) => this.owner.set(c, r.id));
      const box = new Box3().setFromObject(o); if (box.isEmpty()) continue; const s = box.getSize(new Vector3()), lamp = new PointLight(0xffb066, 0, Math.hypot(s.x, s.z) * 1.15, 1.6); box.getCenter(lamp.position); lamp.position.y = box.min.y + Math.max(1.5, Math.min(2.2, s.y * 0.8)); (this.storeys.home(r.id)?.lift ?? this.scene).attach(lamp); this.rooms.push({ id: r.id, box, lamp, home: this.storeys.home(r.id), power: 0, goal: 0, glow: 0, over: 0 });
    }
    this.half = 11; this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.03; this.sun.shadow.radius = 5;
    const c = this.sun.shadow.camera; c.left = c.bottom = -this.half; c.right = c.top = this.half; c.near = 1; c.far = 45; this.scene.add(this.sun, this.sun.target, this.sky);
    this.haze = new Haze(renderer);
    // Storeys are drawn one layer at a time, and every light belongs to all of them.
    this.scene.traverse((o) => { if ('isLight' in o) o.layers.enableAll(); });
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true; renderer.toneMapping = ACESFilmicToneMapping; renderer.outputColorSpace = SRGBColorSpace;
    const maker = new PMREMGenerator(renderer), room = new RoomEnvironment(); this.environment = maker.fromScene(room, 0.04); this.scene.environment = this.environment.texture; room.dispose(); maker.dispose();
  }

  private measure(): void {
    const all = this.storeys.frame; if (all.isEmpty()) all.setFromObject(this.root); all.getCenter(this.centre);
    this.outline = []; for (const x of [all.min.x, all.max.x]) for (const y of [all.min.y, all.max.y]) for (const z of [all.min.z, all.max.z]) this.outline.push(new Vector3(x, y, z));
    this.sun.position.set(-9, 14, 8).add(this.centre); this.sun.target.position.copy(this.centre);
  }
  /** Shows another storey. `now` skips the ride there. */
  show(id: string, now: boolean): void { this.storeys.show(id, now); this.hovered = null; this.measure(); }
  /** Lays the storeys out as floor plans for a view of this shape, or stacks them again. */
  lay(flat: boolean, aspect: number, now: boolean): void { this.storeys.lay(flat, aspect, now); this.hovered = null; this.measure(); }
  /** True while there are storeys floating above or below. */
  get floating(): boolean { return this.storeys.levels.length > 1; }

  apply(state: State, now: boolean): void {
    this.dayGoal = state.night ? 0 : 1;
    for (const r of this.rooms) { const s = state.rooms.find((q) => q.id === r.id), b = s ? (s.brightness / 100) : 0; r.goal = s?.light ? 0.16 + 0.84 * b : 0; if (now) r.glow = r.goal; }
    if (now) this.day = this.dayGoal; this.light();
  }
  private light(): void {
    const d = this.day; this.sun.intensity = 0.35 + 2.75 * d; this.sun.color.lerpColors(this.nightColour, this.dayColour, d); this.sky.intensity = 0.12 + 0.75 * d; this.scene.environmentIntensity = 0.07 + 0.4 * d;
    for (const r of this.rooms) { const s = r.box.getSize(new Vector3()); r.power = r.lamp.intensity = (r.glow * (1 + r.over * 0.12) + r.over * 0.05) * (9 + s.x * s.z * 1.3) * (1 - d * 0.35); }
  }
  hover(room: string | null): void { this.hovered = room; }
  tick(dt: number, camera: PerspectiveCamera): boolean {
    const moving = this.storeys.tick(dt, Math.min(1, 1.6 * Math.hypot(camera.matrixWorld.elements[8]!, camera.matrixWorld.elements[10]!)));
    let busy = this.day !== this.dayGoal; this.day = ease(this.day, this.dayGoal, dt, 2.6);
    for (const r of this.rooms) { const over = r.id === this.hovered ? 1 : 0; if (r.glow !== r.goal || r.over !== over) busy = true; r.glow = ease(r.glow, r.goal, dt, 7); r.over = ease(r.over, over, dt, 12); }
    if (busy) this.light(); return busy || moving;
  }
  draw(camera: PerspectiveCamera): void {
    const { renderer, scene, storeys } = this, { levels, shown } = storeys; renderer.setRenderTarget(null); renderer.clear();
    if (!shown) { renderer.render(scene, camera); return; }
    // The camera looks down, so a higher storey is always in front of a lower one.
    for (const l of levels) {
      if (l.strength < 0.004 && l !== shown) continue;
      // The sun rides along, so every storey keeps its own shadows.
      l.box.getCenter(this.sun.target.position).add(l.moved); this.sun.position.set(-9, 14, 8).add(this.sun.target.position); renderer.shadowMap.needsUpdate = true;
      // Lamps only light their own storey.
      for (const r of this.rooms) r.lamp.intensity = (r.home ?? shown) === l ? r.power : 0;
      const fixed = l === shown ? 1 : 0; renderer.clearDepth();
      if (l.strength > 0.985) { camera.layers.mask = l.mask | fixed; renderer.render(scene, camera); continue; }
      if (fixed) { camera.layers.mask = 1; renderer.render(scene, camera); renderer.shadowMap.needsUpdate = true; }
      camera.layers.mask = l.mask; this.haze.draw(l.strength, l.blur * BLUR, () => renderer.render(scene, camera));
    }
    camera.layers.set(0);
  }
  /** The storey floating under a ray, unless the one on show is there too. */
  storeyAt(ray: Ray): string | null {
    this.caster.ray.copy(ray); const { levels, shown } = this.storeys, hit = levels.filter((l) => { this.caster.layers.mask = l.mask; return l.strength > 0.1 && this.caster.intersectObject(l.lift, true).length > 0; });
    return shown && hit.includes(shown) ? null : hit[0]?.id ?? null;
  }
  pick(ray: Ray): string | null {
    this.caster.ray.copy(ray); const { levels, shown, laid } = this.storeys; this.caster.layers.mask = levels.reduce((all, l) => l === shown || laid ? all | l.mask : all, 1); const hit = this.caster.intersectObject(this.root, true)[0]; if (!hit) return null;
    const named = this.owner.get(hit.object); if (named) return named;
    // Furniture without a name belongs to the smallest room it stands in.
    const home = levels.find((l) => l.mask === hit.object.layers.mask), p = hit.point.clone(); if (home) p.sub(home.moved);
    const inside = this.rooms.filter((r) => (!home || !r.home || r.home === home) && this.storeys.hasRoom(r.id) && p.x >= r.box.min.x && p.x <= r.box.max.x && p.z >= r.box.min.z && p.z <= r.box.max.z), area = (b: Box3): number => (b.max.x - b.min.x) * (b.max.z - b.min.z); return inside.sort((a, b) => area(a.box) - area(b.box))[0]?.id ?? null;
  }
  anchor(id: string): Vector3 | null { const r = this.rooms.find((q) => q.id === id); if (!r) return null; const p = r.box.getCenter(new Vector3()); p.y = Math.min(r.box.max.y, r.box.min.y + 1); return r.home ? p.add(r.home.moved) : p; }
  dispose(): void {
    this.root.traverse((o) => { if (o instanceof Mesh) { (o as Mesh).geometry.dispose(); for (const m of ([] as Material[]).concat(o.material as Material | Material[])) { for (const v of Object.values(m)) if (v instanceof Texture) v.dispose(); m.dispose(); } } });
    this.scene.traverse((o) => { if ('isLight' in o) (o as Light).dispose(); }); this.environment.dispose(); this.haze.dispose(); this.renderer.shadowMap.enabled = false; this.renderer.toneMapping = NoToneMapping;
  }
}
