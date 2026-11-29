import crypto from 'node:crypto';
import { db, tx, settings, now } from './db.js';
import { schedule } from './fsrs.js';
import {
  COLOURS, subjectMastery, tileMastery, settleTile, recordAnswer, liveStreak, leaderboard,
  logActivity, onEvent, dayOf, addDays, cardValue, POINTS_PER_TILE, POINTS_PER_STREAK_DAY,
} from './game.js';
import { generate as genCalc, checkNumber } from './calc.js';
import { aiInfo, gradeShort, quota, assertQuota, QuotaError, AiUnavailable } from './ai.js';
import { publicUser } from './auth.js';

const HOUR = 3600000, DAY = 86400000;
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

export function subjectRow(id) {
  const s = db.prepare('SELECT * FROM subjects WHERE id = ?').get(id);
  if (!s) return null;
  return { id: s.id, name: s.name, short: s.short, examAt: s.exam_at, paper: JSON.parse(s.paper || '{}'), regions: JSON.parse(s.regions || '[]') };
}
export const mySubjects = (userId) => db.prepare(`SELECT s.id FROM user_subjects us JOIN subjects s ON s.id = us.subject_id
    WHERE us.user_id = ? ORDER BY s.exam_at, s.sort`).all(userId).map((r) => r.id);
export const takes = (userId, subjectId) => !!db.prepare('SELECT 1 FROM user_subjects WHERE user_id = ? AND subject_id = ?').get(userId, subjectId);

function usersById() {
  return new Map(db.prepare('SELECT id, username, colour FROM users').all().map((u) => [u.id, u]));
}

// ---------- map ----------
export function buildMap(subjectId, me, t = now()) {
  const cfg = settings();
  const subject = subjectRow(subjectId);
  const tiles = db.prepare('SELECT * FROM tiles WHERE subject_id = ? AND retired = 0 ORDER BY sort').all(subjectId);
  const mastery = subjectMastery(subjectId, t);
  const owners = new Map(db.prepare(`SELECT o.tile_id, o.user_id, o.since FROM ownership o JOIN tiles t ON t.id = o.tile_id
      WHERE t.subject_id = ?`).all(subjectId).map((o) => [o.tile_id, o]));
  const users = usersById();
  const takers = db.prepare('SELECT user_id FROM user_subjects WHERE subject_id = ?').all(subjectId).map((r) => r.user_id);
  const out = tiles.map((tl) => {
    const m = mastery.get(tl.id) || { cards: 0, users: new Map() };
    const mine = m.users.get(me.id) || { mastery: 0, due: 0, seen: 0 };
    const own = owners.get(tl.id);
    let owner = null, fading = false, raidable = false;
    if (own && users.has(own.user_id)) {
      const om = m.users.get(own.user_id)?.mastery || 0;
      const u = users.get(own.user_id);
      owner = { id: u.id, username: u.username, colour: u.colour, mastery: om, since: own.since };
      fading = om < cfg.claimThreshold;
      raidable = own.user_id !== me.id && mine.mastery >= cfg.claimThreshold && mine.mastery >= om + cfg.stealMargin;
    }
    const rivals = [...m.users.entries()]
      .filter(([uid]) => users.has(uid) && takers.includes(uid))
      .map(([uid, v]) => ({ id: uid, username: users.get(uid).username, colour: users.get(uid).colour, mastery: v.mastery }))
      .sort((a, b) => b.mastery - a.mastery);
    return {
      id: tl.id, slug: tl.slug, name: tl.name, short: tl.short, region: tl.region, hl: !!tl.hl, cards: m.cards,
      owner, fading, raidable, claimable: !owner && mine.mastery >= cfg.claimThreshold,
      mine: { mastery: mine.mastery, due: mine.due, seen: mine.seen, unseen: Math.max(0, m.cards - mine.seen) },
      rivals,
    };
  });
  const players = takers.filter((id) => users.has(id)).map((id) => {
    const u = users.get(id);
    return { id, username: u.username, colour: u.colour, tiles: out.filter((x) => x.owner?.id === id).length };
  }).sort((a, b) => b.tiles - a.tiles);
  return { subject, tiles: out, players, threshold: cfg.claimThreshold, at: t };
}

