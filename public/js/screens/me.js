import { put, post } from '../api.js';
import { h, swatch, COLOUR_NAMES, countdown } from '../ui.js';
import { state, refreshMe, signedOut, go, render } from '../app.js';

export default async function meScreen(main) {
  const me = state.me;
  const page = h('div', { class: 'page' });
  main.append(page);
  const chosen = new Set(me.mySubjects);
  const subjErr = h('p', { class: 'error-line' });
  const subjChips = h('div', { class: 'chips' }, ...me.subjects.map((s) => {
    const b = h('button', { type: 'button', class: 'chip', 'aria-pressed': String(chosen.has(s.id)), onclick: () => {
      if (chosen.has(s.id)) chosen.delete(s.id); else chosen.add(s.id);
      b.setAttribute('aria-pressed', String(chosen.has(s.id)));
    } }, s.name, s.examAt ? h('span', { class: 'data faint', style: { fontSize: '11px' } }, s.examAt < Date.now() ? 'done' : countdown(s.examAt - Date.now())) : null);
    return b;
  }));
  const taken = new Set(me.taken);
  const colourChips = h('div', { class: 'chips' });
  const colourErr = h('p', { class: 'error-line' });
  const drawColours = () => colourChips.replaceChildren(...me.colours.map((c) => h('button', {
    type: 'button', class: 'chip', 'aria-pressed': String(c === me.user.colour), disabled: taken.has(c), onclick: async () => {
      try { await put('/api/me/colour', { colour: c }); await refreshMe(); render(); } catch (e) { colourErr.textContent = e.message; }
    },
  }, swatch(c), COLOUR_NAMES[c])));
  drawColours();
  const cur = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  const nxt = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', minlength: 8 });
  const pwMsg = h('p', { class: 'error-line' });

  page.append(
    h('h1', { class: 'page-title' }, me.user.username),
    h('p', { class: 'page-sub' }, `${me.user.streak}-day streak · best ${me.user.bestStreak} · ${me.today.answers} answers today`),
    !me.mySubjects.length ? h('div', { class: 'notice' }, h('strong', null, 'Pick your subjects. '), 'You only see the maps for subjects you take, and you compete with friends on the same ones.') : null,
    h('p', { class: 'section-title' }, 'Your subjects'), subjChips, subjErr,
    h('button', { class: 'btn primary', onclick: async () => {
      subjErr.textContent = '';
      try { await put('/api/me/subjects', { subjects: [...chosen] }); await refreshMe(); go('map'); } catch (e) { subjErr.textContent = e.message; }
    } }, 'Save subjects'),
    h('p', { class: 'section-title' }, 'Your ink'), colourChips, colourErr,
    h('p', { class: 'section-title' }, 'Password'),
    h('form', { onsubmit: async (e) => {
      e.preventDefault(); pwMsg.textContent = '';
      try { await put('/api/me/password', { current: cur.value, next: nxt.value }); pwMsg.textContent = 'Password changed.'; pwMsg.className = 'ok-line'; cur.value = ''; nxt.value = ''; }
      catch (x) { pwMsg.textContent = x.message; pwMsg.className = 'error-line'; }
    } },
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'Current'), cur),
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'New (8+ characters)'), nxt),
      pwMsg, h('button', { class: 'btn', type: 'submit' }, 'Change password')),
    h('p', { class: 'section-title' }, 'How Turf works'),
    h('ul', { class: 'points', style: { fontSize: 'var(--t-sm)' } },
      h('li', null, `Each tile is a topic. Answer its cards to raise your mastery; reach ${me.rules.threshold}% and you claim it in your colour.`),
      h('li', null, 'Mastery decays as you forget (spaced repetition). Due cards show as a pin on the tile.'),
      h('li', null, 'If a friend’s mastery beats yours, they can raid and steal the tile. Hatched tiles are fading: their owner is below the line.'),
      h('li', null, `Score: ${me.rules.pointsPerTile} per tile held + ${me.rules.pointsPerStreakDay} per streak day. A streak day needs ${me.rules.streakAnswers} answers.`),
      h('li', null, 'Rounds have 3 lives. A miss costs a life and the card comes back at the end.')),
    h('div', { style: { display: 'flex', gap: '12px', flexWrap: 'wrap', marginTop: '24px' } },
      me.user.isAdmin ? h('button', { class: 'btn', onclick: () => go('admin') }, 'Admin') : null,
      h('button', { class: 'btn ghost', onclick: async () => { await post('/api/auth/logout'); signedOut(); } }, 'Sign out')));
}
