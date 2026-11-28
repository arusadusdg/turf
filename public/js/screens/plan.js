import { get } from '../api.js';
import { h, countdown, fmtDay, fmtTime, ink, swatch, pct } from '../ui.js';
import { state, go } from '../app.js';

const SUBJECT_TONE = ['#1F2A30', '#56636A', '#8E8A7C', '#3A4850', '#6E7B82', '#A39E8E'];

export default async function planScreen(main) {
  const page = h('div', { class: 'page' });
  main.append(page);
  page.append(h('p', { class: 'plotting' }, 'Drawing up orders…'));
  let plan;
  try { plan = await get('/api/plan'); } catch (e) { page.replaceChildren(h('p', { class: 'error-line' }, e.message)); return; }
  const t = Date.now();
  const upcoming = plan.exams.filter((e) => e.examAt && e.examAt > t).sort((a, b) => a.examAt - b.examAt);
  const nextId = upcoming[0]?.id;
  const tone = new Map(plan.exams.map((e, i) => [e.id, SUBJECT_TONE[i % SUBJECT_TONE.length]]));

  page.replaceChildren(
    h('h1', { class: 'page-title' }, 'Campaign plan'),
    h('p', { class: 'page-sub' }, 'Countdown to each exam, and what to work on today. Weighted toward your weakest and decaying tiles and the nearest exam.'),
    h('div', { class: 'exams' }, ...plan.exams.slice().sort((a, b) => (a.examAt || 0) - (b.examAt || 0)).map((e) => h('div', { class: `exam${e.past ? ' past' : ''}${e.id === nextId ? ' next' : ''}` },
      h('span', { class: 'label' }, e.short),
      h('span', { class: 'stamp-type', 'data-countdown': e.past ? null : e.examAt }, e.past ? 'DONE' : e.examAt ? countdown(e.examAt - t) : '—'),
      h('span', { class: 'label' }, e.examAt ? `${fmtDay(e.examAt)} ${fmtTime(e.examAt)}` : 'no date')))),

    h('p', { class: 'section-title' }, "Today's orders"),
    plan.orders.length
      ? h('ol', { class: 'orders' }, ...plan.orders.map((o) => h('li', null,
        h('div', null,
          h('div', { class: 'subj' }, o.subjectShort),
          h('div', { class: 'name' }, o.tileName),
          h('div', { class: 'why' }, o.reasons.join(' · ') || 'top it up'),
          h('div', { class: 'ruler-row', style: { marginTop: '6px', maxWidth: '280px' } },
            h('div', { class: 'ruler', style: { height: '8px' } }, h('div', { class: 'fill', style: { width: `${o.mastery}%` } })),
            h('span', { class: 'data', style: { fontSize: '12px' } }, pct(o.mastery)))),
        h('button', { class: 'btn small primary', onclick: () => go(`round?subject=${o.subjectId}&tile=${o.tileId}`) }, 'Go'))))
      : h('p', { class: 'muted' }, 'No orders: every tile is held and nothing is due. Try a mock.'),
    h('div', { style: { display: 'flex', gap: '12px', flexWrap: 'wrap', marginTop: '16px' } },
      ...plan.load.filter((l) => l.due > 0).map((l) => h('button', { class: 'btn small', onclick: () => go(`round?subject=${l.id}&mode=due`) }, `Review ${l.due} due · ${l.short}`))),

    h('p', { class: 'section-title' }, 'Next days'),
    h('div', { class: 'days' }, ...plan.days.map((d) => h('div', { class: 'day' },
      h('div', null, h('div', { class: 'data', style: { fontSize: '13px', fontWeight: 700 } }, fmtDay(Date.parse(d.day + 'T12:00:00Z'))),
        d.exams.length ? h('div', { class: 'exam-flag' }, `EXAM ${d.exams.join(', ')}`) : null),
      h('div', { class: 'bars' }, ...d.focus.map((f) => h('span', { style: { width: `${f.share}%`, background: tone.get(f.id) }, title: `${f.short} ${f.share}%` }, f.share >= 14 ? `${f.short} ${f.share}%` : '')))))),
    h('p', { class: 'hint' }, 'Bars show how to split your study time each day. The nearest exam takes most of it.'),

    h('p', { class: 'section-title' }, 'Ground to cover'),
    h('table', { class: 'load' },
      h('thead', null, h('tr', null, h('th', null, 'Subject'), h('th', null, 'Held'), h('th', null, 'Avg mastery'), h('th', null, 'Unseen'), h('th', null, 'Due'))),
      h('tbody', null, ...plan.load.map((l) => h('tr', null,
        h('td', null, l.short), h('td', { class: 'data' }, `${l.held}/${l.tiles}`), h('td', { class: 'data' }, `${l.avgMastery}%`),
        h('td', { class: 'data' }, String(l.unseen)), h('td', { class: 'data' }, String(l.due)))))),
  );
}
