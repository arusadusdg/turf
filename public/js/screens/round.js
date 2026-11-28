import { post } from '../api.js';
import { h, icon, ruler, pct, stampEl, bracket, ink, swatch } from '../ui.js';
import { state, go, refreshMe } from '../app.js';

const TYPE_LABEL = { flash: 'Recall', mcq: 'Multiple choice', short: 'Short answer', calc: 'Calculation' };
const KEYS = ['A', 'B', 'C', 'D', 'E', 'F'];

export default async function roundScreen(main, { q }) {
  const subjectId = q.get('subject') || state.subjectId;
  const tileId = q.get('tile');
  const mode = q.get('mode') || (tileId ? 'tile' : 'due');
  const wrap = h('div', { class: 'round' });
  main.append(wrap);
  wrap.append(h('p', { class: 'plotting' }, 'Issuing orders…'));

  let round;
  try { round = await post('/api/rounds', { subjectId, tileId: tileId ? Number(tileId) : undefined, mode }); }
  catch (e) {
    wrap.replaceChildren(h('div', { class: 'round-body' }, h('p', { class: 'error-line' }, e.message), h('button', { class: 'btn', onclick: () => go('map') }, 'Back to map')));
    return;
  }

  const queue = round.cards.slice();
  let pos = 0, lives = round.lives, combo = 0, busy = false;
  const marks = []; // per answered slot: 'done' | 'miss'
  const hud = h('div', { class: 'round-hud' });
  const body = h('div', { class: 'round-body' });
  wrap.replaceChildren(hud, body);

  function drawHud() {
    hud.replaceChildren(
      h('button', { class: 'quit', 'aria-label': 'Leave round', onclick: () => finish(true) }, icon('close', 18)),
      h('div', null,
        h('div', { class: 'progress-ruler', 'aria-label': `Question ${Math.min(pos + 1, queue.length)} of ${queue.length}` },
          ...queue.map((_, i) => h('i', { class: i < marks.length ? marks[i] : i === pos ? 'cur' : '' }))),
        h('div', { style: { display: 'flex', justifyContent: 'space-between', marginTop: '6px' } },
          h('span', { class: 'label' }, round.tile ? round.tile.name : 'Due review'),
          h('span', { class: 'combo' }, combo >= 2 ? `COMBO ×${combo}` : ''))),
      h('div', { class: 'lives', 'aria-label': `${lives} lives left` }, ...Array.from({ length: round.maxLives }, (_, i) => h('i', { class: i < lives ? '' : 'lost' }))));
  }

  function next() {
    drawHud();
    if (pos >= queue.length || lives <= 0) return finish(false);
    const card = queue[pos];
    const slip = bracket('slip');
    slip.append(h('div', { class: 'meta' }, h('span', { class: 'label' }, TYPE_LABEL[card.type] + (card.marks ? `  ·  ${card.marks} marks` : '')), h('span', { class: 'label data' }, `${pos + 1}/${queue.length}`)),
      h('p', { class: 'prompt' }, card.prompt));
    body.replaceChildren(slip);
    const area = h('div', { class: 'round-area' });
    body.append(area);
    if (card.type === 'flash') flash(card, slip, area);
    else if (card.type === 'mcq') mcq(card, slip, area);
    else if (card.type === 'calc') calc(card, slip, area);
    else shortAnswer(card, slip, area);
    window.scrollTo(0, 0);
  }

  async function send(card, payload) {
    busy = true;
    try { return await post(`/api/rounds/${round.id}/answer`, { cardId: card.id, ...payload }); }
    finally { busy = false; }
  }

  function afterAnswer(card, res, slip, area, extra) {
    lives = res.lives; combo = res.combo;
    marks.push(res.correct ? 'done' : 'miss');
    if (res.requeued) queue.push(res.requeued);
    pos += 1;
    drawHud();
    slip.append(stampEl(res.correct ? (res.score != null && res.score < res.marks ? 'PARTIAL' : 'CORRECT') : 'MISS', res.correct ? 'var(--ink)' : 'var(--signal)'));
    const stamp = slip.querySelector('.stamp');
    stamp.style.right = '10px'; stamp.style.top = '-14px';
    const fb = h('div', { class: `feedback${res.correct ? '' : ' miss'}` });
    if (card.type !== 'flash') {
      if (res.score != null) fb.append(h('div', { class: 'verdict' }, `${res.score}/${res.marks}`));
      if (res.feedback) fb.append(h('p', null, res.feedback));
      if (card.type !== 'short' && !res.correct) fb.append(h('p', null, h('strong', null, 'Answer: '), res.answer));
      if (card.type === 'short') {
        if (res.hit?.length || res.missed?.length) {
          fb.append(h('ul', { class: 'points' }, ...(res.hit || []).map((p) => h('li', { class: 'hit' }, p)), ...(res.missed || []).map((p) => h('li', { class: 'missed' }, p))));
        } else if (res.points?.length) {
          fb.append(h('p', { class: 'label', style: { marginTop: '10px' } }, 'Marking points'), h('ul', { class: 'points' }, ...res.points.map((p) => h('li', null, p))));
        }
        fb.append(h('p', null, h('strong', null, 'Model answer: '), res.answer));
      }
    }
    if (res.explain) fb.append(h('p', null, res.explain));
    if (res.source) fb.append(h('p', { class: 'src' }, 'Source: ', res.source));
    if (extra) fb.prepend(extra);
    if (res.event === 'claim') fb.prepend(h('p', { class: 'stamp-type', style: { fontSize: '28px', color: ink(state.me.user.colour) } }, 'TILE CLAIMED'));
    if (res.event === 'steal') fb.prepend(h('p', { class: 'stamp-type', style: { fontSize: '28px', color: ink(state.me.user.colour) } }, 'TILE STOLEN'));
    if (res.requeued) fb.append(h('p', { class: 'src' }, 'This one comes back at the end of the round.'));
    const nextBtn = h('button', { class: 'btn primary wide', onclick: () => next() }, res.over || pos >= queue.length || lives <= 0 ? 'Debrief' : 'Next');
    area.replaceChildren(fb, h('div', { class: 'next-bar' }, nextBtn, h('button', { class: 'linkbtn reportlink', onclick: () => report(card) }, 'Report a wrong card')));
    nextBtn.focus({ preventScroll: true });
  }

  function flash(card, slip, area) {
    const reveal = h('button', { class: 'btn primary wide', onclick: () => {
      slip.append(h('div', { class: 'back' }, card.back));
      const grades = [[1, 'Missed', 'again'], [2, 'Shaky', 'hard'], [3, 'Got it', 'good'], [4, 'Easy', 'easy']];
      area.replaceChildren(h('div', { class: 'next-bar' }, h('p', { class: 'label', style: { margin: '16px 0 0' } }, 'How did you do?'),
        h('div', { class: 'grades', style: { marginTop: '8px' } }, ...grades.map(([g, label]) => h('button', {
          class: `btn${g === 1 ? ' danger' : g === 3 ? ' primary' : ''}`, onclick: async () => {
            if (busy) return;
            const res = await send(card, { grade: g }).catch((e) => ({ error: e.message }));
            if (res.error) return area.append(h('p', { class: 'error-line' }, res.error));
            afterAnswer(card, res, slip, area);
          },
        }, label)))));
    } }, 'Show answer');
    area.append(h('div', { class: 'next-bar' }, reveal));
    reveal.focus({ preventScroll: true });
  }

  function mcq(card, slip, area) {
    const list = h('ul', { class: 'options' });
    const buttons = card.options.map((opt, i) => {
      const b = h('button', { onclick: async () => {
        if (busy) return;
        document.removeEventListener('keydown', keyHandler);
        buttons.forEach((x) => { x.disabled = true; });
        const res = await send(card, { given: opt }).catch((e) => ({ error: e.message }));
        if (res.error) { buttons.forEach((x) => { x.disabled = false; }); document.addEventListener('keydown', keyHandler); return area.append(h('p', { class: 'error-line' }, res.error)); }
        buttons.forEach((x, j) => {
          if (card.options[j] === res.answer) x.classList.add('right');
          else if (j === i) x.classList.add('wrong');
        });
        afterAnswer(card, res, slip, area);
      } }, h('span', { class: 'key' }, KEYS[i]), h('span', null, opt));
      return b;
    });
    list.append(...buttons.map((b) => h('li', null, b)));
    slip.append(list);
    const keyHandler = (e) => {
      const i = KEYS.indexOf(e.key.toUpperCase());
      if (i >= 0 && buttons[i] && !buttons[i].disabled) buttons[i].click();
    };
    document.addEventListener('keydown', keyHandler);
    cleanupKeys.push(() => document.removeEventListener('keydown', keyHandler));
  }

  function calc(card, slip, area) {
    const input = h('input', { class: 'input', inputmode: 'decimal', autocomplete: 'off', placeholder: 'Your answer', 'aria-label': 'Your answer' });
    const go2 = async () => {
      if (busy || !input.value.trim()) return;
      input.disabled = true;
      const res = await send(card, { given: input.value }).catch((e) => ({ error: e.message }));
      if (res.error) { input.disabled = false; return area.append(h('p', { class: 'error-line' }, res.error)); }
      afterAnswer(card, res, slip, area, h('p', null, h('strong', null, 'You said: '), input.value, card.unit ? ` ${card.unit}` : ''));
    };
    const form = h('form', { onsubmit: (e) => { e.preventDefault(); go2(); } },
      h('div', { class: 'answer-row' }, input, card.unit ? h('span', { class: 'unit' }, card.unit) : null),
      h('div', { class: 'next-bar' }, h('button', { class: 'btn primary wide', type: 'submit' }, 'Check')),
      h('p', { class: 'hint' }, 'Numbers only. Round to 2 decimal places unless told otherwise.'));
    area.append(form);
    setTimeout(() => input.focus(), 30);
  }

  function shortAnswer(card, slip, area) {
    const ta = h('textarea', { class: 'input', rows: 5, placeholder: 'Write it as you would in the exam.', 'aria-label': 'Your answer' });
    const status = h('p', { class: 'hint' }, state.me.ai.enabled ? 'Marked by AI against the marking points.' : 'You will mark this yourself against the marking points.');
    const btn = h('button', { class: 'btn primary wide', type: 'submit' }, 'Submit');
    const form = h('form', { onsubmit: async (e) => {
      e.preventDefault();
      if (busy) return;
      btn.disabled = true; ta.disabled = true;
      status.textContent = 'Marking…';
      const res = await send(card, { given: ta.value }).catch((x) => ({ error: x.message }));
      if (res.error) { btn.disabled = false; ta.disabled = false; status.textContent = res.error; return; }
      if (res.needsSelfMark) return selfMark(card, slip, area, res, ta.value);
      afterAnswer(card, res, slip, area, h('p', { class: 'src' }, 'Your answer: ', ta.value));
    } }, ta, status, h('div', { class: 'next-bar' }, btn));
    area.append(form);
    setTimeout(() => ta.focus(), 30);
  }

  function selfMark(card, slip, area, res, given) {
    const marksAvail = res.marks || card.marks || 2;
    area.replaceChildren(h('div', { class: 'feedback' },
      h('p', { class: 'muted' }, res.reason),
      h('p', { class: 'label', style: { marginTop: '10px' } }, 'Marking points'),
      h('ul', { class: 'points' }, ...(res.points || []).map((p) => h('li', null, p))),
      h('p', null, h('strong', null, 'Model answer: '), res.answer),
      h('p', { class: 'src' }, 'Your answer: ', given)),
      h('p', { class: 'label', style: { marginTop: '16px' } }, 'How many marks did you earn?'),
      h('div', { class: 'seg' }, ...Array.from({ length: marksAvail + 1 }, (_, i) => h('button', { onclick: async () => {
        if (busy) return;
        const r = await send(card, { given, selfScore: i }).catch((e) => ({ error: e.message }));
        if (r.error) return area.append(h('p', { class: 'error-line' }, r.error));
        afterAnswer(card, { ...r, explain: null }, slip, area);
      } }, String(i)))));
  }

  async function report(card) {
    const reason = prompt('What is wrong with this card? (it goes to the author and Elliot)');
    if (reason == null) return;
    try { await post(`/api/cards/${card.id}/report`, { reason }); alert('Reported. Thanks.'); } catch (e) { alert(e.message); }
  }

  async function finish(early) {
    if (early && marks.length && !confirm('Leave this round? Your answers so far still count.')) return;
    if (early && !marks.length) return go('map');
    body.replaceChildren(h('p', { class: 'plotting' }, 'Writing the debrief…'));
    let d;
    try { d = await post(`/api/rounds/${round.id}/finish`); } catch (e) { body.replaceChildren(h('p', { class: 'error-line' }, e.message)); return; }
    refreshMe().catch(() => {});
    const colour = ink(state.me.user.colour);
    const title = d.failed ? 'OUT OF LIVES' : d.correct === d.answered ? 'CLEAN SWEEP' : 'DEBRIEF';
    body.replaceChildren(h('section', { class: 'debrief' },
      h('h1', { style: { color: d.failed ? 'var(--signal)' : 'var(--ink)' } }, title),
      h('div', { class: 'score' },
        h('div', null, h('span', { class: 'label' }, 'Correct'), h('span', { class: 'data' }, `${d.correct}/${d.answered}`)),
        h('div', null, h('span', { class: 'label' }, 'Best combo'), h('span', { class: 'data' }, `×${d.bestCombo}`)),
        h('div', null, h('span', { class: 'label' }, 'Streak'), h('span', { class: 'data' }, `${d.streak}d`))),
      d.today.answers < state.me.rules.streakAnswers ? h('p', { class: 'hint' }, `${state.me.rules.streakAnswers - d.today.answers} more answers today to keep your streak.`) : null,
      h('p', { class: 'section-title' }, 'Tiles'),
      ...d.tiles.map((t) => h('div', { class: 'tile-result' },
        h('div', { class: 'name' }, t.name),
        h('div', { class: 'ruler-row' }, ruler(t.after, d.threshold, t.before), h('span', { class: 'data' }, pct(t.after))),
        h('p', { class: 'hint' }, t.after >= t.before ? `Up from ${pct(t.before)}.` : `Down from ${pct(t.before)}: missed cards count as unknown until you get them right.`,
          t.owner && !t.event ? `  Held by ${t.owner.username}.` : ''),
        t.event ? h('span', { class: 'event', style: { color: colour } }, t.event === 'steal' ? `STOLEN FROM ${String(t.prevOwner || '').toUpperCase()}` : 'CLAIMED') : null)),
      h('div', { class: 'next-bar', style: { marginTop: '24px' } },
        d.next ? h('button', { class: 'btn primary wide', onclick: () => go(`round?subject=${d.next.subjectId}&tile=${d.next.tileId}&r=${Date.now()}`) }, `Next: ${d.next.short || d.next.tileName}`) : null,
        h('button', { class: 'btn wide', onclick: () => go(`round?subject=${subjectId}${tileId ? `&tile=${tileId}` : ''}&mode=${mode}&r=${Date.now()}`) }, 'Go again'),
        h('button', { class: 'btn ghost wide', onclick: () => go('map') }, 'Back to map'))));
    hud.replaceChildren(h('button', { class: 'quit', 'aria-label': 'Back to map', onclick: () => go('map') }, icon('back', 18)), h('span', { class: 'label' }, 'Round over'), h('span'));
  }

  const cleanupKeys = [];
  next();
  return () => cleanupKeys.forEach((f) => f());
}
