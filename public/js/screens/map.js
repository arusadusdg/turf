import { get, post } from '../api.js';
import { h, icon, ink, swatch, ruler, pct, ago, clear } from '../ui.js';
import { mountMap } from '../hexmap.js';
import { state, currentSubject, onLive, go } from '../app.js';

export default async function mapScreen(main) {
  const subj = currentSubject();
  if (!subj) { main.append(h('p', { class: 'plotting' }, 'Pick a subject first.')); return; }
  const view = h('div', { class: 'mapview' });
  const chart = h('div', { class: 'chart' });
  const sheet = h('aside', { class: 'sheet', 'aria-live': 'polite' });
  const side = h('aside', { class: 'side', 'aria-label': 'Orders and intel' });
  view.append(chart, side);
  main.append(view, sheet);
  chart.append(h('p', { class: 'plotting' }, 'Plotting the chart…'));

  let data;
  try { data = await get(`/api/subjects/${subj.id}/map`); } catch (e) { clear(chart).append(h('p', { class: 'plotting' }, e.message)); return; }
  clear(chart);
  const me = state.me.user;
  let selectedId = null;
  const ctl = mountMap(chart, data, { me, onSelect: (id) => { selectedId = id; drawSheet(); } });

  const legend = h('div', { class: 'map-legend', 'aria-label': 'Players' });
  const tools = h('div', { class: 'map-tools' },
    h('button', { 'aria-label': 'Zoom in', onclick: () => ctl.zoom(0.75) }, icon('plus', 18)),
    h('button', { 'aria-label': 'Zoom out', onclick: () => ctl.zoom(1.33) }, icon('minus', 18)),
    h('button', { 'aria-label': 'Fit map', onclick: () => ctl.fit() }, icon('target', 18)));
  const deploy = h('button', { class: 'btn primary map-deploy', onclick: () => deployBest() }, icon('flag', 18), 'Deploy');
  chart.append(legend, tools, deploy);

  function drawLegend() {
    legend.replaceChildren(...data.players.map((p) => h('span', { class: 'who' }, swatch(p.colour), p.username, h('span', { class: 'data faint' }, String(p.tiles)))));
    if (!data.players.length) legend.append(h('span', { class: 'muted' }, 'No players yet'));
  }

  function bestTile() {
    // Highest-value target on this map: due cards, then weakest uncharted, then raids.
    const scored = data.tiles.filter((t) => t.cards).map((t) => {
      let s = (100 - t.mine.mastery) / 100 + Math.min(0.6, t.mine.due / Math.max(1, t.cards));
      if (t.raidable) s += 0.4;
      if (t.owner?.id === me.id && t.fading) s += 0.5;
      if (t.owner?.id === me.id && !t.fading && !t.mine.due) s *= 0.3;
      return { t, s };
    }).sort((a, b) => b.s - a.s);
    return scored[0]?.t || null;
  }
  function deployBest() {
    const t = bestTile();
    if (t) go(`round?subject=${subj.id}&tile=${t.id}`);
  }

  function drawSheet() {
    const t = data.tiles.find((x) => x.id === selectedId);
    if (!t) { sheet.classList.remove('open'); sheet.replaceChildren(); return; }
    const region = subj && data.subject.regions.find((r) => r.id === t.region);
    const owner = t.owner;
    let status;
    if (!t.cards) status = 'No cards yet. Add notes in NOTES to chart this tile.';
    else if (!owner && t.claimable) status = 'You are above the line. Answer one more to claim it.';
    else if (!owner) status = `Unclaimed. Reach ${data.threshold}% mastery to claim it.`;
    else if (owner.id === me.id && t.fading) status = `Your hold is fading (${pct(owner.mastery)}). Review it before someone raids.`;
    else if (owner.id === me.id) status = `You hold this at ${pct(owner.mastery)}.`;
    else if (t.raidable) status = `${owner.username} holds it at ${pct(owner.mastery)}. You are ahead: raid it now.`;
    else status = `${owner.username} holds it at ${pct(owner.mastery)}. Beat that (and ${data.threshold}%) to steal it.`;

    const canTrain = t.cards > 0;
    sheet.replaceChildren(
      h('div', { class: 'grab' }),
      h('button', { class: 'close', 'aria-label': 'Close', onclick: () => { selectedId = null; ctl.select(null); drawSheet(); } }, icon('close', 18)),
      h('p', { class: 'label' }, region ? region.name : '', t.hl ? '  ·  HL' : ''),
      h('h2', null, t.name),
      h('p', { class: 'status-line' }, owner ? h('span', { style: { display: 'inline-flex', gap: '6px', alignItems: 'center', marginRight: '6px', verticalAlign: '-2px' } }, swatch(owner.colour)) : null, status),
      h('div', { class: 'ruler-row' }, ruler(t.mine.mastery, data.threshold), h('span', { class: 'data' }, pct(t.mine.mastery))),
      h('div', { class: 'facts' },
        h('div', null, h('span', { class: 'label' }, 'Cards'), h('span', { class: 'data' }, String(t.cards))),
        h('div', null, h('span', { class: 'label' }, 'Due'), h('span', { class: 'data' }, String(t.mine.due))),
        h('div', null, h('span', { class: 'label' }, 'Unseen'), h('span', { class: 'data' }, String(t.mine.unseen)))),
      t.rivals.length ? h('div', null, h('p', { class: 'label' }, 'Survey of the tile'),
        h('ul', { class: 'rivals' }, ...t.rivals.slice(0, 5).map((r) => h('li', null, swatch(r.colour), h('span', null, r.username, r.id === owner?.id ? '  (holds)' : ''), h('span', { class: 'data' }, pct(r.mastery)))))) : null,
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn primary', disabled: !canTrain, onclick: () => go(`round?subject=${subj.id}&tile=${t.id}`) }, t.raidable ? 'Raid' : 'Train'),
        h('button', { class: 'btn', onclick: () => go(`notes?tile=${t.id}`) }, 'Cards & notes')),
    );
    sheet.classList.add('open');
  }

  // Desktop side panel: orders and the latest moves.
  async function drawSide() {
    if (getComputedStyle(side).display === 'none') return;
    let plan, feed;
    try { [plan, feed] = await Promise.all([get('/api/plan'), get(`/api/feed?subject=${subj.id}&limit=12`)]); } catch { return; }
    const orders = plan.orders.filter((o) => o.subjectId === subj.id).slice(0, 5);
    side.replaceChildren(h('div', { style: { padding: '16px' } },
      h('p', { class: 'section-title', style: { marginTop: '4px' } }, 'Orders'),
      orders.length ? h('ol', { class: 'orders' }, ...orders.map((o) => h('li', null,
        h('div', null, h('div', { class: 'name' }, o.tileName), h('div', { class: 'why' }, o.reasons.join(' · ') || 'keep it topped up')),
        h('button', { class: 'btn small', onclick: () => go(`round?subject=${o.subjectId}&tile=${o.tileId}`) }, 'Go')))) : h('p', { class: 'muted' }, 'All quiet.'),
      h('p', { class: 'section-title' }, 'Latest moves'),
      feed.length ? h('ul', { class: 'feed' }, ...feed.map((f) => h('li', { class: `k-${f.kind}` },
        h('span', { class: 'pip', style: { background: f.user ? ink(f.user.colour) : 'transparent' } }),
        h('span', { class: 'txt' }, f.text), h('span', { class: 'when' }, ago(f.at))))) : h('p', { class: 'muted' }, 'Nothing yet. Claim the first tile.'),
      h('p', null, h('a', { href: '#/squad' }, 'Full leaderboard'))));
  }

  drawLegend();
  drawSide();

  let refreshTimer = null;
  const refresh = () => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => {
      try {
        data = await get(`/api/subjects/${subj.id}/map`);
        ctl.update(data); if (selectedId) ctl.select(selectedId); drawLegend(); drawSheet(); drawSide();
      } catch { /* keep the old map */ }
    }, 400);
  };
  const off = onLive((evt) => {
    if (evt.type === 'map' && (!evt.subjectId || evt.subjectId === subj.id)) refresh();
    if (evt.type === 'activity' && evt.item.subjectId === subj.id) drawSide();
  });
  // Mastery decays with time, so redraw every few minutes even without events.
  const tick = setInterval(refresh, 5 * 60000);
  return () => { off(); clearInterval(tick); ctl.destroy(); sheet.remove(); };
}