// ---------- card presentation ----------
function present(card, inst) {
  const d = JSON.parse(card.data || '{}');
  const base = { id: card.id, type: card.type, tileId: card.tile_id, source: card.source, authorId: card.author_id };
  if (card.type === 'flash') return { ...base, prompt: card.prompt, back: card.answer, explain: card.explain };
  if (card.type === 'mcq') return { ...base, prompt: card.prompt, options: inst?.options || shuffle([...(d.options || [])]) };
  if (card.type === 'calc') {
    if (inst?.gen) return { ...base, prompt: inst.gen.prompt, unit: inst.gen.unit };
    return { ...base, prompt: card.prompt, unit: d.unit || '' };
  }
  return { ...base, prompt: card.prompt, marks: d.marks || d.points?.length || 2 };
}

function pickCards(userId, subjectId, { tileId, mode }, n) {
  const t = now();
  const where = tileId ? 'c.tile_id = ?' : 'c.subject_id = ?';
  const rows = db.prepare(`SELECT c.*, r.stability, r.last, r.due, r.last_grade, r.reps FROM cards c
      JOIN tiles tl ON tl.id = c.tile_id AND tl.retired = 0
      LEFT JOIN reviews r ON r.card_id = c.id AND r.user_id = ?
      WHERE ${where} AND c.status = 'active'`).all(userId, tileId || subjectId);
  const due = rows.filter((r) => r.due != null && r.due <= t).sort((a, b) => a.due - b.due);
  const fresh = shuffle(rows.filter((r) => r.due == null));
  // New cards: recognition before recall, so flash and mcq come before short and calc.
  const order = { flash: 0, mcq: 1, calc: 2, short: 3 };
  fresh.sort((a, b) => (order[a.type] - order[b.type]) * 0.5 + (Math.random() - 0.5) * 3);
  const rest = rows.filter((r) => r.due != null && r.due > t)
    .sort((a, b) => cardValue(a, t) - cardValue(b, t));
  let picked;
  if (mode === 'due') picked = [...due, ...fresh, ...rest];
  else picked = [...due.slice(0, Math.ceil(n * 0.6)), ...fresh, ...due.slice(Math.ceil(n * 0.6)), ...rest];
  const seen = new Set();
  picked = picked.filter((c) => !seen.has(c.id) && seen.add(c.id)).slice(0, n);
  // Interleave so two short-answer cards don't sit together.
  return picked;
}

function gradeFor(type, outcome) {
  if (type === 'flash') return outcome.grade;
  if (type === 'short') return outcome.ratio >= 0.75 ? 3 : outcome.ratio >= 0.4 ? 2 : 1;
  return outcome.correct ? 3 : 1;
}

