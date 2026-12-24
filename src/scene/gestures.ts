import { REST, Swipe } from './swipe';

/** What the pointer code needs from the stage. Positions are relative to the host. */
export interface Controls {
  roomAt(x: number, y: number): string | null;
  press(id: string, hold: boolean): void;
  held(id: string | null): void;
  hover(id: string | null): void;
  orbit(dx: number, dy: number): void;
  slide(dx: number, dy: number): void;
  zoom(factor: number, x: number, y: number): void;
  turn(radians: number): void;
  dragging(on: boolean): void;
  /** A tap that hit no room. */
  miss(x: number, y: number): void;
  /** Set when there are storeys to move between. The wheel and a two-finger swipe then do that. */
  readonly travel?: { /** Holds the home part of the way. 0 lets go. */ lean(by: number): void; step(way: -1 | 1): void };
}
interface Touch { x: number; y: number }
const HOLD = 480;

/** What two fingers are doing. It is decided once they have moved, and then stays. */
interface Pair { mode: 'open' | 'swipe' | 'pinch'; x: number; y: number; gap: number; by: number; speed: number; time: number }
const PAIR = 14;

/** Tap, hold, drag, pinch and wheel. A press that moves is a drag and never a tap. */
export function attachGestures(root: HTMLElement, c: Controls): () => void {
  const active = new Map<number, Touch>(), stop = new AbortController(), opt = { signal: stop.signal };
  let start: Touch = { x: 0, y: 0 }, room: string | null = null, timer = 0, check = 0, downAt = 0, moved = false, done = false, hoverFrame = 0, last: Touch = { x: 0, y: 0 };
  let pair: Pair | null = null, rest = 0; const swipe = new Swipe();
  const at = (e: MouseEvent): Touch => { const r = root.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const cancelHold = (): void => { clearTimeout(timer); cancelAnimationFrame(check); timer = 0; c.held(null); };
  const pageScrolls = (): boolean => { const d = document.scrollingElement; return !!d && d.scrollHeight > d.clientHeight + 2 && getComputedStyle(d).overflowY !== 'hidden'; };
  const touchMode = (): void => { root.style.touchAction = pageScrolls() ? 'pan-y' : 'none'; };
  const find = (e: Event, p: Touch): string | null => { const pin = e.target instanceof Element ? e.target.closest<HTMLElement>('.room-pin') : null; return pin?.dataset.room ?? c.roomAt(p.x, p.y); };
  touchMode();

  root.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button > 2) return;
    const p = at(e); active.set(e.pointerId, p); touchMode();
    if (active.size > 1) { moved = true; cancelHold(); const [a, b] = [...active.values()]; pair = active.size === 2 ? { mode: c.travel ? 'open' : 'pinch', x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2, gap: Math.hypot(a!.x - b!.x, a!.y - b!.y), by: 0, speed: 0, time: e.timeStamp } : pair; return; }
    start = p; moved = false; done = false; room = null;
    if (e.button !== 0) return;
    room = find(e, p); if (!room) return;
    const id = room; c.held(id); downAt = e.timeStamp;
    // Wait one more frame before opening. After a slow frame, queued moves arrive first and turn this into a drag.
    timer = window.setTimeout(() => { check = requestAnimationFrame(() => { timer = 0; if (moved || done) return; done = true; c.held(null); c.press(id, true); }); }, HOLD);
  }, opt);

  root.addEventListener('pointermove', (e) => {
    const p = at(e), was = active.get(e.pointerId);
    if (!was) {
      if (e.pointerType !== 'mouse' || e.buttons) return;
      last = p; const target = e; if (!hoverFrame) hoverFrame = requestAnimationFrame(() => { hoverFrame = 0; if (!active.size) c.hover(find(target, last)); });
      return;
    }
    if (active.size === 1) {
      if (!moved) {
        if (Math.hypot(p.x - start.x, p.y - start.y) < (e.pointerType === 'mouse' ? 5 : 10)) return;
        moved = true; cancelHold(); c.dragging(true); c.hover(null); root.setPointerCapture(e.pointerId);
      }
      if (!done) { if (e.shiftKey || e.buttons & 6) c.slide(p.x - was.x, p.y - was.y); else c.orbit(p.x - was.x, p.y - was.y); }
    } else if (active.size === 2 && pair && pair.mode !== 'pinch') {
      const other = [...active].find(([id]) => id !== e.pointerId)![1], dx = (p.x + other.x) / 2 - pair.x, dy = (p.y + other.y) / 2 - pair.y, spread = Math.abs(Math.hypot(p.x - other.x, p.y - other.y) - pair.gap);
      if (pair.mode === 'open' && Math.max(Math.abs(dx), Math.abs(dy), spread) > PAIR) pair.mode = Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > spread * 0.8 ? 'swipe' : 'pinch';
      if (pair.mode === 'swipe') { const by = dy / (root.clientHeight * 0.4), gone = e.timeStamp - pair.time; if (gone > 0) { pair.speed += ((by - pair.by) / gone - pair.speed) * 0.4; pair.time = e.timeStamp; } pair.by = by; c.travel?.lean(by); }
    } else if (active.size === 2) {
      const other = [...active].find(([id]) => id !== e.pointerId)![1], a = Math.hypot(was.x - other.x, was.y - other.y), b = Math.hypot(p.x - other.x, p.y - other.y);
      if (a > 8 && b > 8) c.zoom(b / a, (p.x + other.x) / 2, (p.y + other.y) / 2);
      let turn = Math.atan2(p.y - other.y, p.x - other.x) - Math.atan2(was.y - other.y, was.x - other.x); turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      if (Math.abs(turn) < 0.5) c.turn(turn); c.slide((p.x - was.x) / 2, (p.y - was.y) / 2);
    }
    active.set(e.pointerId, p);
  }, opt);

  /** Lets go of a two-finger swipe. It settles on the nearest storey, or on the next one after a flick. */
  const release = (now: number): void => {
    if (pair?.mode === 'swipe') { const to = pair.by + (now - pair.time < 70 ? pair.speed * 160 : 0); if (Math.abs(to) >= 0.5) c.travel?.step(to > 0 ? 1 : -1); else c.travel?.lean(0); } pair = null;
  };
  const finish = (e: PointerEvent, ok: boolean): void => {
    if (!active.delete(e.pointerId)) return;
    release(e.timeStamp);
    const waiting = timer !== 0; cancelHold();
    if (active.size) { moved = true; return; }
    c.dragging(false);
    if (ok && waiting && !moved && !done && room) { done = true; c.press(room, e.timeStamp - downAt >= HOLD); }
    else if (ok && !moved && !done && !room && e.button === 0) { const p = at(e); c.miss(p.x, p.y); }
  };
  root.addEventListener('pointerup', (e) => finish(e, true), opt);
  root.addEventListener('pointercancel', (e) => finish(e, false), opt);
  // Taking capture from the touched canvas or pin also bubbles its loss up to us.
  root.addEventListener('lostpointercapture', (e) => { if (e.target === root) finish(e, false); }, opt);
  window.addEventListener('pointerup', (e) => finish(e, false), opt);
  window.addEventListener('blur', () => { active.clear(); release(Infinity); moved = true; cancelHold(); c.dragging(false); }, opt);
  root.addEventListener('pointerleave', () => c.hover(null), opt);
  root.addEventListener('contextmenu', (e) => e.preventDefault(), opt);
  root.addEventListener('wheel', (e) => {
    // On a page that scrolls, the wheel belongs to the page unless ctrl or cmd is held, or it is a pinch.
    if (!e.ctrlKey && !e.metaKey && pageScrolls()) return;
    e.preventDefault(); const p = at(e), step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    if (c.travel && !e.ctrlKey && !e.metaKey) {
      // Scrolling down moves down the house, as it does on a page.
      const way = swipe.feed(-step, e.timeStamp), travel = c.travel; clearTimeout(rest);
      if (way) travel.step(way); else if (swipe.part) { travel.lean(swipe.part); rest = window.setTimeout(() => { const on = swipe.settle(e.timeStamp + REST); if (on) travel.step(on); else travel.lean(0); }, REST); }
      return;
    }
    c.zoom(Math.exp(-Math.max(-120, Math.min(120, step)) * (e.ctrlKey ? 0.009 : 0.0016)), p.x, p.y);
  }, { ...opt, passive: false });
  return () => { stop.abort(); clearTimeout(timer); clearTimeout(rest); cancelAnimationFrame(check); cancelAnimationFrame(hoverFrame); };
}
