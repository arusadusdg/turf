import fs from 'node:fs';
import path from 'node:path';
import { db, tx, now } from './db.js';

const CONTENT = process.env.TURF_CONTENT || path.resolve('content');

function readJsonDir(dir) {
  const full = path.join(CONTENT, dir);
  if (!fs.existsSync(full)) return [];
  return fs.readdirSync(full).filter((f) => f.endsWith('.json')).sort().map((f) => {
    try {
      return { file: f, data: JSON.parse(fs.readFileSync(path.join(full, f), 'utf8')) };
    } catch (e) {
      console.error(`[seed] could not parse ${dir}/${f}: ${e.message}`);
      return null;
    }
  }).filter(Boolean);
}

export function cardData(c) {
  const d = {};
  if (c.options) d.options = c.options;
  if (c.points) d.points = c.points;
  if (c.marks != null) d.marks = c.marks;
  if (c.unit != null) d.unit = c.unit;
  if (c.tolerance != null) d.tolerance = c.tolerance;
  if (c.gen) d.gen = c.gen;
  return d;
}

export function validCard(c) {
  if (!c || typeof c !== 'object') return 'not an object';
  if (!['flash', 'mcq', 'short', 'calc'].includes(c.type)) return 'bad type';
  if (!c.gen && (!c.prompt || typeof c.prompt !== 'string')) return 'no prompt';
  if (!c.gen && (c.answer == null || String(c.answer).trim() === '')) return 'no answer';
  if (c.type === 'mcq') {
    if (!Array.isArray(c.options) || c.options.length < 3) return 'mcq needs options';
    if (!c.options.includes(c.answer)) return 'mcq answer not in options';
  }
  if (c.type === 'calc' && !c.gen && !Number.isFinite(Number(String(c.answer).replace(/,/g, '')))) return 'calc answer not numeric';
  return null;
}

export function seedAll() {
  const t = now();
  const subjects = readJsonDir('subjects');
  let nCards = 0, nMocks = 0;
  tx(() => {
    subjects.forEach(({ data: s }, i) => {
      db.prepare(`INSERT INTO subjects(id, name, short, exam_at, paper, regions, sort) VALUES(?,?,?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET name=excluded.name, short=excluded.short, exam_at=excluded.exam_at,
          paper=excluded.paper, regions=excluded.regions, sort=excluded.sort`)
        .run(s.id, s.name, s.short, s.exam ? Date.parse(s.exam) : null, JSON.stringify(s.paper || {}),
          JSON.stringify(s.regions || []), s.sort ?? i);
      const slugs = new Set();
      (s.tiles || []).forEach((tl, j) => {
        slugs.add(tl.id);
        db.prepare(`INSERT INTO tiles(subject_id, slug, region, name, short, hl, sort, retired) VALUES(?,?,?,?,?,?,?,0)
            ON CONFLICT(subject_id, slug) DO UPDATE SET region=excluded.region, name=excluded.name,
            short=excluded.short, hl=excluded.hl, sort=excluded.sort, retired=0`)
          .run(s.id, tl.id, tl.region, tl.name, tl.short || tl.name, tl.hl ? 1 : 0, j);
      });
      for (const row of db.prepare('SELECT id, slug FROM tiles WHERE subject_id = ?').all(s.id)) {
        if (!slugs.has(row.slug)) db.prepare('UPDATE tiles SET retired = 1 WHERE id = ?').run(row.id);
      }
    });

    const present = new Map(); // subjectId -> Set of seed ids in the files
    for (const { file, data } of readJsonDir('seed')) {
      if (!present.has(data.subject)) present.set(data.subject, new Set());
      for (const c of data.cards || []) if (c?.id) present.get(data.subject).add(c.id);
      const subjectId = data.subject;
      const tileIds = new Map(db.prepare('SELECT slug, id FROM tiles WHERE subject_id = ?').all(subjectId).map((r) => [r.slug, r.id]));
      for (const c of data.cards || []) {
        const err = validCard(c);
        const tileId = tileIds.get(c.tile);
        if (err || !tileId || !c.id) {
          console.error(`[seed] skip ${file}:${c?.id}: ${err || (!c.id ? 'no id' : 'unknown tile ' + c.tile)}`);
          continue;
        }
        db.prepare(`INSERT INTO cards(seed_id, subject_id, tile_id, type, prompt, answer, data, explain, source, created_at, updated_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(seed_id) DO UPDATE SET tile_id=excluded.tile_id, type=excluded.type, prompt=excluded.prompt,
            answer=excluded.answer, data=excluded.data, explain=excluded.explain, source=excluded.source,
            updated_at=excluded.updated_at
            WHERE cards.prompt IS NOT excluded.prompt OR cards.answer IS NOT excluded.answer OR cards.data IS NOT excluded.data
              OR cards.explain IS NOT excluded.explain OR cards.tile_id IS NOT excluded.tile_id`)
          .run(c.id, subjectId, tileId, c.type, c.prompt || `[${c.gen}]`, String(c.answer ?? ''),
            JSON.stringify(cardData(c)), c.explain || null, c.source || null, t, t);
        nCards++;
      }
    }

    // Seed cards removed from the content files are retired in the database too.
    for (const [subjectId, ids] of present) {
      for (const row of db.prepare("SELECT id, seed_id FROM cards WHERE subject_id = ? AND seed_id IS NOT NULL AND status != 'deleted'").all(subjectId)) {
        if (!ids.has(row.seed_id)) db.prepare("UPDATE cards SET status = 'deleted' WHERE id = ?").run(row.id);
      }
    }

    for (const { data } of readJsonDir('mocks')) {
      for (const p of data.papers || []) {
        db.prepare(`INSERT INTO mocks(id, subject_id, title, data, origin, created_at) VALUES(?,?,?,?, 'seed', ?)
            ON CONFLICT(id) DO UPDATE SET title=excluded.title, data=excluded.data`)
          .run(p.id, data.subject, p.title, JSON.stringify(p), t);
        nMocks++;
      }
    }
  });
  console.log(`[seed] ${subjects.length} subjects, ${nCards} seed cards, ${nMocks} mock papers`);
}

/** Source text for a subject: extracted teacher files and notes in content/text/<subject>/. */
export function sourceText(subjectId, maxChars = 120000) {
  const dir = path.join(CONTENT, 'text', subjectId);
  const parts = [];
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).sort()) {
      if (!/\.(md|txt)$/.test(f)) continue;
      parts.push(`### ${f.replace(/\.(md|txt)$/, '')}\n${fs.readFileSync(path.join(dir, f), 'utf8')}`);
    }
  }
  const test = path.join(CONTENT, 'tests', `${subjectId}.md`);
  if (fs.existsSync(test)) parts.unshift(`### Test instructions\n${fs.readFileSync(test, 'utf8')}`);
  let text = parts.join('\n\n');
  if (text.length > maxChars) text = text.slice(0, maxChars);
  return text;
}