export function registerRoutes(app) {
  const auth = async (req, reply) => { if (!req.user) return reply.code(401).send({ error: 'Sign in first.' }); };

  app.get('/api/public/info', async () => {
    const subjects = db.prepare('SELECT id, name, short, exam_at FROM subjects ORDER BY exam_at, sort').all()
      .map((s) => ({ id: s.id, name: s.name, short: s.short, examAt: s.exam_at }));
    const taken = db.prepare('SELECT colour FROM users').all().map((r) => r.colour);
    return { subjects, colours: COLOURS, taken };
  });

  // Landmass for the sign-in screen: tile names only, no player data.
  app.get('/api/public/preview', async () => {
    const s = db.prepare('SELECT id FROM subjects ORDER BY exam_at, sort LIMIT 1').get();
    if (!s) return null;
    const subject = subjectRow(s.id);
    const tiles = db.prepare('SELECT id, slug, name, short, region, hl FROM tiles WHERE subject_id = ? AND retired = 0 ORDER BY sort').all(s.id)
      .map((t) => ({ ...t, hl: !!t.hl }));
    return { subject: { id: subject.id, name: subject.name, regions: subject.regions }, tiles };
  });

  app.get('/api/me', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in first.' });
    const u = req.user;
    const subjects = db.prepare('SELECT * FROM subjects ORDER BY exam_at, sort').all()
      .map((s) => ({ id: s.id, name: s.name, short: s.short, examAt: s.exam_at, paper: JSON.parse(s.paper || '{}') }));
    const cfg = settings();
    return {
      user: { ...publicUser(u), streak: liveStreak(u), bestStreak: u.best_streak },
      mySubjects: mySubjects(u.id),
      subjects,
      ai: { ...aiInfo(), quota: { generate: quota(u.id, 'generate'), grade: quota(u.id, 'grade'), mockgen: quota(u.id, 'mockgen'), mockmark: quota(u.id, 'mockmark') } },
      rules: { threshold: cfg.claimThreshold, roundSize: cfg.roundSize, lives: cfg.lives, pointsPerTile: POINTS_PER_TILE, pointsPerStreakDay: POINTS_PER_STREAK_DAY, streakAnswers: cfg.streakAnswers },
      colours: COLOURS,
      taken: db.prepare('SELECT colour FROM users WHERE id != ?').all(u.id).map((r) => r.colour),
      today: db.prepare('SELECT answers, correct FROM daily WHERE user_id = ? AND day = ?').get(u.id, dayOf(now())) || { answers: 0, correct: 0 },
    };
  });

  app.put('/api/me/subjects', { preHandler: auth }, async (req, reply) => {
    const list = Array.isArray(req.body?.subjects) ? req.body.subjects : [];
    const valid = new Set(db.prepare('SELECT id FROM subjects').all().map((r) => r.id));
    const chosen = list.filter((s) => valid.has(s));
    if (!chosen.length) return reply.code(400).send({ error: 'Pick at least one subject.' });
    tx(() => {
      db.prepare('DELETE FROM user_subjects WHERE user_id = ?').run(req.user.id);
      for (const s of chosen) db.prepare('INSERT INTO user_subjects(user_id, subject_id) VALUES(?,?)').run(req.user.id, s);
    });
    return { ok: true, mySubjects: mySubjects(req.user.id) };
  });

  app.put('/api/me/colour', { preHandler: auth }, async (req, reply) => {
    const c = req.body?.colour;
    if (!COLOURS.includes(c)) return reply.code(400).send({ error: 'Unknown colour.' });
    if (db.prepare('SELECT 1 FROM users WHERE colour = ? AND id != ?').get(c, req.user.id)) return reply.code(409).send({ error: 'Someone already flies that colour.' });
    db.prepare('UPDATE users SET colour = ? WHERE id = ?').run(c, req.user.id);
    return { ok: true };
  });

  app.get('/api/subjects/:id/map', { preHandler: auth }, async (req, reply) => {
    if (!subjectRow(req.params.id)) return reply.code(404).send({ error: 'No such subject.' });
    return buildMap(req.params.id, req.user);
  });

  // ---------- rounds ----------
  app.post('/api/rounds', { preHandler: auth }, async (req, reply) => {
    const cfg = settings();
    const { subjectId, tileId, mode = 'tile' } = req.body || {};
    const subject = subjectRow(subjectId);
    if (!subject) return reply.code(404).send({ error: 'No such subject.' });
    if (!takes(req.user.id, subjectId)) return reply.code(403).send({ error: 'Add this subject to your list first.' });
    let tile = null;
    if (mode === 'tile') {
      tile = db.prepare('SELECT * FROM tiles WHERE id = ? AND subject_id = ?').get(Number(tileId), subjectId);
      if (!tile) return reply.code(404).send({ error: 'No such tile.' });
    }
    const cards = pickCards(req.user.id, subjectId, { tileId: tile?.id, mode }, cfg.roundSize);
    if (!cards.length) return reply.code(409).send({ error: 'No cards here yet. Add notes to generate some.' });
    const inst = {};
    for (const c of cards) {
      const d = JSON.parse(c.data || '{}');
      if (c.type === 'calc' && d.gen) {
        const g = genCalc(d.gen);
        if (g) inst[c.id] = { gen: g };
      }
      if (c.type === 'mcq') inst[c.id] = { options: shuffle([...(d.options || [])]) };
    }
    const tilesTouched = [...new Set(cards.map((c) => c.tile_id))];
    const before = {};
    for (const tid of tilesTouched) before[tid] = tileMastery(tid, req.user.id);
    const state = {
      queue: cards.map((c) => c.id), pos: 0, lives: cfg.lives, maxLives: cfg.lives, combo: 0, bestCombo: 0,
      correct: 0, answered: 0, attempted: {}, requeued: {}, inst, before, events: [], tiles: tilesTouched,
    };
    const id = crypto.randomBytes(9).toString('base64url');
    db.prepare('INSERT INTO rounds(id, user_id, subject_id, tile_id, mode, state, started_at) VALUES(?,?,?,?,?,?,?)')
      .run(id, req.user.id, subjectId, tile?.id || null, mode, JSON.stringify(state), now());
    const byId = new Map(cards.map((c) => [c.id, c]));
    return {
      id, subjectId, tile: tile ? { id: tile.id, name: tile.name } : null, mode,
      lives: state.lives, maxLives: state.maxLives, total: state.queue.length,
      cards: state.queue.map((cid) => present(byId.get(cid), inst[cid])),
      ai: aiInfo().enabled,
    };
  });

  app.post('/api/rounds/:id/answer', { preHandler: auth }, async (req, reply) => {
    const round = db.prepare('SELECT * FROM rounds WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
    if (!round) return reply.code(404).send({ error: 'Round not found.' });
    if (round.finished_at) return reply.code(409).send({ error: 'Round is over.' });
    const st = JSON.parse(round.state);
    const cardId = Number(req.body?.cardId);
    if (st.queue[st.pos] !== cardId) return reply.code(409).send({ error: 'Out of order answer.', pos: st.pos });
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(cardId);
    if (!card) return reply.code(404).send({ error: 'Card gone.' });
    const d = JSON.parse(card.data || '{}');
    const inst = st.inst[cardId] || {};
    const subject = subjectRow(round.subject_id);
    const given = typeof req.body?.given === 'string' ? req.body.given.slice(0, 5000) : '';
    let outcome = { correct: false };
    const reveal = { answer: card.answer, explain: card.explain, source: card.source };

    if (card.type === 'flash') {
      const g = Number(req.body?.grade);
      if (![1, 2, 3, 4].includes(g)) return reply.code(400).send({ error: 'Grade 1 to 4.' });
      outcome = { grade: g, correct: g >= 2 };
    } else if (card.type === 'mcq') {
      outcome = { correct: given === card.answer };
    } else if (card.type === 'calc') {
      const ans = inst.gen ? inst.gen.answer : card.answer;
      const tol = inst.gen ? inst.gen.tolerance : (d.tolerance ?? 0.01);
      outcome = { correct: checkNumber(given, ans, tol) };
      reveal.answer = ans + (inst.gen?.unit || d.unit ? ` ${inst.gen?.unit || d.unit}` : '');
      if (inst.gen) reveal.explain = inst.gen.explain;
    } else if (card.type === 'short') {
      const marks = d.marks || d.points?.length || 2;
      reveal.points = d.points || [];
      reveal.marks = marks;
      if (req.body?.selfScore != null) {
        const s = Math.max(0, Math.min(marks, Number(req.body.selfScore) || 0));
        outcome = { ratio: s / marks, correct: s / marks >= 0.5, score: s, marks, self: true };
      } else {
        if (!given.trim()) {
          outcome = { ratio: 0, correct: false, score: 0, marks, feedback: 'No answer given.' };
        } else {
          try {
            assertQuota(req.user.id, 'grade', !!req.user.is_admin);
            const g = await gradeShort({ subject, card, given, userId: req.user.id });
            outcome = { ratio: g.score / marks, correct: g.score / marks >= 0.5, score: g.score, marks, feedback: g.feedback, hit: g.hit, missed: g.missed };
          } catch (e) {
            if (!(e instanceof QuotaError || e instanceof AiUnavailable)) req.log.error(e, 'grading failed');
            const why = e instanceof QuotaError ? e.message : 'AI marking is unavailable right now, so mark yourself against the points.';
            return { needsSelfMark: true, reason: req.user.is_admin && !(e instanceof QuotaError) ? `${why} (Admin detail: ${String(e.message || e).slice(0, 200)})` : why, ...reveal };
          }
        }
      }
    }

    const t = now();
    const first = !st.attempted[cardId];
    let tileResult = null;
    if (first) {
      st.attempted[cardId] = true;
      const grade = gradeFor(card.type, outcome);
      const prev = db.prepare('SELECT * FROM reviews WHERE user_id = ? AND card_id = ?').get(req.user.id, cardId);
      const next = schedule(prev, grade, t, subject.examAt);
      tx(() => {
        db.prepare(`INSERT INTO reviews(user_id, card_id, stability, difficulty, due, last, reps, lapses, last_grade)
            VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id, card_id) DO UPDATE SET stability=excluded.stability,
            difficulty=excluded.difficulty, due=excluded.due, last=excluded.last, reps=excluded.reps,
            lapses=excluded.lapses, last_grade=excluded.last_grade`)
          .run(req.user.id, cardId, next.stability, next.difficulty, next.due, next.last, next.reps, next.lapses, grade);
        db.prepare('INSERT INTO answers(user_id, card_id, tile_id, subject_id, grade, correct, at) VALUES(?,?,?,?,?,?,?)')
          .run(req.user.id, cardId, card.tile_id, card.subject_id, grade, outcome.correct ? 1 : 0, t);
      });
      recordAnswer(req.user.id, outcome.correct, t);
      tileResult = settleTile(card.tile_id, req.user.id, t);
      if (tileResult.event === 'claim' || tileResult.event === 'steal') st.events.push({ tileId: card.tile_id, ...tileResult });
      st.answered += 1;
      if (outcome.correct) st.correct += 1;
    }
    if (outcome.correct) {
      st.combo += 1;
      st.bestCombo = Math.max(st.bestCombo, st.combo);
    } else {
      st.combo = 0;
      st.lives -= 1;
      if (!st.requeued[cardId] && st.lives > 0) { st.requeued[cardId] = true; st.queue.push(cardId); }
    }
    st.pos += 1;
    const over = st.lives <= 0 || st.pos >= st.queue.length;
    db.prepare('UPDATE rounds SET state = ? WHERE id = ?').run(JSON.stringify(st), round.id);
    let requeueCard = null;
    if (st.requeued[cardId] && !outcome.correct && first) requeueCard = present(card, inst);
    return {
      ...reveal, ...outcome, lives: st.lives, combo: st.combo, pos: st.pos, total: st.queue.length, over,
      requeued: requeueCard, event: tileResult && ['claim', 'steal'].includes(tileResult.event) ? tileResult.event : null,
    };
  });

  app.post('/api/rounds/:id/finish', { preHandler: auth }, async (req, reply) => {
    const round = db.prepare('SELECT * FROM rounds WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
    if (!round) return reply.code(404).send({ error: 'Round not found.' });
    const st = JSON.parse(round.state);
    if (!round.finished_at) db.prepare('UPDATE rounds SET finished_at = ? WHERE id = ?').run(now(), round.id);
    const users = usersById();
    const tiles = st.tiles.map((tid) => {
      const tl = db.prepare('SELECT id, name, short FROM tiles WHERE id = ?').get(tid);
      const own = db.prepare('SELECT user_id FROM ownership WHERE tile_id = ?').get(tid);
      const ev = st.events.filter((e) => e.tileId === tid).pop();
      return {
        id: tid, name: tl?.name, before: st.before[tid] ?? 0, after: tileMastery(tid, req.user.id),
        event: ev?.event || null, owner: own ? { id: own.user_id, username: users.get(own.user_id)?.username, colour: users.get(own.user_id)?.colour } : null,
        prevOwner: ev?.prevOwnerId ? users.get(ev.prevOwnerId)?.username : null,
      };
    });
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    const today = db.prepare('SELECT answers, correct FROM daily WHERE user_id = ? AND day = ?').get(req.user.id, dayOf(now())) || { answers: 0, correct: 0 };
    return {
      correct: st.correct, answered: st.answered, bestCombo: st.bestCombo, lives: st.lives, maxLives: st.maxLives,
      failed: st.lives <= 0, tiles, streak: liveStreak(u), today, threshold: settings().claimThreshold,
      next: planToday(req.user.id).orders.find((o) => !st.tiles.includes(o.tileId)) || null,
    };
  });

  // ---------- plan ----------
  app.get('/api/plan', { preHandler: auth }, async (req) => planFull(req.user.id));

  // ---------- feed, leaderboard, live ----------
  app.get('/api/feed', { preHandler: auth }, async (req) => {
    const limit = Math.min(100, Number(req.query.limit) || 40);
    const subject = req.query.subject || null;
    const rows = subject
      ? db.prepare('SELECT * FROM activity WHERE subject_id = ? OR subject_id IS NULL ORDER BY at DESC LIMIT ?').all(subject, limit)
      : db.prepare('SELECT * FROM activity ORDER BY at DESC LIMIT ?').all(limit);
    const users = usersById();
    return rows.map((r) => ({
      id: r.id, at: r.at, kind: r.kind, text: r.text, subjectId: r.subject_id, tileId: r.tile_id,
      user: users.get(r.user_id) || null, other: users.get(r.other_id) || null,
    }));
  });

  app.get('/api/leaderboard', { preHandler: auth }, async (req) => ({
    overall: leaderboard(null),
    subject: req.query.subject ? leaderboard(String(req.query.subject)) : null,
  }));

  app.get('/api/stream', { preHandler: auth }, (req, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no',
    });
    reply.raw.write('retry: 5000\n\n');
    const off = onEvent((evt) => { reply.raw.write(`data: ${JSON.stringify(evt)}\n\n`); });
    const ping = setInterval(() => reply.raw.write(': ping\n\n'), 25000);
    req.raw.on('close', () => { off(); clearInterval(ping); });
  });
}

