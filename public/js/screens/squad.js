import { get } from '../api.js';
import { h, ink, swatch, ago } from '../ui.js';
import { state, currentSubject, onLive } from '../app.js';

export default async function squadScreen(main) {
  const page = h('div', { class: 'page' });
  main.append(page);
  const subj = currentSubject();
  let scope = subj ? 'subject' : 'overall';

  async function draw() {
    let lb, feed;
    try {
      [lb, feed] = await Promise.all([get(`/api/leaderboard${subj ? `?subject=${subj.id}` : ''}`), get('/api/feed?limit=60')]);
    } catch (e) { page.replaceChildren(h('p', { class: 'error-line' }, e.message)); return; }
    const rows = scope === 'subject' && lb.subject ? lb.subject : lb.overall;
    const rules = state.me.rules;
    page.replaceChildren(
      h('h1', { class: 'page-title' }, 'Squad'),
      h('p', { class: 'page-sub' }, `Score = ${rules.pointsPerTile} per tile you hold + ${rules.pointsPerStreakDay} per streak day.`),
      subj ? h('div', { class: 'seg', role: 'group', style: { maxWidth: '360px', marginBottom: '16px' } },
        h('button', { 'aria-pressed': String(scope === 'subject'), onclick: () => { scope = 'subject'; draw(); } }, subj.short),
        h('button', { 'aria-pressed': String(scope === 'overall'), onclick: () => { scope = 'overall'; draw(); } }, 'All subjects')) : null,
      h('table', { class: 'board' },
        h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Player'), h('th', { class: 'num' }, 'Tiles'), h('th', { class: 'num' }, 'Streak'), h('th', { class: 'num' }, 'Score'))),
        h('tbody', null, ...rows.map((r, i) => h('tr', { class: r.id === state.me.user.id ? 'me' : '' },
          h('td', { class: 'rank' }, String(i + 1).padStart(2, '0')),
          h('td', null, h('span', { class: 'who' }, swatch(r.colour), r.username),
            h('span', { class: 'faint', style: { fontSize: '12px' } }, r.weekAnswers ? `${r.weekAnswers} answers this week · ${r.weekAccuracy}%` : 'no answers this week')),
          h('td', { class: 'num' }, String(r.tiles)), h('td', { class: 'num' }, `${r.streak}d`), h('td', { class: 'num', style: { fontWeight: 700 } }, String(r.score)))))),
      h('p', { class: 'section-title' }, 'Dispatches'),
      feed.length ? h('ul', { class: 'feed' }, ...feed.map((f) => h('li', { class: `k-${f.kind}` },
        h('span', { class: 'pip', style: { background: f.user ? ink(f.user.colour) : 'transparent' } }),
        h('span', { class: 'txt' }, f.text),
        h('span', { class: 'when' }, ago(f.at))))) : h('p', { class: 'muted' }, 'Nothing has happened yet.'));
  }
  page.append(h('p', { class: 'plotting' }, 'Reading dispatches…'));
  await draw();
  let t = null;
  const off = onLive((e) => { if (e.type === 'activity') { clearTimeout(t); t = setTimeout(draw, 300); } });
  return () => off();
}
