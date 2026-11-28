// Territory map: syllabus units are islands of hex tiles on a survey chart sheet.
import { s, ink, onInkText, HATCH, HATCH_GAP, INK } from './ui.js';

const SIZE = 34;                 // hex radius in map units
const SQ3 = Math.sqrt(3);
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const key = (q, r) => `${q},${r}`;
const hexDist = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
const toPx = (q, r) => ({ x: SIZE * SQ3 * (q + r / 2), y: SIZE * 1.5 * r });

function rngFrom(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Deterministic, tightly packed archipelago: one island per region, one water hex between islands. */
export function layout(subjectId, regions, tiles, aspect = 1) {
  const rng = rngFrom(subjectId + ':' + aspect);
  const groups = regions.map((r) => ({ region: r, tiles: tiles.filter((t) => t.region === r.id) })).filter((g) => g.tiles.length);
  const GAP = 2; // minimum hex distance between cells of different islands
  const occ = new Map();
  const cells = groups.map(() => []);
  const ax = aspect >= 1 ? aspect : 1, ay = aspect >= 1 ? 1 : 1 / (aspect * 0.75);
  const near = [];
  for (let dq = -GAP; dq <= GAP; dq++) for (let dr = -GAP; dr <= GAP; dr++) {
    const d = hexDist({ q: 0, r: 0 }, { q: dq, r: dr });
    if (d >= 1 && d < GAP) near.push([dq, dr]);
  }
  const ring = [];
  for (let dq = -GAP; dq <= GAP; dq++) for (let dr = -GAP; dr <= GAP; dr++) {
    if (hexDist({ q: 0, r: 0 }, { q: dq, r: dr }) === GAP) ring.push([dq, dr]);
  }
  const tooClose = (q, r, gi) => near.some(([dq, dr]) => { const o = occ.get(key(q + dq, r + dr)); return o != null && o !== gi; });
  const free = (q, r, gi) => !occ.has(key(q, r)) && !tooClose(q, r, gi);
  const room = (q, r, gi) => {
    let n = 0;
    for (const [dq, dr] of DIRS) if (free(q + dq, r + dr, gi)) n++;
    return n;
  };
  groups.forEach((g, gi) => {
    let seed;
    if (gi === 0) seed = { q: 0, r: 0 };
    else {
      const all = cells.flat();
      const pts = all.map((c) => toPx(c.q, c.r));
      const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length, cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
      let best = null, bestScore = Infinity;
      const seen = new Set();
      for (const c of all) for (const [dq, dr] of ring) {
        const q = c.q + dq, r = c.r + dr, k = key(q, r);
        if (seen.has(k)) continue;
        seen.add(k);
        if (!free(q, r, gi)) continue;
        const p = toPx(q, r);
        const sc = ((p.x - cx) / ax) ** 2 + ((p.y - cy) / ay) ** 2 - room(q, r, gi) * 900 + rng() * 400;
        if (sc < bestScore) { best = { q, r }; bestScore = sc; }
      }
      seed = best || { q: 0, r: (gi + 1) * 4 };
    }
    occ.set(key(seed.q, seed.r), gi);
    cells[gi].push(seed);
    while (cells[gi].length < g.tiles.length) {
      let pick = null, ps = Infinity, fb = null, fs = Infinity;
      for (const c of cells[gi]) for (const [dq, dr] of DIRS) {
        const q = c.q + dq, r = c.r + dr;
        if (occ.has(key(q, r))) continue;
        const p = toPx(q, r), sp = toPx(seed.q, seed.r);
        const sc = hexDist({ q, r }, seed) + Math.abs(p.y - sp.y) / (SIZE * 6 * ay) + rng() * 1.1;
        if (!tooClose(q, r, gi)) { if (sc < ps) { pick = { q, r }; ps = sc; } } else if (sc < fs) { fb = { q, r }; fs = sc; }
      }
      const c = pick || fb;
      if (!c) break;
      occ.set(key(c.q, c.r), gi);
      cells[gi].push(c);
    }
  });
  const pos = new Map();
  const regionInfo = [];
  groups.forEach((g, gi) => {
    const pts = [];
    g.tiles.forEach((t, j) => {
      const c = cells[gi][j];
      const p = toPx(c.q, c.r);
      pos.set(t.id, { q: c.q, r: c.r, ...p, region: g.region.id });
      pts.push(p);
    });
    const minY = Math.min(...pts.map((p) => p.y));
    const topPts = pts.filter((p) => p.y === minY);
    const cx = topPts.reduce((a, p) => a + p.x, 0) / topPts.length;
    regionInfo.push({ ...g.region, cx, top: minY - SIZE * 1.05, cells: cells[gi].slice(0, g.tiles.length) });
  });
  const xs = [...pos.values()].map((p) => p.x), ys = [...pos.values()].map((p) => p.y);
  const bounds = { minX: Math.min(...xs) - SIZE * 2.4, maxX: Math.max(...xs) + SIZE * 2.4, minY: Math.min(...ys) - SIZE * 2.3, maxY: Math.max(...ys) + SIZE * 2.4 };
  return { pos, regions: regionInfo, bounds };
}

const aspectBucket = (el) => {
  const a = el.clientWidth / Math.max(1, el.clientHeight);
  return a < 0.8 ? 0.6 : a < 1.25 ? 1 : 1.6;
};

function hexPoints(cx, cy, scale = 1) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    pts.push(`${(cx + SIZE * scale * Math.cos(a)).toFixed(1)},${(cy + SIZE * scale * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(' ');
}
function corner(cx, cy, i, scale = 1) {
  const a = (Math.PI / 180) * (60 * i - 30);
  return [cx + SIZE * scale * Math.cos(a), cy + SIZE * scale * Math.sin(a)];
}

// Coastline: hex edges not shared with another hex of the same island.
function coastPath(cells) {
  const set = new Set(cells.map((c) => key(c.q, c.r)));
  // Edge i of a pointy-top hex (corners i..i+1) faces neighbour direction:
  const EDGE_DIR = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
  let d = '';
  for (const c of cells) {
    const { x, y } = toPx(c.q, c.r);
    for (let i = 0; i < 6; i++) {
      const [dq, dr] = EDGE_DIR[i];
      if (set.has(key(c.q + dq, c.r + dr))) continue;
      const [x1, y1] = corner(x, y, i), [x2, y2] = corner(x, y, (i + 1) % 6);
      d += `M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`;
    }
  }
  return d;
}

function splitLabel(text, max = 10) {
  // Break on spaces, and inside long words at - or /.
  const words = text.split(/\s+/).flatMap((w) => (w.length > max && /[-/]/.test(w) ? w.replace(/([-/])/g, '$1\u0000').split('\u0000') : [w]));
  const lines = [''];
  for (const w of words) {
    const cur = lines[lines.length - 1];
    const glue = cur && !/[-/]$/.test(cur) ? ' ' : '';
    if (!cur) lines[lines.length - 1] = w;
    else if ((cur + glue + w).length <= max) lines[lines.length - 1] = cur + glue + w;
    else lines.push(w);
  }
  if (lines.length > 2) return [lines[0], lines.slice(1).join(' ')];
  return lines;
}

function defs(meColour) {
  const d = s('defs', null,
    s('pattern', { id: 'waves', width: 26, height: 14, patternUnits: 'userSpaceOnUse' },
      s('path', { d: 'M2 8 q3 -3 6 0 t6 0', fill: 'none', stroke: '#B3A07C', 'stroke-width': 0.9, opacity: 0.55 })),
    s('pattern', { id: 'table', width: 6, height: 6, patternUnits: 'userSpaceOnUse' },
      s('rect', { width: 6, height: 6, fill: '#E2D8C3' }), s('circle', { cx: 1, cy: 1, r: 0.5, fill: '#D6CAB0' })));
  for (const [name, hex] of Object.entries(INK)) {
    const gap = HATCH_GAP[name];
    d.append(s('pattern', { id: `hatch-${name}`, width: gap, height: gap, patternUnits: 'userSpaceOnUse', patternTransform: `rotate(${HATCH[name]})` },
      s('rect', { width: gap, height: gap, fill: '#ECE5D4' }),
      s('line', { x1: 0, y1: 0, x2: 0, y2: gap, stroke: hex, 'stroke-width': 2.2 })));
  }
  return d;
}

/**
 * Mount an interactive map. data: {subject, tiles, players, threshold}. opts: {me, onSelect}
 * Returns {update(data), select(id), fit(), destroy()}
 */
export function mountMap(container, data, opts) {
  const svg = s('svg', { class: 'map', role: 'img', 'aria-label': `${data.subject.name} territory map` });
  container.append(svg);
  let cols = aspectBucket(container);
  let L = layout(data.subject.id, data.subject.regions, data.tiles, cols);
  let current = data;
  let selected = null;
  let vb = null;

  function sheetRect() {
    const b = L.bounds;
    return { x: b.minX - 30, y: b.minY - 30, w: b.maxX - b.minX + 60, h: b.maxY - b.minY + 60 };
  }

  function draw() {
    while (svg.firstChild) svg.firstChild.remove();
    const me = opts.me;
    svg.append(defs(me.colour));
    const sh = sheetRect();
    // the table under the sheet
    svg.append(s('rect', { x: sh.x - 4000, y: sh.y - 4000, width: sh.w + 8000, height: sh.h + 8000, fill: 'url(#table)' }));
    // chart sheet
    svg.append(s('rect', { x: sh.x, y: sh.y, width: sh.w, height: sh.h, fill: '#ECE5D4', stroke: '#1F2A30', 'stroke-width': 1.2 }));
    svg.append(s('rect', { x: sh.x + 14, y: sh.y + 14, width: sh.w - 28, height: sh.h - 28, fill: 'url(#waves)', stroke: '#1F2A30', 'stroke-width': 0.6 }));
    // grid references
    const refs = s('g', { class: 'refs' });
    const nx = Math.max(4, Math.round(sh.w / (SIZE * SQ3 * 2))), ny = Math.max(4, Math.round(sh.h / (SIZE * 3)));
    for (let i = 0; i < nx; i++) {
      const x = sh.x + 14 + ((sh.w - 28) / nx) * (i + 0.5);
      refs.append(s('text', { x, y: sh.y + 10.5, class: 'frame-ref', 'text-anchor': 'middle' }, String.fromCharCode(65 + i)));
      refs.append(s('line', { x1: sh.x + 14 + ((sh.w - 28) / nx) * i, y1: sh.y + 14, x2: sh.x + 14 + ((sh.w - 28) / nx) * i, y2: sh.y + 19, stroke: '#1F2A30', 'stroke-width': 0.6 }));
    }
    for (let j = 0; j < ny; j++) {
      const y = sh.y + 14 + ((sh.h - 28) / ny) * (j + 0.5);
      refs.append(s('text', { x: sh.x + 7, y: y + 3.5, class: 'frame-ref', 'text-anchor': 'middle' }, String(j + 1)));
      refs.append(s('line', { x1: sh.x + 14, y1: sh.y + 14 + ((sh.h - 28) / ny) * j, x2: sh.x + 19, y2: sh.y + 14 + ((sh.h - 28) / ny) * j, stroke: '#1F2A30', 'stroke-width': 0.6 }));
    }
    svg.append(refs);
    // islands: coast halo then coastline
    for (const rg of L.regions) {
      const d = coastPath(rg.cells);
      svg.append(s('path', { d, stroke: '#B3A07C', 'stroke-width': 9, opacity: 0.28, fill: 'none', 'stroke-linecap': 'round' }));
    }
    const tileLayer = s('g');
    svg.append(tileLayer);
    for (const rg of L.regions) {
      svg.append(s('path', { d: coastPath(rg.cells), stroke: '#1F2A30', 'stroke-width': 1.8, fill: 'none', 'stroke-linecap': 'round', 'pointer-events': 'none' }));
    }
    const byId = new Map(current.tiles.map((t) => [t.id, t]));
    for (const [id, p] of L.pos) {
      const t = byId.get(id);
      if (t) tileLayer.append(drawTile(t, p, me));
    }
    // region labels: above the island if there is room, else below, else to the side
    const hexes = [...L.pos.values()];
    const placed = [];
    const hitsHex = (b) => hexes.some((p) => p.x + SIZE * 0.86 > b.x0 && p.x - SIZE * 0.86 < b.x1 && p.y + SIZE * 0.95 > b.y0 && p.y - SIZE * 0.95 < b.y1);
    const hitsLabel = (b) => placed.some((o) => o.x0 < b.x1 && o.x1 > b.x0 && o.y0 < b.y1 && o.y1 > b.y0);
    for (const rg of L.regions) {
      const m = rg.name.match(/^(\d[\d.]*)\s+(.*)$/);
      const label = m ? `${m[1]}  ${m[2]}` : rg.name;
      const w = label.length * 7.4, hgt = 14;
      const own = rg.cells.map((c) => toPx(c.q, c.r));
      const minY = Math.min(...own.map((p) => p.y)), maxY = Math.max(...own.map((p) => p.y));
      const minX = Math.min(...own.map((p) => p.x)), maxX = Math.max(...own.map((p) => p.x));
      const midX = (minX + maxX) / 2;
      const cands = [];
      for (const dx of [0, -SIZE * 0.9, SIZE * 0.9, -SIZE * 1.8, SIZE * 1.8]) {
        cands.push({ x: rg.cx + dx, y: minY - SIZE * 1.05 });
        cands.push({ x: midX + dx, y: maxY + SIZE * 1.42 });
      }
      cands.push({ x: minX - SIZE - w / 2, y: (minY + maxY) / 2 + 5 }, { x: maxX + SIZE + w / 2, y: (minY + maxY) / 2 + 5 });
      let pick = cands[0];
      for (const c of cands) {
        const b = { x0: c.x - w / 2 - 4, x1: c.x + w / 2 + 4, y0: c.y - hgt, y1: c.y + 4 };
        if (!hitsHex(b) && !hitsLabel(b)) { pick = c; break; }
      }
      placed.push({ x0: pick.x - w / 2, x1: pick.x + w / 2, y0: pick.y - hgt, y1: pick.y + 4 });
      svg.append(s('text', { x: pick.x, y: pick.y, class: 'region-label', 'text-anchor': 'middle' }, label));
    }
    // compass + scale bar: in whichever sheet corner has no tiles under it
    const gw = SIZE * SQ3 * 2 + 70, gh = 96;
    const corners = [
      { x: sh.x + sh.w - 22 - gw, y: sh.y + 22 }, { x: sh.x + 22, y: sh.y + 22 },
      { x: sh.x + sh.w - 22 - gw, y: sh.y + sh.h - 22 - gh }, { x: sh.x + 22, y: sh.y + sh.h - 22 - gh },
    ];
    const free = (c) => ![...L.pos.values()].some((p) => p.x + SIZE > c.x && p.x - SIZE < c.x + gw && p.y + SIZE > c.y && p.y - SIZE < c.y + gh)
      && !placed.some((o) => o.x0 < c.x + gw && o.x1 > c.x && o.y0 < c.y + gh && o.y1 > c.y);
    const spot = corners.find(free);
    if (spot) {
      const cx = spot.x + gw - 24, cy = spot.y + 40;
      svg.append(s('g', { 'aria-hidden': 'true' },
        s('circle', { cx, cy, r: 17, fill: 'none', stroke: '#56636A', 'stroke-width': 0.7 }),
        s('path', { d: `M${cx} ${cy - 24}L${cx + 4} ${cy}L${cx} ${cy + 24}L${cx - 4} ${cy}Z`, fill: '#1F2A30' }),
        s('path', { d: `M${cx - 24} ${cy}L${cx} ${cy - 3}L${cx + 24} ${cy}L${cx} ${cy + 3}Z`, fill: 'none', stroke: '#1F2A30', 'stroke-width': 0.8 }),
        s('text', { x: cx, y: cy - 28, class: 'frame-ref', 'text-anchor': 'middle' }, 'N')));
      const sx = spot.x, sy = spot.y + 86;
      svg.append(s('g', { 'aria-hidden': 'true' },
        s('rect', { x: sx, y: sy - 4, width: SIZE * SQ3, height: 4, fill: '#1F2A30' }),
        s('rect', { x: sx + SIZE * SQ3, y: sy - 4, width: SIZE * SQ3, height: 4, fill: '#ECE5D4', stroke: '#1F2A30', 'stroke-width': 0.8 }),
        s('text', { x: sx, y: sy - 9, class: 'frame-ref' }, '1 HEX = 1 TOPIC')));
    }

    applyViewBox();
  }

  function drawTile(t, p, me) {
    const owner = t.owner;
    const g = s('g', { class: `tile${owner ? ' held' : ''}${selected === t.id ? ' selected' : ''}`, 'data-id': t.id, tabindex: 0, role: 'button',
      'aria-label': `${t.name}. ${owner ? `Held by ${owner.username}${t.fading ? ', fading' : ''}.` : 'Unclaimed.'} Your mastery ${Math.round(t.mine.mastery)} percent.${t.mine.due ? ` ${t.mine.due} due.` : ''}` });
    const pts = hexPoints(p.x, p.y, 0.96);
    let fill = '#D6CAB0';
    if (owner && !t.fading) fill = ink(owner.colour);
    else if (owner && t.fading) fill = `url(#hatch-${owner.colour})`;
    else if (!t.cards) fill = '#E2D8C3';
    g.append(s('polygon', { class: 'hex', points: pts, fill, 'fill-opacity': owner && !t.fading ? 0.9 : 1 }));
    // your survey progress: contour rings (only on tiles you don't hold outright)
    if (!(owner && !t.fading && owner.id === me.id)) {
      const rings = Math.floor(t.mine.mastery / 20);
      const ringColour = owner && !t.fading ? '#ECE5D4' : ink(me.colour);
      for (let i = 1; i <= Math.min(4, rings); i++) {
        g.append(s('polygon', { points: hexPoints(p.x, p.y, 0.96 - i * 0.17), fill: 'none', stroke: ringColour, 'stroke-width': 1, opacity: owner && !t.fading ? 0.55 : 0.85, 'pointer-events': 'none' }));
      }
    }
    if (t.raidable) g.append(s('polygon', { class: 'raid-ring', points: hexPoints(p.x, p.y, 0.86), stroke: ink(me.colour) }));
    // labels
    const lines = splitLabel(t.short || t.name);
    const held = owner && !t.fading;
    const textCls = held ? (owner.colour === 'ochre' ? 'tile-label on-ochre' : 'tile-label on-ink') : 'tile-label';
    const baseY = p.y + (owner ? 9 : 4) - (lines.length - 1) * 5.5;
    if (owner) {
      g.append(s('text', { x: p.x, y: p.y - 6, class: 'monogram', fill: held ? onInkText(owner.colour) : ink(owner.colour) }, owner.username[0].toUpperCase()));
    }
    const longest = Math.max(...lines.map((l) => l.length));
    const fs = Math.max(8, Math.min(11.5, 11.5 * 10.5 / Math.max(10.5, longest)));
    const txt = s('text', { x: p.x, y: baseY, class: textCls, style: `font-size:${fs.toFixed(1)}px` });
    if (!held && owner) txt.setAttribute('style', `font-size:${fs.toFixed(1)}px;paint-order:stroke;stroke:#ECE5D4;stroke-width:3px`);
    lines.forEach((ln, i) => txt.append(s('tspan', { x: p.x, dy: i ? 11 : 0 }, ln)));
    g.append(txt);
    if (t.hl) g.append(s('text', { x: p.x + SIZE * 0.55, y: p.y + SIZE * 0.62, class: 'frame-ref', 'text-anchor': 'middle', fill: held ? onInkText(owner.colour) : '#56636A', style: 'font-size:7px' }, 'HL'));
    // due pin on the top vertex
    if (t.mine.due) {
      g.append(s('circle', { cx: p.x, cy: p.y - SIZE * 0.96, r: 5.5, fill: '#ECE5D4', stroke: '#1F2A30', 'stroke-width': 1.4 }));
      g.append(s('circle', { cx: p.x, cy: p.y - SIZE * 0.96, r: 2, fill: '#1F2A30' }));
    }
    if (selected === t.id) {
      g.append(s('polygon', { class: 'hex-outline', points: hexPoints(p.x, p.y, 1.02) }));
      g.append(s('path', { d: `M${p.x - SIZE * 1.25} ${p.y}h${SIZE * 0.35}M${p.x + SIZE * 0.9} ${p.y}h${SIZE * 0.35}M${p.x} ${p.y - SIZE * 1.3}v${SIZE * 0.3}M${p.x} ${p.y + SIZE}v${SIZE * 0.3}`, stroke: '#1F2A30', 'stroke-width': 1.4, 'pointer-events': 'none' }));
    }
    return g;
  }

  // ---------- view box, pan & zoom ----------
  function fit() {
    const sh = sheetRect();
    const W = container.clientWidth || 360, H = container.clientHeight || 600;
    const scale = opts.cover ? Math.min(sh.w / W, sh.h / H) * 0.98 : Math.max(sh.w / W, sh.h / H) * 1.02;
    vb = { w: W * scale, h: H * scale };
    vb.x = sh.x + sh.w / 2 - vb.w / 2;
    vb.y = sh.y + sh.h / 2 - vb.h / 2;
    // Keep tile labels readable on small screens: never start below 0.78 px per map unit.
    const minScale = 0.7;
    if (!opts.cover && W / vb.w < minScale) {
      const k = (W / minScale) / vb.w;
      vb.w *= k; vb.h *= k;
      vb.x = sh.x + sh.w / 2 - vb.w / 2;
      vb.y = sh.y - 4;
    }
    applyViewBox();
  }
  function applyViewBox() {
    if (!vb) return;
    svg.setAttribute('viewBox', `${vb.x.toFixed(1)} ${vb.y.toFixed(1)} ${vb.w.toFixed(1)} ${vb.h.toFixed(1)}`);
  }
  function clampVb() {
    const sh = sheetRect();
    const maxW = Math.max(sh.w, sh.h * (vb.w / vb.h)) * 1.4;
    const minW = SIZE * 2 * 3;
    if (vb.w > maxW) { const k = maxW / vb.w; vb.x += (vb.w - maxW) / 2; vb.y += (vb.h - vb.h * k) / 2; vb.w = maxW; vb.h *= k; }
    if (vb.w < minW) { const k = minW / vb.w; vb.x -= (minW - vb.w) / 2; vb.y -= (vb.h * k - vb.h) / 2; vb.w = minW; vb.h *= k; }
    const padX = vb.w * 0.6, padY = vb.h * 0.6;
    vb.x = Math.min(Math.max(vb.x, sh.x - padX), sh.x + sh.w - vb.w + padX);
    vb.y = Math.min(Math.max(vb.y, sh.y - padY), sh.y + sh.h - vb.h + padY);
  }
  function zoomAt(k, mx, my, apply = true) {
    vb.x = mx - (mx - vb.x) * k; vb.y = my - (my - vb.y) * k; vb.w *= k; vb.h *= k;
    clampVb();
    if (apply) applyViewBox();
  }
  const toMap = (clientX, clientY) => {
    const r = svg.getBoundingClientRect();
    return { x: vb.x + ((clientX - r.left) / r.width) * vb.w, y: vb.y + ((clientY - r.top) / r.height) * vb.h };
  };

  const pointers = new Map();
  let moved = 0, pinch = null, downTarget = null;
  svg.addEventListener('pointerdown', (e) => {
    svg.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) { moved = 0; downTarget = e.target.closest?.('.tile'); }
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) };
    }
  });
  svg.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, cur);
    const r = svg.getBoundingClientRect();
    if (pointers.size === 1) {
      const dx = cur.x - prev.x, dy = cur.y - prev.y;
      moved += Math.abs(dx) + Math.abs(dy);
      vb.x -= dx * (vb.w / r.width); vb.y -= dy * (vb.h / r.height);
      clampVb(); applyViewBox();
    } else if (pointers.size === 2 && pinch) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = toMap((a.x + b.x) / 2, (a.y + b.y) / 2);
      zoomAt(pinch.d / d, mid.x, mid.y);
      pinch.d = d; moved += 20;
    }
  });
  const end = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0 && moved < 8) {
      const tile = downTarget || e.target.closest?.('.tile');
      select(tile ? Number(tile.dataset.id) : null, true);
    }
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); pinch = null; });
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const m = toMap(e.clientX, e.clientY);
    zoomAt(Math.exp(e.deltaY * 0.0015), m.x, m.y);
  }, { passive: false });
  svg.addEventListener('keydown', (e) => {
    const tile = e.target.closest?.('.tile');
    if (tile && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); select(Number(tile.dataset.id), true); }
  });

  function select(id, fromUser = false) {
    selected = id;
    draw();
    if (fromUser) opts.onSelect?.(id);
    if (id != null) svg.querySelector(`.tile[data-id="${id}"]`)?.focus({ preventScroll: true });
  }

  const ro = new ResizeObserver(() => {
    const nc = aspectBucket(container);
    if (nc !== cols) { cols = nc; L = layout(current.subject.id, current.subject.regions, current.tiles, cols); draw(); fit(); }
    else if (vb) {
      const W = container.clientWidth, H = container.clientHeight;
      const r = vb.w / vb.h, nr = W / Math.max(1, H);
      if (Math.abs(r - nr) > 0.01) { vb.h = vb.w / nr; applyViewBox(); }
    }
  });
  ro.observe(container);

  draw();
  fit();

  return {
    update(next) {
      const sameTiles = next.tiles.length === current.tiles.length && next.tiles.every((t, i) => t.id === current.tiles[i].id);
      current = next;
      if (!sameTiles) L = layout(next.subject.id, next.subject.regions, next.tiles, cols);
      draw();
    },
    select,
    fit,
    zoom(k) { zoomAt(k, vb.x + vb.w / 2, vb.y + vb.h / 2); },
    destroy() { ro.disconnect(); svg.remove(); },
  };
}

/** Static, non-interactive chart used behind the sign-in slip. */
export function drawPreview(container, subject, tiles) {
  const fake = { subject, tiles: tiles.map((t) => ({ ...t, owner: null, mine: { mastery: 0, due: 0 }, cards: 1 })), players: [] };
  const ctl = mountMap(container, fake, { me: { id: -1, colour: 'prussian' }, onSelect() {}, cover: true });
  return ctl;
}