// ---------- revision plan ----------
function subjectWeight(examAt, t) {
  if (!examAt) return 0.15;
  const days = (examAt - t) / DAY;
  if (days < 0) return 0;
  return 1 / Math.pow(Math.max(0.4, days), 1.3);
}

export function planToday(userId, t = now()) {
  const subs = mySubjects(userId).map(subjectRow).filter((s) => !s.examAt || s.examAt > t);
  const cfg = settings();
  const orders = [];
  for (const s of subs) {
    const map = buildMap(s.id, { id: userId }, t);
    const w = subjectWeight(s.examAt, t);
    for (const tile of map.tiles) {
      if (!tile.cards) continue;
      const m = tile.mine.mastery;
      let pri = (100 - m) / 100;
      const reasons = [];
      if (tile.mine.due) { pri += Math.min(0.6, tile.mine.due / tile.cards); reasons.push(`${tile.mine.due} due`); }
      if (!tile.mine.seen) reasons.push('uncharted');
      else if (m < cfg.claimThreshold) reasons.push(`${Math.round(m)}% mastery`);
      if (tile.owner?.id === userId && tile.fading) { pri += 0.5; reasons.push('your tile is fading'); }
      if (tile.owner && tile.owner.id !== userId) {
        const gap = tile.owner.mastery + cfg.stealMargin - m;
        if (gap <= 25) { pri += 0.25; reasons.push(`${tile.owner.username} holds it at ${Math.round(tile.owner.mastery)}%`); }
      }
      if (tile.owner?.id === userId && !tile.fading && !tile.mine.due) pri *= 0.3;
      orders.push({
        subjectId: s.id, subjectShort: s.short, tileId: tile.id, tileName: tile.name, short: tile.short,
        mastery: m, due: tile.mine.due, cards: tile.cards, owner: tile.owner ? { username: tile.owner.username, colour: tile.owner.colour } : null,
        priority: Math.round(pri * w * 1000) / 1000, reasons,
      });
    }
  }
  // Share the list between subjects the way the day's time is split, best targets first within each.
  const N = 12;
  const weights = subs.map((s) => ({ id: s.id, w: subjectWeight(s.examAt, t) }));
  const total = weights.reduce((a, x) => a + x.w, 0) || 1;
  const picked = [];
  for (const { id, w } of weights) {
    const share = w / total;
    if (share < 0.08) continue;
    const quota = Math.max(1, Math.round(share * N));
    orders.filter((o) => o.subjectId === id).sort((a, b) => b.priority - a.priority).slice(0, quota)
      .forEach((o, i) => picked.push({ ...o, slot: (i + 0.5) / quota }));
  }
  picked.sort((a, b) => a.slot - b.slot || b.priority - a.priority);
  return { orders: picked.slice(0, N).map(({ slot, ...o }) => o) };
}

