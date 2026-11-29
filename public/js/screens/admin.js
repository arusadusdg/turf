import { get, post, put, del } from '../api.js';
import { h, swatch, ago, fill } from '../ui.js';
import { state } from '../app.js';

export default async function adminScreen(main) {
  const page = h('div', { class: 'page wide' });
  main.append(page);
  if (!state.me.user.isAdmin) { page.append(h('p', { class: 'error-line' }, 'Admins only.')); return; }

  async function draw() {
    let d;
    try { d = await get('/api/admin/overview'); } catch (e) { fill(page, h('p', { class: 'error-line' }, e.message)); return; }
    const newCode = h('p', { class: 'code' });
    const uses = h('input', { class: 'input', type: 'number', min: 1, max: 20, value: 1, style: { width: '90px' } });
    const note = h('input', { class: 'input', placeholder: 'who is it for?', style: { maxWidth: '240px' } });
    const settingsForm = h('form', { onsubmit: async (e) => {
      e.preventDefault();
      const patch = {};
      for (const inp of settingsForm.querySelectorAll('input')) patch[inp.name] = Number(inp.value);
      try { await put('/api/admin/settings', patch); draw(); } catch (x) { alert(x.message); }
    } }, h('div', { class: 'kv' }, ...Object.entries(d.settings).flatMap(([k, v]) => [h('label', { for: `set-${k}` }, k), h('input', { id: `set-${k}`, name: k, class: 'input data', type: 'number', step: 'any', value: v, style: { width: '110px' } })])),
    h('button', { class: 'btn', type: 'submit', style: { marginTop: '12px' } }, 'Save settings'));

    fill(page, 
      h('h1', { class: 'page-title' }, 'Admin'),
      h('p', { class: 'page-sub' }, `AI: ${d.ai.enabled ? `${d.ai.provider} · ${d.ai.model}` : 'off (run deploy/set-ai-key.sh on the server)'}`),
      h('p', { class: 'hint' }, `This month: ${Math.round(d.monthTokens / 1000).toLocaleString()}k of ${Number(d.settings.monthlyTokenCapK).toLocaleString()}k tokens used (monthlyTokenCapK; 0 = no cap). All AI stops at the cap until the 1st.`),
      (() => {
        const out = h('p', { class: 'hint' }, d.lastAiError ? `Last AI error (${ago(d.lastAiError.at)} ago, ${d.lastAiError.kind}): ${d.lastAiError.message}` : 'No AI errors since the server started.');
        const btn = h('button', { class: 'btn small', onclick: async () => {
          btn.disabled = true; out.textContent = 'Testing…';
          try {
            const r = await post('/api/admin/ai-test');
            out.textContent = r.ok ? `AI works: ${r.model} answered in ${(r.ms / 1000).toFixed(1)} s (${JSON.stringify(r.reply)}).` : `AI failed (${r.model || 'no model'}): ${r.error}`;
          } catch (e) { out.textContent = e.message; }
          btn.disabled = false;
        } }, 'Test AI');
        return h('div', { style: { display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap', margin: '8px 0' } }, btn, out);
      })(),

      h('p', { class: 'section-title' }, 'Invite codes'),
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' } },
        h('span', { class: 'label' }, 'Uses'), uses, note,
        h('button', { class: 'btn primary', onclick: async () => {
          try { const r = await post('/api/admin/invites', { maxUses: Number(uses.value), note: note.value }); newCode.textContent = r.code; draw().then(() => {}); } catch (e) { alert(e.message); }
        } }, 'Make code')),
      newCode,
      h('table', { class: 'plain' }, h('thead', null, h('tr', null, h('th', null, 'Code'), h('th', null, 'Used'), h('th', null, 'Note'), h('th', null, ''))),
        h('tbody', null, ...d.invites.map((i) => h('tr', null, h('td', { class: 'data' }, i.code, i.makes_admin ? ' (admin)' : ''), h('td', { class: 'data' }, `${i.uses}/${i.max_uses}`), h('td', null, i.note || ''),
          h('td', null, h('button', { class: 'linkbtn', onclick: async () => { if (confirm('Delete this code?')) { await del(`/api/admin/invites/${encodeURIComponent(i.code)}`); draw(); } } }, 'delete')))))),

      h('p', { class: 'section-title' }, 'Players'),
      h('table', { class: 'plain' }, h('thead', null, h('tr', null, h('th', null, 'Player'), h('th', null, 'Subjects'), h('th', null, 'Answers'), h('th', null, 'Cards'), h('th', null, ''))),
        h('tbody', null, ...d.users.map((u) => h('tr', null,
          h('td', null, h('span', { style: { display: 'inline-flex', gap: '6px', alignItems: 'center' } }, swatch(u.colour), u.username, u.is_admin ? ' (admin)' : '')),
          h('td', null, (u.subjects || '').split(',').join(', ')), h('td', { class: 'data' }, String(u.answers)), h('td', { class: 'data' }, String(u.cards)),
          h('td', null, u.id === state.me.user.id ? '' : h('span', { style: { display: 'inline-flex', gap: '12px', flexWrap: 'wrap' } },
            h('button', { class: 'linkbtn', onclick: async () => { if (!confirm(`Reset ${u.username}'s password?`)) return; const r = await post(`/api/admin/users/${u.id}/reset-password`); prompt(`Temporary password for ${u.username} (send it to them):`, r.password); } }, 'reset password'),
            h('button', { class: 'linkbtn', onclick: async () => { await post(`/api/admin/users/${u.id}/admin`, { admin: !u.is_admin }); draw(); } }, u.is_admin ? 'remove admin' : 'make admin'),
            h('button', { class: 'linkbtn', style: { color: 'var(--signal)' }, onclick: async () => { if (confirm(`Delete ${u.username} and all their progress?`)) { await del(`/api/admin/users/${u.id}`); draw(); } } }, 'delete'))))))),

      h('p', { class: 'section-title' }, `Reported cards (${d.reports.length})`),
      d.reports.length ? h('div', null, ...d.reports.map((r) => h('div', { class: 'bank-card' },
        h('div', { class: 'q' }, `[${r.subject_id}] ${r.prompt}`), h('div', { class: 'a' }, r.answer),
        h('div', { class: 'by' }, `${r.reporter} · ${ago(r.at)} ago · “${r.reason || 'no reason'}” · ${r.author ? `by ${r.author}` : 'seed'} · ${r.status}`,
          h('button', { class: 'linkbtn', onclick: async () => { await post(`/api/admin/reports/${r.id}/resolve`, { restore: true }); draw(); } }, 'card is fine'),
          h('button', { class: 'linkbtn', style: { color: 'var(--signal)' }, onclick: async () => { await del(`/api/cards/${r.card_id}`); draw(); } }, 'delete card'))))) : h('p', { class: 'muted' }, 'No open reports.'),

      h('p', { class: 'section-title' }, 'Content'),
      h('table', { class: 'plain' }, h('thead', null, h('tr', null, h('th', null, 'Subject'), h('th', null, 'Tiles'), h('th', null, 'Cards'))),
        h('tbody', null, ...d.counts.map((c) => h('tr', null, h('td', null, c.short), h('td', { class: 'data' }, String(c.tiles)), h('td', { class: 'data' }, String(c.cards)))))),

      h('p', { class: 'section-title' }, 'AI use, last 7 days'),
      d.usage.length ? h('table', { class: 'plain' }, h('thead', null, h('tr', null, h('th', null, 'Who'), h('th', null, 'Kind'), h('th', null, 'Calls'), h('th', null, 'Tokens in/out'), h('th', null, 'Failed'))),
        h('tbody', null, ...d.usage.map((u) => h('tr', null, h('td', null, u.username || '—'), h('td', null, u.kind), h('td', { class: 'data' }, String(u.calls)),
          h('td', { class: 'data' }, `${(u.input_tokens || 0).toLocaleString()} / ${(u.output_tokens || 0).toLocaleString()}`), h('td', { class: 'data' }, String(u.failed)))))) : h('p', { class: 'muted' }, 'None yet.'),

      h('p', { class: 'section-title' }, 'Rules and limits'), settingsForm,
      h('p', { class: 'hint' }, 'genPerDay, gradePerDay, mockGenPerDay and mockMarkPerDay are per player per day; aiDailyBudget caps all non-grading AI calls for the group per day; monthlyTokenCapK is a hard monthly cap on all AI use in thousands of tokens. Admin calls skip the per-player limits but not the monthly cap.'));
  }
  page.append(h('p', { class: 'plotting' }, 'Opening the ledger…'));
  await draw();
}
