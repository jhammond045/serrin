import type { Storey, StoreyMove } from '../types';
import { button, clamp, h, text } from './dom';

export interface StoreySwitch {
  el: HTMLElement;
  /** Moves the slider to where the home is, which can be between two storeys. */
  set(move: StoreyMove): void;
  /** Steps aside while every storey is on show. */
  rest(on: boolean): void;
}

export interface StoreySwitchOptions {
  pick(id: string): void;
  /** The slider is held between two storeys. */
  hold(from: string, to: string, part: number): void;
}

/** One button per storey, with a slider behind them that can also be dragged. */
export function storeySwitch(storeys: readonly Storey[], { pick, hold }: StoreySwitchOptions): StoreySwitch {
  const thumb = h('span', { class: 'storey-thumb', 'aria-hidden': 'true' });
  const buttons = storeys.map(({ id, name }) =>
    button({ 'aria-pressed': 'false', title: name, 'data-storey': id }, () => pick(id), h('span', { class: 'word' }, name)),
  );
  const el = h('div', { class: 'segmented storeys', role: 'group', 'aria-label': 'Storey', hidden: storeys.length < 2 }, thumb, ...buttons);
  const live = h('span', { class: 'storey-live', role: 'status' });
  el.append(live);

  const indexOf = (id: string): number => Math.max(0, storeys.findIndex((storey) => storey.id === id));
  let places: { x: number; width: number }[] = [];
  let at = 0;
  let shown = storeys[0]?.id;

  function paint(): void {
    const low = Math.floor(at);
    const from = places[low];
    const to = places[Math.min(places.length - 1, low + 1)];
    if (!from || !to) return;
    const part = at - low;
    thumb.style.width = `${from.width + (to.width - from.width) * part}px`;
    thumb.style.transform = `translateX(${from.x + (to.x - from.x) * part}px)`;
    const near = Math.round(at);
    buttons.forEach((item, index) => item.toggleAttribute('data-near', index === near));
  }
  // Names change width when the font arrives. Measuring here keeps layout out of the animation.
  const watch = new ResizeObserver(() => {
    places = buttons.map((item) => ({ x: item.offsetLeft, width: item.offsetWidth }));
    paint();
  });
  for (const item of buttons) watch.observe(item);

  function set({ id, from, to, part }: StoreyMove): void {
    at = indexOf(from) + (indexOf(to) - indexOf(from)) * part;
    paint();
    for (const item of buttons) item.setAttribute('aria-pressed', String(item.dataset.storey === id));
    if (id === shown) return;
    shown = id;
    const index = indexOf(id);
    text(live, storeys[index]?.name ?? '');
    buttons[index]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  let start: { x: number; at: number } | null = null;
  let dragged = false;
  /** The place in the list under the middle of the slider, moved `dx` pixels from where it was. */
  function placeOf(from: number, dx: number): number {
    const low = Math.min(places.length - 2, Math.floor(from));
    const middle = (index: number): number => places[index]!.x + places[index]!.width / 2;
    const x = middle(low) + (middle(low + 1) - middle(low)) * (from - low) + dx;
    let index = 0;
    while (index < places.length - 2 && x > middle(index + 1)) index += 1;
    return clamp(index + (x - middle(index)) / (middle(index + 1) - middle(index)), 0, places.length - 1);
  }
  el.addEventListener('pointerdown', (event) => {
    dragged = false;
    // A list too long to fit scrolls instead.
    if (event.button === 0 && event.isPrimary && places.length > 1 && el.scrollWidth <= el.clientWidth + 1) start = { x: event.clientX, at };
  });
  el.addEventListener('pointermove', (event) => {
    if (!start) return;
    const dx = event.clientX - start.x;
    if (!dragged && Math.abs(dx) < 5) return;
    if (!dragged) el.setPointerCapture(event.pointerId);
    dragged = true;
    const place = placeOf(start.at, dx);
    const low = Math.min(storeys.length - 2, Math.floor(place));
    hold(storeys[low]!.id, storeys[low + 1]!.id, place - low);
    at = place;
    paint();
  });
  const release = (): void => {
    if (start && dragged) pick(storeys[Math.round(at)]!.id);
    start = null;
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) el.addEventListener(type, release);
  // The click after a drag is not a choice.
  el.addEventListener('click', (event) => {
    if (!dragged || event.detail === 0) return;
    dragged = false;
    event.stopPropagation();
  }, true);

  if (shown) set({ id: shown, from: shown, to: shown, part: 0 });
  return {
    el,
    set,
    rest(on) {
      el.inert = on;
      el.toggleAttribute('data-rest', on);
    },
  };
}
