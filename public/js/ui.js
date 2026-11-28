// Small DOM helpers, icons and formatting. No framework.

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  setAttrs(el, attrs);
  append(el, kids);
  return el;
}
const SVGNS = 'http://www.w3.org/2000/svg';
export function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  setAttrs(el, attrs, true);
  append(el, kids);
  return el;
}
function setAttrs(el, attrs, isSvg) {
  if (!attrs) return;
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.setAttribute('class', v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && !isSvg && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
}
function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
export const clear = (el) => { while (el.firstChild) el.firstChild.remove(); return el; };
/** replaceChildren that skips null/false (the DOM version prints them as text). */
export function fill(el, ...kids) { clear(el); append(el, kids); return el; }

export const INK = {
  prussian: '#1D4F91', vermilion: '#D2452B', moss: '#3D7A2A', ochre: '#C8901A', plum: '#7A3A6D', cyan: '#13879C',
};
export const HATCH = { prussian: 45, vermilion: 135, moss: 0, ochre: 90, plum: 45, cyan: 135 };
export const HATCH_GAP = { prussian: 5, vermilion: 5, moss: 5, ochre: 5, plum: 8, cyan: 8 };
export const COLOUR_NAMES = { prussian: 'Prussian', vermilion: 'Vermilion', moss: 'Moss', ochre: 'Ochre', plum: 'Plum', cyan: 'Cyan' };
export const ink = (c) => INK[c] || '#1F2A30';
export const onInkText = (c) => (c === 'ochre' ? 'var(--ink)' : 'var(--paper)');

export function swatch(colour, extra = {}) {
  return h('span', { class: 'sw', style: { background: ink(colour) }, 'aria-hidden': 'true', ...extra });
}

// Line icons drawn for Turf. 24x24, 1.6 stroke.
const P = {
  map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14',
  plan: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5',
  mock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  squad: 'M4 20l3-8 5 3 5-9 3 14M3 20h18',
  notes: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5',
  chevron: 'M6 9l6 6 6-6',
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  target: 'M12 2v5M12 17v5M2 12h5M17 12h5M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  back: 'M15 6l-6 6 6 6',
  upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
};
export function icon(name, size = 22) {
  return s('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'square', 'stroke-linejoin': 'miter', 'aria-hidden': 'true' },
    s('path', { d: P[name] || '' }));
}

// ---------- time ----------
const DAY = 86400000, HOUR = 3600000, MIN = 60000;
export function countdown(ms) {
  if (ms <= 0) return 'NOW';
  const d = Math.floor(ms / DAY), hr = Math.floor((ms % DAY) / HOUR), m = Math.floor((ms % HOUR) / MIN);
  if (d >= 1) return `T-${d}D ${hr}H`;
  if (hr >= 1) return `T-${hr}H ${m}M`;
  return `T-${m}M`;
}
export function ago(at) {
  const d = Date.now() - at;
  if (d < MIN) return 'now';
  if (d < HOUR) return `${Math.floor(d / MIN)}m`;
  if (d < DAY) return `${Math.floor(d / HOUR)}h`;
  return `${Math.floor(d / DAY)}d`;
}
const dayFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Berlin' });
const timeFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
export const fmtDay = (ms) => dayFmt.format(new Date(ms));
export const fmtTime = (ms) => timeFmt.format(new Date(ms));
export const pct = (x) => `${Math.round(x)}%`;

export function ruler(value, threshold, before = null, gainColour = null) {
  const v = Math.min(100, Math.max(0, value));
  const b = before == null ? null : Math.min(100, Math.max(0, before));
  const gained = b != null && b < v;
  return h('div', { class: 'ruler', role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(v), 'aria-label': `Mastery ${Math.round(v)} percent` },
    h('div', { class: 'fill', style: { width: `${gained ? b : v}%` } }),
    gained ? h('div', { class: 'fill gain', style: { left: `${b}%`, width: `${v - b}%`, background: gainColour || 'var(--ink-2)' } }) : null,
    b != null && b > v ? h('div', { class: 'fill lost', style: { left: `${v}%`, width: `${b - v}%` } }) : null,
    threshold != null ? h('div', { class: 'tick', style: { left: `calc(${threshold}% - 1px)` }, title: `Claim at ${threshold}%` }) : null);
}

export function bracket(cls, ...kids) {
  return h('div', { class: `bracket ${cls || ''}` }, h('span', { class: 'tr' }), h('span', { class: 'bl' }), ...kids);
}

export function stampEl(text, colour) {
  return h('div', { class: 'stamp', style: { color: colour || 'var(--ink)' } }, text);
}
