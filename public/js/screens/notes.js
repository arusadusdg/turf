import { get, api, post, del } from '../api.js';
import { h, icon, swatch, ago } from '../ui.js';
import { state, currentSubject, onLive, refreshMe } from '../app.js';

const TYPE = { flash: 'recall', mcq: 'mcq', short: 'short', calc: 'calc' };

export default async function notesScreen(main, { q }) {
  const subj = currentSubject();
  const page = h('div', { class: 'page' });
  main.append(page);
  if (!subj) return;
  let map;
  try { map = await get(`/api/subjects/${subj.id}/map`); } catch (e) { page.append(h('p', { class: 'error-line' }, e.message)); return; }
  const tiles = map.tiles;
  let tileFilter = q.get('tile') ? Number(q.get('tile')) : null;
  const ai = state.me.ai;

  // ---------- add material ----------
  let mode = 'paste';
  let file = null;
  const err = h('p', { class: 'error-line', role: 'alert' });
  const ok = h('p', { class: 'ok-line', role: 'status' });
  const title = h('input', { class: 'input', placeholder: 'e.g. Lean production slides', maxlength: 120 });
  const tileSel = h('select', { class: 'input' }, h('option', { value: '' }, 'Let the AI sort cards into tiles'),
    ...tiles.map((t) => h('option', { value: t.id, selected: t.id === tileFilter }, t.name)));
  const text = h('textarea', { class: 'input', placeholder: 'Paste notes, slide text or a worked example. A page of notes makes about 10 cards.' });
  const fileInput = h('input', { type: 'file', accept: '.pdf,.docx,.pptx,.txt,.md,.png,.jpg,.jpeg,.webp', class: 'sr', id: 'filepick' });
  const fileLabel = h('span', null, 'Choose a file or drop it here');
  const drop = h('label', { class: 'drop', for: 'filepick' }, icon('upload', 26), h('div', { style: { marginTop: '8px', fontWeight: 700 } }, fileLabel),
    h('div', { class: 'hint' }, 'PDF, Word, PowerPoint, text, or a photo of handwritten notes. Up to 15 MB.'));
  fileInput.addEventListener('change', () => { file = fileInput.files[0] || null; fileLabel.textContent = file ? file.name : 'Choose a file or drop it here'; if (file && !title.value) title.value = file.name.replace(/\.\w+$/, ''); });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); file = e.dataTransfer.files[0] || null; fileLabel.textContent = file ? file.name : fileLabel.textContent; if (file && !title.value) title.value = file.name.replace(/\.\w+$/, ''); });
  const inputArea = h('div');
  const segBtns = [['paste', 'Paste notes'], ['file', 'Upload a file']].map(([m, label]) => h('button', { type: 'button', 'aria-pressed': String(mode === m), onclick: () => { mode = m; drawInput(); } }, label));
  function drawInput() {
    segBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(['paste', 'file'][i] === mode)));
    inputArea.replaceChildren(mode === 'paste' ? text : h('div', null, drop, fileInput));
  }
  drawInput();
  const submit = h('button', { class: 'btn primary wide', type: 'submit', disabled: !ai.enabled }, 'Generate cards');
  const quotaLine = h('p', { class: 'hint' }, ai.enabled
    ? `${ai.quota.generate.left} of ${ai.quota.generate.limit} generations left today. Cards are shared with everyone taking ${subj.short} and credited to you.`
    : 'Card generation is switched off until Elliot adds the AI key on the server. You can still train on the existing cards.');
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; ok.textContent = '';
    submit.disabled = true;
    try {
      let res;
      if (mode === 'file') {
        if (!file) throw new Error('Choose a file first.');
        const fd = new FormData();
        fd.append('subjectId', subj.id);
        if (tileSel.value) fd.append('tileId', tileSel.value);
        fd.append('title', title.value || file.name);
        fd.append('file', file);
        res = await api('/api/materials', { method: 'POST', form: fd });
      } else {
        res = await post('/api/materials', { subjectId: subj.id, tileId: tileSel.value || undefined, title: title.value, text: text.value });
      }
      ok.textContent = `Queued. The AI is reading it now (${res.chars ? `${res.chars.toLocaleString()} characters` : res.kind}); cards appear below in a minute or two.`;
      text.value = ''; title.value = ''; file = null; fileInput.value = ''; fileLabel.textContent = 'Choose a file or drop it here';
      refreshMe().then(() => { quotaLine.textContent = `${state.me.ai.quota.generate.left} of ${state.me.ai.quota.generate.limit} generations left today.`; }).catch(() => {});
      drawMaterials();
    } catch (x) { err.textContent = x.message; }
    submit.disabled = !ai.enabled;
  } },
    h('label', { class: 'field' }, h('span', { class: 'label' }, 'Title'), title),
    h('label', { class: 'field' }, h('span', { class: 'label' }, 'Tile'), tileSel),
    h('div', { class: 'seg', style: { marginBottom: '12px' } }, ...segBtns),
    inputArea, err, ok, submit, quotaLine);

  const materials = h('div');
  async function drawMaterials() {
    let list;
    try { list = await get(`/api/materials?subject=${subj.id}`); } catch { return; }
    materials.replaceChildren(...(list.length ? list.slice(0, 15).map((m) => h('div', { class: 'material' },
      h('div', null, h('div', { class: 't' }, m.title),
        h('div', { class: 'm' }, `${m.username || 'someone'} · ${ago(m.created_at)} ago${m.tile_name ? ` · ${m.tile_name}` : ''}${m.status === 'done' ? ` · ${m.cards_made} cards` : ''}`),
        m.status === 'error' ? h('div', { class: 'm', style: { color: 'var(--signal)' } }, m.error) : null),
      h('span', { class: `st ${m.status}` }, m.status === 'processing' ? 'reading…' : m.status))) : [h('p', { class: 'muted' }, 'No notes added yet.')]));
  }

  // ---------- the bank ----------
  const bank = h('div');
  const filterSel = h('select', { class: 'input', onchange: () => { tileFilter = filterSel.value ? Number(filterSel.value) : null; drawBank(); } },
    h('option', { value: '' }, 'All tiles'), ...tiles.map((t) => h('option', { value: t.id, selected: t.id === tileFilter }, `${t.name} (${t.cards})`)));
  async function drawBank() {
    if (!tileFilter) { bank.replaceChildren(h('p', { class: 'muted' }, `${tiles.reduce((a, t) => a + t.cards, 0)} cards in ${subj.short}. Pick a tile to browse them.`)); return; }
    bank.replaceChildren(h('p', { class: 'plotting' }, 'Fetching cards…'));
    let cards;
    try { cards = await get(`/api/subjects/${subj.id}/cards?tile=${tileFilter}`); } catch (e) { bank.replaceChildren(h('p', { class: 'error-line' }, e.message)); return; }
    bank.replaceChildren(...cards.map((c) => {
      const actions = h('span', { style: { display: 'inline-flex', gap: '12px' } });
      if (!c.reportedByMe) actions.append(h('button', { class: 'linkbtn', onclick: async () => {
        const reason = prompt('What is wrong with this card?');
        if (reason == null) return;
        try { const r = await post(`/api/cards/${c.id}/report`, { reason }); drawBank(); if (r.hidden) alert('Reported. It is now hidden until Elliot checks it.'); } catch (x) { alert(x.message); }
      } }, 'Report'));
      else actions.append(h('span', { class: 'faint' }, 'you reported this'));
      if (c.mine || state.me.user.isAdmin) actions.append(h('button', { class: 'linkbtn', onclick: async () => {
        if (!confirm('Delete this card for everyone?')) return;
        try { await del(`/api/cards/${c.id}`); drawBank(); } catch (x) { alert(x.message); }
      } }, 'Delete'));
      const ans = c.type === 'mcq' ? `${c.answer}   (from: ${c.options.join(' / ')})` : c.type === 'short' ? `${c.answer}${c.points?.length ? `\nPoints: ${c.points.join(' · ')}` : ''}` : c.gen ? 'Numbers change every time.' : c.answer;
      return h('div', { class: `bank-card${c.status === 'hidden' ? ' hidden' : ''}` },
        h('div', { class: 'q' }, h('span', { class: 'typebadge' }, TYPE[c.type]), ' ', c.prompt),
        h('div', { class: 'a' }, ans),
        h('div', { class: 'by' }, c.author ? h('span', { style: { display: 'inline-flex', gap: '6px', alignItems: 'center' } }, swatch(c.author_colour), `by ${c.author}`) : h('span', null, 'seed'),
          c.source ? h('span', null, c.source.length > 70 ? c.source.slice(0, 70) + '…' : c.source) : null,
          c.reports ? h('span', { style: { color: 'var(--signal)' } }, `${c.reports} report${c.reports > 1 ? 's' : ''}${c.status === 'hidden' ? ' · hidden' : ''}`) : null,
          actions));
    }));
    if (!cards.length) bank.append(h('p', { class: 'muted' }, 'No cards on this tile yet.'));
  }

  page.replaceChildren(
    h('h1', { class: 'page-title' }, `${subj.short} notes`),
    h('p', { class: 'page-sub' }, 'Turn notes into cards for the whole squad. Every card is credited to whoever added it, and anyone can report a wrong one.'),
    h('p', { class: 'section-title' }, 'Survey new notes'), form,
    h('p', { class: 'section-title' }, 'Recent notes'), materials,
    h('p', { class: 'section-title' }, 'Card bank'), h('label', { class: 'field' }, h('span', { class: 'label' }, 'Tile'), filterSel), bank);
  drawMaterials();
  drawBank();
  const off = onLive((e) => { if (e.type === 'material') { drawMaterials(); if (e.status === 'done') drawBank(); } });
  return () => off();
}
