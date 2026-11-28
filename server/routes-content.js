import { db, tx, settings, now } from './db.js';
import { subjectRow, takes } from './routes.js';
import { extract } from './extract.js';
import { validCard, cardData, sourceText } from './seed.js';
import { generateCards, markMock, generateMock, assertQuota, aiInfo, QuotaError, AiUnavailable } from './ai.js';
import { logActivity, emit } from './game.js';
import { checkNumber, parseNumber } from './calc.js';

// ---------- tiny job queue (one AI job at a time keeps the 1 GB box calm) ----------
let chain = Promise.resolve();
const pendingFiles = new Map(); // materialId -> files for the AI (not stored in the DB)
function enqueue(fn) {
  chain = chain.then(fn).catch((e) => console.error('[job]', e));
  return chain;
}

async function runMaterial(id) {
  const m = db.prepare('SELECT * FROM materials WHERE id = ?').get(id);
  if (!m || m.status !== 'queued') return;
  db.prepare("UPDATE materials SET status = 'processing' WHERE id = ?").run(id);
  emit({ type: 'material', id, status: 'processing', userId: m.user_id });
  try {
    const subject = subjectRow(m.subject_id);
    const tiles = db.prepare('SELECT id, slug, name FROM tiles WHERE subject_id = ? AND retired = 0 ORDER BY sort').all(m.subject_id);
    const fixed = m.tile_id ? tiles.find((t) => t.id === m.tile_id) : null;
    const files = pendingFiles.get(id) || [];
    pendingFiles.delete(id);
    if (!files.length && (m.text || '').length < 80) throw new Error('The server restarted before this file was read. Upload it again.');
    const chars = m.chars || 0;
    const count = files.length && !chars ? 20 : Math.max(6, Math.min(40, Math.round(chars / 600)));
    const cards = await generateCards({ subject, tiles, fixedTile: fixed, title: m.title, text: m.text, files, count, userId: m.user_id });
    const bySlug = new Map(tiles.map((t) => [t.slug, t.id]));
    let made = 0;
    const t = now();
    tx(() => {
      for (const c of cards) {
        const clean = {
          type: c.type, prompt: c.prompt?.trim(), answer: String(c.answer ?? '').trim(),
          options: c.type === 'mcq' ? (c.options || []).map((o) => String(o).trim()) : undefined,
          points: c.type === 'short' ? c.points : undefined,
          marks: c.type === 'short' ? (c.marks || c.points?.length || 2) : undefined,
          unit: c.type === 'calc' ? c.unit : undefined,
          tolerance: c.type === 'calc' ? (c.tolerance || 0.01) : undefined,
        };
        if (clean.type === 'mcq' && !clean.options.includes(clean.answer)) {
          const i = clean.options.findIndex((o) => o.toLowerCase() === clean.answer.toLowerCase());
          if (i >= 0) clean.answer = clean.options[i];
        }
        const tileId = fixed ? fixed.id : bySlug.get(c.tile);
        if (!tileId || validCard(clean)) continue;
        db.prepare(`INSERT INTO cards(subject_id, tile_id, type, prompt, answer, data, explain, source, author_id, material_id, created_at, updated_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(m.subject_id, tileId, clean.type, clean.prompt, clean.answer, JSON.stringify(cardData(clean)),
            c.explain || null, `${m.title}${c.quote ? ` — “${c.quote.slice(0, 160)}”` : ''}`, m.user_id, id, t, t);
        made++;
      }
      db.prepare("UPDATE materials SET status = 'done', cards_made = ? WHERE id = ?").run(made, id);
    });
    const who = db.prepare('SELECT username FROM users WHERE id = ?').get(m.user_id)?.username || 'Someone';
    if (made) {
      logActivity({ kind: 'cards', userId: m.user_id, subjectId: m.subject_id, tileId: fixed?.id || null,
        text: `${who} added ${made} cards to ${subject.short} from “${m.title}”` });
      emit({ type: 'map', subjectId: m.subject_id });
    }
    emit({ type: 'material', id, status: 'done', made, userId: m.user_id });
  } catch (e) {
    console.error('[material]', id, e);
    db.prepare("UPDATE materials SET status = 'error', error = ? WHERE id = ?").run(String(e.message || e).slice(0, 300), id);
    emit({ type: 'material', id, status: 'error', userId: m.user_id });
  }
}

export function resumeJobs() {
  for (const m of db.prepare("SELECT id FROM materials WHERE status IN ('queued','processing')").all()) {
    db.prepare("UPDATE materials SET status = 'queued' WHERE id = ?").run(m.id);
    enqueue(() => runMaterial(m.id));
  }
  for (const a of db.prepare("SELECT id FROM mock_attempts WHERE status = 'marking'").all()) enqueue(() => runMarking(a.id));
}

// ---------- mocks ----------
function paperFor(mock) {
  const p = JSON.parse(mock.data);
  return p;
}
function stripPaper(p) {
  return {
    id: p.id, title: p.title, minutes: p.minutes, total: p.total, instructions: p.instructions,
    sections: p.sections.map((s) => ({
      title: s.title,
      cases: s.cases.map((c) => ({ title: c.title, text: c.text, questions: c.questions.map((q) => ({ id: q.id, prompt: q.prompt, marks: q.marks, type: q.type, unit: q.unit || '' })) })),
    })),
  };
}
const allQuestions = (p) => p.sections.flatMap((s) => s.cases.flatMap((c) => c.questions));

function tileNames(subjectId) {
  return new Map(db.prepare('SELECT slug, name, short FROM tiles WHERE subject_id = ?').all(subjectId).map((t) => [t.slug, t]));
}

function buildResult(p, perQ, overall, subjectId, selfMarked = false) {
  const names = tileNames(subjectId);
  const byTile = new Map();
  let score = 0;
  const questions = allQuestions(p).map((q) => {
    const r = perQ[q.id] || { score: 0, feedback: '' };
    const s = Math.max(0, Math.min(q.marks, Number(r.score) || 0));
    score += s;
    const k = q.tile || 'other';
    const agg = byTile.get(k) || { tile: k, name: names.get(k)?.name || k, short: names.get(k)?.short || k, score: 0, marks: 0 };
    agg.score += s; agg.marks += q.marks; byTile.set(k, agg);
    return { id: q.id, tile: q.tile, marks: q.marks, score: s, feedback: r.feedback || '', markscheme: q.markscheme || [], model: q.model || '', answer: q.answer || '' };
  });
  const total = allQuestions(p).reduce((a, q) => a + q.marks, 0);
  return { score: Math.round(score * 10) / 10, total, pct: Math.round((score / total) * 100), questions, topics: [...byTile.values()].sort((a, b) => a.score / a.marks - b.score / b.marks), overall: overall || '', selfMarked };
}

async function runMarking(attemptId) {
  const a = db.prepare('SELECT * FROM mock_attempts WHERE id = ?').get(attemptId);
  if (!a || a.status !== 'marking') return;
  const mock = db.prepare('SELECT * FROM mocks WHERE id = ?').get(a.mock_id);
  const p = paperFor(mock);
  const answers = JSON.parse(a.answers || '{}');
  const subject = subjectRow(mock.subject_id);
  try {
    const out = await markMock({ subject, paper: p, answers, source: sourceText(mock.subject_id, 100000), userId: a.user_id });
    const perQ = {};
    for (const q of out.questions || []) perQ[q.id] = q;
    // Calculations: trust an exact final answer even if the AI was stingy.
    for (const q of allQuestions(p)) {
      if (q.type === 'calc' && q.answer && answers[q.id]) {
        // Candidate final answers: standard form first ("8.00 × 10^13"), then plain numbers; check the last few.
        const text = String(answers[q.id]);
        const cands = text.match(/-?\d[\d,]*\.?\d*\s*(?:[x×*·]\s*10\s*\^\s*\(?-?\d+\)?|e-?\d+)|-?\d[\d,]*\.?\d*/gi) || [];
        const target = parseNumber(q.answer);
        const tol = Math.max(0.01, Math.abs(target) * 0.005);
        if (cands.slice(-3).some((c) => checkNumber(c.replace(/\s+/g, ''), target, tol))) {
          perQ[q.id] = { ...(perQ[q.id] || {}), score: Math.max(Number(perQ[q.id]?.score) || 0, q.marks), feedback: perQ[q.id]?.feedback || 'Correct final answer.' };
        }
      }
    }
    const result = buildResult(p, perQ, out.overall, mock.subject_id);
    db.prepare("UPDATE mock_attempts SET status = 'marked', result = ? WHERE id = ?").run(JSON.stringify(result), attemptId);
    const who = db.prepare('SELECT username FROM users WHERE id = ?').get(a.user_id)?.username;
    logActivity({ kind: 'mock', userId: a.user_id, subjectId: mock.subject_id, text: `${who} scored ${result.score}/${result.total} on ${subject.short} ${mock.title}` });
  } catch (e) {
    console.error('[marking]', attemptId, e);
    db.prepare("UPDATE mock_attempts SET status = 'self', result = ? WHERE id = ?")
      .run(JSON.stringify({ error: 'AI marking failed, so mark it yourself against the markscheme.' }), attemptId);
  }
  emit({ type: 'attempt', id: attemptId, userId: a.user_id });
}

export function registerContent(app) {
  const auth = async (req, reply) => { if (!req.user) return reply.code(401).send({ error: 'Sign in first.' }); };
  const canSee = (req, reply, subjectId) => {
    if (!subjectRow(subjectId)) { reply.code(404).send({ error: 'No such subject.' }); return false; }
    return true;
  };

  // ---------- materials ----------
  app.post('/api/materials', { preHandler: auth }, async (req, reply) => {
    const cfg = settings();
    let fields = {}, filename = null, buf = null;
    if (req.isMultipart()) {
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          filename = part.filename;
          buf = await part.toBuffer();
        } else fields[part.fieldname] = part.value;
      }
    } else fields = req.body || {};
    const subjectId = String(fields.subjectId || '');
    if (!canSee(req, reply, subjectId)) return;
    if (!takes(req.user.id, subjectId) && !req.user.is_admin) return reply.code(403).send({ error: 'Add this subject to your list first.' });
    const tileId = fields.tileId ? Number(fields.tileId) : null;
    if (tileId && !db.prepare('SELECT 1 FROM tiles WHERE id = ? AND subject_id = ?').get(tileId, subjectId)) return reply.code(400).send({ error: 'Unknown tile.' });
    try { assertQuota(req.user.id, 'generate', !!req.user.is_admin); } catch (e) {
      return reply.code(e instanceof QuotaError ? 429 : 503).send({ error: e.message });
    }
    let text = '', files = [], kind = 'paste';
    if (buf) {
      try { ({ text, files, kind } = await extract(filename, buf)); } catch (e) { return reply.code(400).send({ error: e.message }); }
    } else {
      text = String(fields.text || '');
    }
    text = text.replace(/\u0000/g, '').trim();
    if (!files.length && text.length < 80) return reply.code(400).send({ error: 'That is too short to make cards from. Paste at least a paragraph.' });
    if (text.length > cfg.maxMaterialChars) return reply.code(413).send({ error: `That is ${text.length.toLocaleString()} characters; the limit is ${cfg.maxMaterialChars.toLocaleString()}. Split it into parts (e.g. one unit at a time).` });
    const title = String(fields.title || filename || text.split('\n')[0] || 'Notes').slice(0, 120).trim() || 'Notes';
    const info = db.prepare(`INSERT INTO materials(subject_id, tile_id, user_id, title, kind, filename, text, chars, status, created_at)
        VALUES(?,?,?,?,?,?,?,?, 'queued', ?)`).run(subjectId, tileId, req.user.id, title, kind, filename, text, text.length, now());
    const id = Number(info.lastInsertRowid);
    if (files.length) pendingFiles.set(id, files);
    enqueue(() => runMaterial(id));
    return { id, status: 'queued', kind, chars: text.length };
  });

  app.get('/api/materials', { preHandler: auth }, async (req) => {
    const subject = String(req.query.subject || '');
    return db.prepare(`SELECT m.id, m.subject_id, m.tile_id, m.title, m.kind, m.chars, m.status, m.cards_made, m.error, m.created_at,
        u.username, u.colour, t.name AS tile_name FROM materials m LEFT JOIN users u ON u.id = m.user_id
        LEFT JOIN tiles t ON t.id = m.tile_id WHERE m.subject_id = ? ORDER BY m.created_at DESC LIMIT 50`).all(subject);
  });

  app.get('/api/materials/:id', { preHandler: auth }, async (req, reply) => {
    const m = db.prepare('SELECT id, status, cards_made, error, title FROM materials WHERE id = ?').get(Number(req.params.id));
    if (!m) return reply.code(404).send({ error: 'Not found.' });
    return m;
  });

  // ---------- card bank ----------
  app.get('/api/subjects/:id/cards', { preHandler: auth }, async (req, reply) => {
    if (!canSee(req, reply, req.params.id)) return;
    const tile = req.query.tile ? Number(req.query.tile) : null;
    const rows = db.prepare(`SELECT c.id, c.tile_id, c.type, c.prompt, c.answer, c.data, c.explain, c.source, c.status, c.author_id, c.created_at,
        u.username AS author, u.colour AS author_colour,
        (SELECT COUNT(*) FROM reports r WHERE r.card_id = c.id AND r.resolved = 0) AS reports,
        (SELECT 1 FROM reports r WHERE r.card_id = c.id AND r.user_id = ?) AS reported_by_me
        FROM cards c LEFT JOIN users u ON u.id = c.author_id
        WHERE c.subject_id = ? ${tile ? 'AND c.tile_id = ?' : ''} AND c.status != 'deleted'
        ORDER BY c.tile_id, c.created_at`).all(...[req.user.id, req.params.id, ...(tile ? [tile] : [])]);
    return rows.map((r) => {
      const d = JSON.parse(r.data || '{}');
      return { ...r, data: undefined, options: d.options, points: d.points, marks: d.marks, unit: d.unit, gen: d.gen,
        mine: r.author_id === req.user.id, reportedByMe: !!r.reported_by_me };
    });
  });

  app.post('/api/cards/:id/report', { preHandler: auth }, async (req, reply) => {
    const id = Number(req.params.id);
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(id);
    if (!card) return reply.code(404).send({ error: 'Card not found.' });
    const reason = String(req.body?.reason || '').slice(0, 500);
    db.prepare(`INSERT INTO reports(card_id, user_id, reason, at) VALUES(?,?,?,?)
        ON CONFLICT(card_id, user_id) DO UPDATE SET reason = excluded.reason, at = excluded.at, resolved = 0`).run(id, req.user.id, reason, now());
    const open = db.prepare('SELECT COUNT(*) AS n FROM reports WHERE card_id = ? AND resolved = 0').get(id).n;
    let hidden = false;
    if (open >= settings().reportsToHide && card.status === 'active') {
      db.prepare("UPDATE cards SET status = 'hidden' WHERE id = ?").run(id);
      hidden = true;
    }
    return { ok: true, reports: open, hidden };
  });

  app.put('/api/cards/:id', { preHandler: auth }, async (req, reply) => {
    const id = Number(req.params.id);
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(id);
    if (!card) return reply.code(404).send({ error: 'Card not found.' });
    if (card.author_id !== req.user.id && !req.user.is_admin) return reply.code(403).send({ error: 'Only the author or an admin can edit this card.' });
    const b = req.body || {};
    const d = JSON.parse(card.data || '{}');
    const next = { type: card.type, prompt: String(b.prompt ?? card.prompt), answer: String(b.answer ?? card.answer), ...d };
    if (Array.isArray(b.options)) next.options = b.options.map(String);
    if (Array.isArray(b.points)) next.points = b.points.map(String);
    const err = validCard(next);
    if (err) return reply.code(400).send({ error: err });
    db.prepare('UPDATE cards SET prompt = ?, answer = ?, data = ?, explain = ?, updated_at = ? WHERE id = ?')
      .run(next.prompt, next.answer, JSON.stringify(cardData(next)), String(b.explain ?? card.explain ?? ''), now(), id);
    if (req.user.is_admin && card.status === 'hidden' && b.restore) {
      db.prepare("UPDATE cards SET status = 'active' WHERE id = ?").run(id);
      db.prepare('UPDATE reports SET resolved = 1 WHERE card_id = ?').run(id);
    }
    return { ok: true };
  });

  app.delete('/api/cards/:id', { preHandler: auth }, async (req, reply) => {
    const id = Number(req.params.id);
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(id);
    if (!card) return reply.code(404).send({ error: 'Card not found.' });
    if (card.author_id !== req.user.id && !req.user.is_admin) return reply.code(403).send({ error: 'Only the author or an admin can delete this card.' });
    // Seed cards are soft-deleted so a reseed doesn't bring them back.
    if (card.seed_id) db.prepare("UPDATE cards SET status = 'deleted' WHERE id = ?").run(id);
    else db.prepare('DELETE FROM cards WHERE id = ?').run(id);
    db.prepare('UPDATE reports SET resolved = 1 WHERE card_id = ?').run(id);
    emit({ type: 'map', subjectId: card.subject_id });
    return { ok: true };
  });

  // ---------- mocks ----------
  app.get('/api/subjects/:id/mocks', { preHandler: auth }, async (req, reply) => {
    if (!canSee(req, reply, req.params.id)) return;
    const mocks = db.prepare(`SELECT m.id, m.title, m.origin, m.created_at, m.data, u.username AS creator FROM mocks m
        LEFT JOIN users u ON u.id = m.created_by WHERE m.subject_id = ? ORDER BY m.origin = 'seed' DESC, m.created_at`).all(req.params.id);
    const attempts = db.prepare(`SELECT a.id, a.mock_id, a.status, a.started_at, a.deadline, a.submitted_at, a.result FROM mock_attempts a
        JOIN mocks m ON m.id = a.mock_id WHERE a.user_id = ? AND m.subject_id = ? ORDER BY a.started_at DESC`).all(req.user.id, req.params.id);
    const best = db.prepare(`SELECT a.mock_id, u.username, u.colour, a.result FROM mock_attempts a JOIN users u ON u.id = a.user_id
        JOIN mocks m ON m.id = a.mock_id WHERE m.subject_id = ? AND a.status IN ('marked','selfmarked')`).all(req.params.id);
    return {
      papers: mocks.map((m) => { const p = JSON.parse(m.data); return { id: m.id, title: m.title, origin: m.origin, creator: m.creator, minutes: p.minutes, total: p.total, questions: allQuestions(p).length }; }),
      attempts: attempts.map((a) => { const r = a.result ? JSON.parse(a.result) : null; return { id: a.id, mockId: a.mock_id, status: a.status, startedAt: a.started_at, deadline: a.deadline, submittedAt: a.submitted_at, score: r?.score, total: r?.total, pct: r?.pct }; }),
      scores: best.map((b) => { const r = JSON.parse(b.result || '{}'); return { mockId: b.mock_id, username: b.username, colour: b.colour, score: r.score, total: r.total }; }),
      ai: aiInfo().enabled,
    };
  });

  app.post('/api/mocks/:id/start', { preHandler: auth }, async (req, reply) => {
    const mock = db.prepare('SELECT * FROM mocks WHERE id = ?').get(req.params.id);
    if (!mock) return reply.code(404).send({ error: 'No such paper.' });
    const active = db.prepare("SELECT id FROM mock_attempts WHERE mock_id = ? AND user_id = ? AND status = 'active'").get(mock.id, req.user.id);
    if (active) return { attemptId: active.id };
    const p = paperFor(mock);
    const t = now();
    const info = db.prepare('INSERT INTO mock_attempts(mock_id, user_id, started_at, deadline) VALUES(?,?,?,?)')
      .run(mock.id, req.user.id, t, t + (p.minutes || 60) * 60000);
    return { attemptId: Number(info.lastInsertRowid) };
  });

  const attemptFor = (req) => db.prepare('SELECT * FROM mock_attempts WHERE id = ? AND user_id = ?').get(Number(req.params.id), req.user.id);

  app.get('/api/attempts/:id', { preHandler: auth }, async (req, reply) => {
    const a = attemptFor(req);
    if (!a) return reply.code(404).send({ error: 'Not found.' });
    const mock = db.prepare('SELECT * FROM mocks WHERE id = ?').get(a.mock_id);
    const p = paperFor(mock);
    const done = !['active'].includes(a.status);
    return {
      id: a.id, status: a.status, startedAt: a.started_at, deadline: a.deadline, submittedAt: a.submitted_at, now: now(),
      subjectId: mock.subject_id, paper: stripPaper(p), answers: JSON.parse(a.answers || '{}'),
      result: a.result ? JSON.parse(a.result) : null,
      markscheme: done && (a.status === 'self' || a.status === 'selfmarked' || a.status === 'marked')
        ? Object.fromEntries(allQuestions(p).map((q) => [q.id, { markscheme: q.markscheme || [], model: q.model || '', answer: q.answer || '', tile: q.tile }]))
        : null,
    };
  });

  app.put('/api/attempts/:id', { preHandler: auth }, async (req, reply) => {
    const a = attemptFor(req);
    if (!a) return reply.code(404).send({ error: 'Not found.' });
    if (a.status !== 'active') return reply.code(409).send({ error: 'Already submitted.' });
    const answers = req.body?.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
    const clean = {};
    for (const [k, v] of Object.entries(answers)) clean[String(k).slice(0, 10)] = String(v).slice(0, 12000);
    // Allow a 2-minute grace period after the clock for the last autosave.
    if (now() > a.deadline + 120000) return reply.code(409).send({ error: 'Time is up.' });
    db.prepare('UPDATE mock_attempts SET answers = ? WHERE id = ?').run(JSON.stringify(clean), a.id);
    return { ok: true, savedAt: now() };
  });

  app.post('/api/attempts/:id/submit', { preHandler: auth }, async (req, reply) => {
    const a = attemptFor(req);
    if (!a) return reply.code(404).send({ error: 'Not found.' });
    if (a.status !== 'active') return { status: a.status };
    if (req.body?.answers && now() <= a.deadline + 120000) {
      const clean = {};
      for (const [k, v] of Object.entries(req.body.answers)) clean[String(k).slice(0, 10)] = String(v).slice(0, 12000);
      db.prepare('UPDATE mock_attempts SET answers = ? WHERE id = ?').run(JSON.stringify(clean), a.id);
    }
    let status = 'marking';
    try { assertQuota(req.user.id, 'mockmark', !!req.user.is_admin); } catch (e) { status = 'self'; }
    db.prepare('UPDATE mock_attempts SET status = ?, submitted_at = ? WHERE id = ?').run(status, now(), a.id);
    if (status === 'marking') enqueue(() => runMarking(a.id));
    return { status };
  });

  app.post('/api/attempts/:id/selfmark', { preHandler: auth }, async (req, reply) => {
    const a = attemptFor(req);
    if (!a) return reply.code(404).send({ error: 'Not found.' });
    if (!['self', 'selfmarked'].includes(a.status)) return reply.code(409).send({ error: 'This paper is not waiting for self-marking.' });
    const mock = db.prepare('SELECT * FROM mocks WHERE id = ?').get(a.mock_id);
    const p = paperFor(mock);
    const scores = req.body?.scores || {};
    const perQ = {};
    for (const q of allQuestions(p)) perQ[q.id] = { score: Number(scores[q.id]) || 0, feedback: '' };
    const result = buildResult(p, perQ, '', mock.subject_id, true);
    db.prepare("UPDATE mock_attempts SET status = 'selfmarked', result = ? WHERE id = ?").run(JSON.stringify(result), a.id);
    return { ok: true, result };
  });

  app.post('/api/subjects/:id/mocks/generate', { preHandler: auth }, async (req, reply) => {
    const subject = subjectRow(req.params.id);
    if (!subject) return reply.code(404).send({ error: 'No such subject.' });
    try { assertQuota(req.user.id, 'mockgen', !!req.user.is_admin); } catch (e) {
      return reply.code(e instanceof QuotaError ? 429 : 503).send({ error: e.message });
    }
    const tiles = db.prepare('SELECT slug, name FROM tiles WHERE subject_id = ? AND retired = 0 ORDER BY sort').all(subject.id);
    const sample = db.prepare(`SELECT prompt, data FROM cards WHERE subject_id = ? AND status = 'active' AND type = 'short' ORDER BY RANDOM() LIMIT 12`).all(subject.id)
      .map((c) => `- ${c.prompt} [${JSON.parse(c.data).marks || 2}]`).join('\n');
    const minutes = subject.paper?.minutes || 60, total = subject.paper?.marks || 40;
    const userId = req.user.id;
    const id = `${subject.id}-ai-${Date.now().toString(36)}`;
    enqueue(async () => {
      try {
        const out = await generateMock({ subject, tiles, minutes, total, examples: sample, source: sourceText(subject.id, 60000), userId });
        const slugs = new Set(tiles.map((t) => t.slug));
        const qs = out.cases.flatMap((c) => c.questions);
        for (const q of qs) if (!slugs.has(q.tile)) q.tile = tiles[0]?.slug;
        const sum = qs.reduce((a, q) => a + (q.marks || 0), 0);
        const paper = { id, title: out.title || 'AI practice paper', minutes, total: sum, instructions: 'Answer all questions. Show working for calculations.', sections: [{ title: 'Paper', cases: out.cases }] };
        db.prepare("INSERT INTO mocks(id, subject_id, title, data, origin, created_by, created_at) VALUES(?,?,?,?, 'ai', ?, ?)")
          .run(id, subject.id, paper.title, JSON.stringify(paper), userId, now());
        const who = db.prepare('SELECT username FROM users WHERE id = ?').get(userId)?.username;
        logActivity({ kind: 'mockgen', userId, subjectId: subject.id, text: `${who} drew up a new ${subject.short} practice paper` });
        emit({ type: 'mocks', subjectId: subject.id });
      } catch (e) {
        console.error('[mockgen]', e);
        emit({ type: 'mockgen-error', userId, subjectId: subject.id, error: String(e.message || e).slice(0, 200) });
      }
    });
    return { queued: true, id };
  });
}