export function planFull(userId, t = now()) {
  const subs = mySubjects(userId).map(subjectRow);
  const exams = subs.map((s) => ({ id: s.id, name: s.name, short: s.short, examAt: s.examAt, past: s.examAt && s.examAt < t }));
  const today = planToday(userId, t);
  // Day-by-day campaign: share of study time per subject until the last exam.
  const last = Math.max(...subs.map((s) => s.examAt || 0), t);
  const days = [];
  const firstDay = dayOf(t);
  for (let i = 0; i < 10; i++) {
    const day = addDays(firstDay, i);
    const noon = Date.parse(day + 'T12:00:00+01:00');
    if (noon > last + DAY) break;
    const ws = subs.map((s) => ({ id: s.id, short: s.short, w: subjectWeight(s.examAt, Math.max(t, Date.parse(day + 'T09:00:00+01:00'))) }))
      .filter((x) => x.w > 0);
    const total = ws.reduce((a, b) => a + b.w, 0) || 1;
    const examsThatDay = subs.filter((s) => s.examAt && dayOf(s.examAt) === day).map((s) => s.short);
    days.push({ day, exams: examsThatDay, focus: ws.map((x) => ({ id: x.id, short: x.short, share: Math.round((x.w / total) * 100) })).filter((x) => x.share >= 5).sort((a, b) => b.share - a.share) });
  }
  // Rough workload: rounds needed to bring every tile to the threshold.
  const load = subs.filter((s) => !s.examAt || s.examAt > t).map((s) => {
    const map = buildMap(s.id, { id: userId }, t);
    const unseen = map.tiles.reduce((a, x) => a + x.mine.unseen, 0);
    const due = map.tiles.reduce((a, x) => a + x.mine.due, 0);
    const held = map.tiles.filter((x) => x.owner?.id === userId).length;
    const avg = map.tiles.length ? map.tiles.reduce((a, x) => a + x.mine.mastery, 0) / map.tiles.length : 0;
    return { id: s.id, short: s.short, tiles: map.tiles.length, held, unseen, due, avgMastery: Math.round(avg) };
  });
  return { exams, orders: today.orders, days, load, now: t };
}
