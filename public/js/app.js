import { get } from './api.js';
import { h, clear, icon, countdown, ink, onInkText } from './ui.js';

// ---------- global state ----------
export const state = {
  me: null,          // /api/me payload
  subjectId: null,   // current subject on the map
  listeners: new Set(),
};
const LS_SUBJECT = 'turf.subject';

export function currentSubject() {
  return state.me?.subjects.find((s) => s.id === state.subjectId) || null;
}
export function setSubject(id) {
  state.subjectId = id;
  try { localStorage.setItem(LS_SUBJECT, id); } catch { /* private mode */ }
}
export async function refreshMe() {
  state.me = await get('/api/me');
  const mine = state.me.mySubjects;
  let saved = null;
  try { saved = localStorage.getItem(LS_SUBJECT); } catch { /* ignore */ }
  if (!mine.includes(state.subjectId)) {
    const upcoming = mine.find((id) => (state.me.subjects.find((s) => s.id === id)?.examAt || Infinity) > Date.now());
    state.subjectId = mine.includes(saved) ? saved : upcoming || mine[0] || null;
  }
  return state.me;
}

// ---------- live events ----------
let es = null;
function connectStream() {
  if (es) return;
  es = new EventSource('/api/stream');
  es.onmessage = (m) => {
    let evt; try { evt = JSON.parse(m.data); } catch { return; }
    for (const fn of state.listeners) { try { fn(evt); } catch (e) { console.error(e); } }
  };
  es.onerror = () => { /* the browser reconnects on its own */ };
}
export function onLive(fn) { state.listeners.add(fn); return () => state.listeners.delete(fn); }

// ---------- routing ----------
const routes = {
  map: () => import('./screens/map.js'),
  plan: () => import('./screens/plan.js'),
  mocks: () => import('./screens/mocks.js'),
  squad: () => import('./screens/squad.js'),
  notes: () => import('./screens/notes.js'),
  round: () => import('./screens/round.js'),
  exam: () => import('./screens/exam.js'),
  me: () => import('./screens/me.js'),
  admin: () => import('./screens/admin.js'),
  setup: () => import('./screens/me.js'),
};
const NAV = [
  ['map', 'MAP', 'map'], ['plan', 'PLAN', 'plan'], ['mocks', 'MOCKS', 'mock'], ['squad', 'SQUAD', 'squad'], ['notes', 'NOTES', 'notes'],
];
const FULLSCREEN = new Set(['round', 'exam']);

let cleanup = null;
export function go(path) { location.hash = '#/' + path; }
function parseHash() {
  const parts = (location.hash.replace(/^#\/?/, '') || 'map').split('/');
  const [name, ...rest] = parts;
  const [last, query] = (rest.length ? rest[rest.length - 1] : '').split('?');
  if (rest.length) rest[rest.length - 1] = last;
  const q = new URLSearchParams(query || (name.includes('?') ? name.split('?')[1] : ''));
  return { name: name.split('?')[0], args: rest.filter(Boolean), q };
}

const root = document.getElementById('app');

function topbar(name) {
  const me = state.me;
  const subj = currentSubject();
  const bar = h('header', { class: 'topbar' });
  const subjBtn = h('button', { class: 'subject-btn', 'aria-label': 'Switch subject', onclick: () => subjectPopover() },
    h('span', { class: 'engraved' }, subj ? subj.short : 'Turf'), icon('chevron', 16));
  bar.append(subjBtn, h('span', { class: 'spacer' }));
  if (subj?.examAt) {
    bar.append(h('div', { class: 'countdown', title: `${subj.name} exam` },
      h('span', { class: 'stamp-type', 'data-countdown': subj.examAt }, countdown(subj.examAt - Date.now())),
      h('span', { class: 'label' }, 'to exam')));
  }
  bar.append(h('div', { class: 'hud-stats' },
    h('div', { class: 'hud-stat', title: 'Day streak' }, h('span', { class: 'data' }, String(me.user.streak)), h('span', { class: 'label' }, 'streak'))));
  bar.append(h('button', { class: 'me-chip', style: { background: ink(me.user.colour), color: onInkText(me.user.colour) }, 'aria-label': 'Your profile', onclick: () => go('me') },
    me.user.username[0].toUpperCase()));
  return bar;
}

function subjectPopover() {
  const me = state.me;
  const close = () => { pop.remove(); scrim.remove(); };
  const scrim = h('div', { class: 'scrim', onclick: close });
  const pop = h('div', { class: 'popover', role: 'dialog', 'aria-label': 'Subjects' },
    h('p', { class: 'label', style: { margin: '8px 0' } }, 'Your theatres'),
    ...me.mySubjects.map((id) => {
      const s = me.subjects.find((x) => x.id === id);
      return h('button', { class: 'subj', onclick: () => { setSubject(id); close(); render(); } },
        h('span', { class: 'engraved' }, s.name),
        h('span', { class: 'data muted', style: { fontSize: '13px' } }, s.examAt ? (s.examAt < Date.now() ? 'done' : countdown(s.examAt - Date.now())) : ''));
    }),
    h('button', { class: 'linkbtn', onclick: () => { close(); go('me'); } }, 'Change your subjects'));
  document.body.append(scrim, pop);
}

function bottomnav(name) {
  return h('nav', { class: 'bottomnav', 'aria-label': 'Main' },
    ...NAV.map(([route, label, ic]) => h('a', { href: `#/${route}`, 'aria-current': route === name ? 'page' : null }, icon(ic), label)));
}

export async function render() {
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  document.querySelectorAll('.popover, .scrim').forEach((e) => e.remove());
  const { name, args, q } = parseHash();
  if (!state.me) {
    try { await refreshMe(); } catch (e) {
      if (e.status === 401) { const m = await import('./screens/auth.js'); clear(root); cleanup = m.default(root) || null; return; }
      clear(root).append(h('p', { class: 'plotting' }, e.message));
      return;
    }
    connectStream();
  }
  if (!state.me.mySubjects.length && name !== 'me') { go('me'); return; }
  const loader = routes[name] || routes.map;
  const mod = await loader();
  clear(root);
  if (FULLSCREEN.has(name)) {
    const main = h('main', { class: 'fullscreen' });
    root.append(main);
    cleanup = (await mod.default(main, { args, q })) || null;
  } else {
    const main = h('main', { class: 'main', id: 'main' });
    root.append(topbar(name), main, bottomnav(name));
    cleanup = (await mod.default(main, { args, q })) || null;
  }
}

export function signedOut() {
  state.me = null;
  if (es) { es.close(); es = null; }
  location.hash = '';
  render();
}

// Countdown tick
setInterval(() => {
  document.querySelectorAll('[data-countdown]').forEach((el) => { el.textContent = countdown(Number(el.dataset.countdown) - Date.now()); });
}, 30000);

window.addEventListener('hashchange', render);
render();
