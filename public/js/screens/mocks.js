import { get, post } from '../api.js';
import { h, swatch, fmtDay, fmtTime } from '../ui.js';
import { state, currentSubject, go, onLive } from '../app.js';

export default async function mocksScreen(main) {
  const subj = currentSubject();
  const page = h('div', { class: 'page' });
  main.append(page);
  if (!subj) return;

  async function draw() {
    let d;
    try { d = await get(`/api/subjects/${subj.id}/mocks`); } catch (e) { page.replaceChildren(h('p', { class: 'error-line' }, e.message)); return; }
    const myBest = new Map();
    for (const a of d.attempts) if (a.score != null) myBest.set(a.mockId, Math.max(myBest.get(a.mockId) ?? 0, a.score));
    const genBtn = h('button', { class: 'btn', disabled: !d.ai, onclick: async () => {
      genBtn.disabled = true;
      try { await post(`/api/subjects/${subj.id}/mocks/generate`); status.textContent = 'Drawing up a new paper from the bank and your notes. It appears here in a few minutes.'; }
      catch (e) { status.textContent = e.message; genBtn.disabled = false; }
    } }, 'Generate a new paper');
    const status = h('p', { class: 'hint' }, d.ai ? `${state.me.ai.quota.mockgen.left} new papers left today.` : 'New AI papers need the AI key on the server.');
    page.replaceChildren(
      h('h1', { class: 'page-title' }, `${subj.short} mocks`),
      h('p', { class: 'page-sub' }, `Timed, IB-style. ${d.ai ? 'Marked by AI against the markscheme and your class material, with a breakdown by topic.' : 'Without the AI key you mark it yourself against the markscheme.'}`),
      h('div', { class: 'paper-list' }, ...(d.papers.length ? d.papers.map((p) => {
        const active = d.attempts.find((a) => a.mockId === p.id && a.status === 'active' && a.deadline > Date.now());
        const others = d.scores.filter((s) => s.mockId === p.id);
        return h('div', { class: 'paper-item' },
          h('div', null,
            h('div', { class: 't' }, p.title),
            h('div', { class: 'm' }, `${p.minutes} min · ${p.total} marks · ${p.questions} questions${p.origin === 'ai' ? ` · AI paper${p.creator ? ` by ${p.creator}` : ''}` : ''}`),
            myBest.has(p.id) ? h('div', { class: 'm' }, `Your best: ${myBest.get(p.id)}/${p.total}`) : null,
            others.length ? h('div', { class: 'm', style: { display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '4px' } }, ...others.map((o) => h('span', { style: { display: 'inline-flex', gap: '5px', alignItems: 'center' } }, swatch(o.colour), `${o.username} ${o.score}/${o.total}`))) : null),
          h('button', { class: `btn small${active ? ' primary' : ''}`, onclick: async () => {
            if (!active && !confirm(`Start the clock? You get ${p.minutes} minutes. Answers save as you type.`)) return;
            try { const r = await post(`/api/mocks/${p.id}/start`); go(`exam/${r.attemptId}`); } catch (e) { alert(e.message); }
          } }, active ? 'Resume' : 'Start'));
      }) : [h('p', { class: 'muted' }, 'No papers for this subject yet.')])),
      h('div', { style: { marginTop: '16px' } }, genBtn, status),
      d.attempts.length ? h('div', null, h('p', { class: 'section-title' }, 'Your attempts'),
        h('div', { class: 'paper-list' }, ...d.attempts.map((a) => {
          const p = d.papers.find((x) => x.id === a.mockId);
          const label = { active: a.deadline > Date.now() ? 'in progress' : 'time up', marking: 'marking…', marked: `${a.score}/${a.total}`, self: 'mark it yourself', selfmarked: `${a.score}/${a.total} (self)` }[a.status] || a.status;
          return h('div', { class: 'paper-item' },
            h('div', null, h('div', { class: 't' }, p?.title || a.mockId), h('div', { class: 'm' }, `${fmtDay(a.startedAt)} ${fmtTime(a.startedAt)} · ${label}`)),
            h('button', { class: 'btn small', onclick: () => go(`exam/${a.id}`) }, a.status === 'active' ? 'Open' : 'Review'));
        }))) : null);
  }
  page.append(h('p', { class: 'plotting' }, 'Fetching papers…'));
  await draw();
  const off = onLive((e) => { if ((e.type === 'mocks' && e.subjectId === subj.id) || (e.type === 'attempt' && e.userId === state.me.user.id)) draw(); });
  return () => off();
}
