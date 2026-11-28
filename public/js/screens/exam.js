import { get, put, post } from '../api.js';
import { h, icon, countdown, ruler } from '../ui.js';
import { state, go, onLive } from '../app.js';

export default async function examScreen(main, { args }) {
  const id = args[0];
  const wrap = h('div');
  main.append(wrap);
  wrap.append(h('p', { class: 'plotting' }, 'Unsealing the paper…'));
  let a;
  try { a = await get(`/api/attempts/${id}`); } catch (e) { wrap.replaceChildren(h('p', { class: 'error-line' }, e.message), h('button', { class: 'btn', onclick: () => go('mocks') }, 'Back')); return; }
  const skew = a.now - Date.now();
  const answers = { ...a.answers };
  let dirty = false, timer = null, saver = null, offLive = null;

  if (a.status === 'active') sitting();
  else review();

  function sitting() {
    const clock = h('span', { class: 'stamp-type' });
    const saved = h('span', { class: 'label', style: { color: 'var(--paper-3)' } }, 'saved');
    const bar = h('div', { class: 'exam-clock' },
      h('button', { class: 'linkbtn', style: { color: 'var(--paper)' }, onclick: () => go('mocks') }, 'Leave'),
      h('div', { style: { textAlign: 'center' } }, clock, h('div', null, saved)),
      h('button', { class: 'btn small', onclick: () => submit(false) }, 'Hand in'));
    const sheet = h('div', { class: 'exam-sheet' },
      h('h1', { class: 'page-title' }, a.paper.title),
      h('p', { class: 'page-sub' }, `${a.paper.total} marks · ${a.paper.minutes} minutes. ${a.paper.instructions || ''}`));
    for (const sec of a.paper.sections) {
      sheet.append(h('p', { class: 'section-title' }, sec.title));
      for (const c of sec.cases) {
        const box = h('section', { class: 'case' }, h('h3', null, c.title), c.text ? h('div', { class: 'text' }, c.text) : null);
        for (const q of c.questions) {
          const ta = h('textarea', { class: 'input', 'aria-label': `Answer ${q.id}`, placeholder: q.type === 'calc' ? 'Show your working, then the answer' : '' }, answers[q.id] || '');
          ta.value = answers[q.id] || '';
          ta.addEventListener('input', () => { answers[q.id] = ta.value; dirty = true; saved.textContent = 'unsaved'; });
          box.append(h('div', { class: `q-block${q.type === 'essay' ? ' essay' : ''}` },
            h('div', { class: 'qhead' }, h('span', null, `${q.id}. `, h('span', { style: { fontWeight: 500, whiteSpace: 'pre-line' } }, q.prompt)), h('span', { class: 'data' }, `[${q.marks}]`)), ta));
        }
        sheet.append(box);
      }
    }
    sheet.append(h('button', { class: 'btn primary wide', onclick: () => submit(false) }, 'Hand in paper'));
    wrap.replaceChildren(bar, sheet);
    const tick = () => {
      const left = a.deadline - (Date.now() + skew);
      clock.textContent = left > 0 ? fmtClock(left) : '00:00';
      bar.classList.toggle('low', left < 5 * 60000);
      if (left <= 0) { clearInterval(timer); submit(true); }
    };
    tick();
    timer = setInterval(tick, 1000);
    saver = setInterval(async () => {
      if (!dirty) return;
      dirty = false;
      try { await put(`/api/attempts/${id}`, { answers }); saved.textContent = 'saved'; } catch { dirty = true; saved.textContent = 'offline: will retry'; }
    }, 8000);
  }

  async function submit(auto) {
    if (!auto && !confirm('Hand in the paper now?')) return;
    clearInterval(timer); clearInterval(saver);
    wrap.replaceChildren(h('p', { class: 'plotting' }, auto ? 'Time. Collecting papers…' : 'Handing in…'));
    try { await post(`/api/attempts/${id}/submit`, { answers }); } catch (e) { wrap.replaceChildren(h('p', { class: 'error-line' }, e.message)); return; }
    a = await get(`/api/attempts/${id}`);
    review();
  }

  function review() {
    if (a.status === 'marking') {
      wrap.replaceChildren(h('div', { class: 'exam-sheet' }, h('h1', { class: 'page-title' }, a.paper.title),
        h('p', { class: 'plotting' }, 'The examiner is marking your paper. This takes a minute or two; you can leave and come back.'),
        h('button', { class: 'btn', onclick: () => go('mocks') }, 'Back to mocks')));
      offLive = onLive(async (e) => { if (e.type === 'attempt' && String(e.id) === String(id)) { a = await get(`/api/attempts/${id}`); review(); } });
      const poll = setInterval(async () => { const n = await get(`/api/attempts/${id}`).catch(() => null); if (n && n.status !== 'marking') { clearInterval(poll); a = n; review(); } }, 15000);
      const prevOff = offLive; offLive = () => { prevOff(); clearInterval(poll); };
      return;
    }
    if (a.status === 'self') return selfMark();
    const r = a.result;
    const qs = new Map((r.questions || []).map((q) => [q.id, q]));
    const sheet = h('div', { class: 'exam-sheet' },
      h('button', { class: 'linkbtn', onclick: () => go('mocks') }, '← Mocks'),
      h('h1', { class: 'page-title' }, a.paper.title),
      h('p', { class: 'stamp-type', style: { fontSize: 'var(--t-3xl)', margin: '8px 0' } }, `${r.score}/${r.total}`),
      h('p', { class: 'page-sub' }, `${r.pct}%${r.selfMarked ? ' · self-marked' : ' · AI-marked'}`),
      r.overall ? h('div', { class: 'notice' }, r.overall) : null,
      h('p', { class: 'section-title' }, 'By topic (weakest first)'),
      h('div', { class: 'topics-chart' }, ...r.topics.map((t) => h('div', { class: 'row' },
        h('span', null, t.name), ruler((t.score / t.marks) * 100, null), h('span', { class: 'data' }, `${t.score}/${t.marks}`)))));
    for (const sec of a.paper.sections) {
      sheet.append(h('p', { class: 'section-title' }, sec.title));
      for (const c of sec.cases) {
        const box = h('section', { class: 'case' }, h('h3', null, c.title), c.text ? h('details', null, h('summary', { class: 'label' }, 'Case text'), h('div', { class: 'text' }, c.text)) : null);
        for (const q of c.questions) {
          const res = qs.get(q.id) || {};
          box.append(h('div', { class: 'q-block' },
            h('div', { class: 'qhead' }, h('span', null, `${q.id}. `, h('span', { style: { fontWeight: 500, whiteSpace: 'pre-line' } }, q.prompt)), h('span', { class: 'data' }, `${res.score ?? 0}/${q.marks}`)),
            h('div', { class: 'q-result' },
              h('p', { class: 'label' }, 'Your answer'), h('p', { style: { whiteSpace: 'pre-line', margin: '4px 0 10px' } }, a.answers[q.id] || '(blank)'),
              res.feedback ? h('p', null, h('strong', null, 'Examiner: '), res.feedback) : null,
              res.markscheme?.length ? h('details', null, h('summary', { class: 'label' }, 'Markscheme and model answer'),
                h('ul', { class: 'points' }, ...res.markscheme.map((m) => h('li', null, m))),
                res.model ? h('p', { style: { whiteSpace: 'pre-line' } }, h('strong', null, 'Model: '), res.model) : null) : null)));
        }
        sheet.append(box);
      }
    }
    wrap.replaceChildren(sheet);
  }

  function selfMark() {
    const ms = a.markscheme || {};
    const scores = {};
    const sheet = h('div', { class: 'exam-sheet' },
      h('h1', { class: 'page-title' }, a.paper.title),
      h('div', { class: 'notice' }, a.result?.error || 'Mark your own paper against the markscheme. Be strict: give a mark only when the point is clearly there.'));
    for (const sec of a.paper.sections) for (const c of sec.cases) for (const q of c.questions) {
      const m = ms[q.id] || {};
      const input = h('input', { class: 'input data', type: 'number', min: 0, max: q.marks, step: 0.5, style: { width: '90px' }, value: '0' });
      input.addEventListener('input', () => { scores[q.id] = Math.max(0, Math.min(q.marks, Number(input.value) || 0)); });
      sheet.append(h('div', { class: 'q-block' },
        h('div', { class: 'qhead' }, h('span', null, `${q.id}. ${q.prompt}`), h('span', { class: 'data' }, `[${q.marks}]`)),
        h('div', { class: 'q-result' },
          h('p', { class: 'label' }, 'Your answer'), h('p', { style: { whiteSpace: 'pre-line' } }, a.answers[q.id] || '(blank)'),
          h('p', { class: 'label' }, 'Markscheme'), h('ul', { class: 'points' }, ...(m.markscheme || []).map((x) => h('li', null, x))),
          m.model ? h('p', null, h('strong', null, 'Model: '), m.model) : null,
          h('label', { style: { display: 'flex', gap: '10px', alignItems: 'center' } }, h('span', { class: 'label' }, 'Marks'), input, h('span', { class: 'data' }, `/ ${q.marks}`)))));
    }
    sheet.append(h('button', { class: 'btn primary wide', onclick: async () => {
      try { await post(`/api/attempts/${id}/selfmark`, { scores }); a = await get(`/api/attempts/${id}`); review(); } catch (e) { alert(e.message); }
    } }, 'Save my marks'));
    wrap.replaceChildren(sheet);
  }

  return () => { clearInterval(timer); clearInterval(saver); offLive?.(); if (dirty) put(`/api/attempts/${id}`, { answers }).catch(() => {}); };
}

function fmtClock(ms) {
  const s = Math.ceil(ms / 1000);
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return `${hh ? hh + ':' : ''}${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}
