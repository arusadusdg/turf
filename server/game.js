import { db, settings, now } from './db.js';
import { retrievability } from './fsrs.js';

export const TZ = 'Europe/Berlin';
export const COLOURS = ['prussian', 'vermilion', 'moss', 'ochre', 'plum', 'cyan'];

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
export const dayOf = (ms) => dayFmt.format(new Date(ms));
export function addDays(day, n) {
  const d = new Date(day + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ---------- live event bus (SSE) ----------
const listeners = new Set();
export function onEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function emit(evt) { for (const fn of listeners) { try { fn(evt); } catch { /* ignore */ } } }

// ---------- mastery ----------
const gradeWeight = (g) => (g === 1 ? 0 : g === 2 ? 0.75 : 1);

/** Card-level recall value (0..1) for a review row at time t. */
export function cardValue(rev, t = now()) {
  if (!rev) return 0;
  return retrievability(rev.stability, t - rev.last) * gradeWeight(rev.last_grade);
}

/**
 * Mastery (0..100) per tile per user for a subject.
 * Returns Map<tileId, {cards, users: Map<userId, {mastery, due, seen}>}>
 */
export function subjectMastery(subjectId, t = now()) {
  const tiles = db.prepare(`SELECT t.id, COUNT(c.id) AS n FROM tiles t
      LEFT JOIN cards c ON c.tile_id = t.id AND c.status = 'active'
      WHERE t.subject_id = ? AND t.retired = 0 GROUP BY t.id`).all(subjectId);
  const out = new Map();
  for (const tl of tiles) out.set(tl.id, { cards: tl.n, users: new Map() });
  const rows = db.prepare(`SELECT r.user_id, c.tile_id, r.stability, r.last, r.last_grade, r.due
      FROM reviews r JOIN cards c ON c.id = r.card_id
      WHERE c.subject_id = ? AND c.status = 'active'`).all(subjectId);
  for (const r of rows) {
    const tile = out.get(r.tile_id);
    if (!tile) continue;
    let u = tile.users.get(r.user_id);
    if (!u) { u = { sum: 0, due: 0, seen: 0 }; tile.users.set(r.user_id, u); }
    u.sum += cardValue(r, t);
    u.seen += 1;
    if (r.due <= t) u.due += 1;
  }
  for (const tile of out.values()) {
    for (const u of tile.users.values()) {
      u.mastery = tile.cards ? Math.round((u.sum / tile.cards) * 1000) / 10 : 0;
      delete u.sum;
    }
  }
  return out;
}

export function tileMastery(tileId, userId, t = now()) {
  const n = db.prepare(`SELECT COUNT(*) AS n FROM cards WHERE tile_id = ? AND status = 'active'`).get(tileId).n;
  if (!n) return 0;
  const rows = db.prepare(`SELECT r.stability, r.last, r.last_grade FROM reviews r JOIN cards c ON c.id = r.card_id
      WHERE c.tile_id = ? AND c.status = 'active' AND r.user_id = ?`).all(tileId, userId);
  let sum = 0;
  for (const r of rows) sum += cardValue(r, t);
  return Math.round((sum / n) * 1000) / 10;
}

// ---------- activity ----------
export function logActivity({ kind, userId = null, otherId = null, subjectId = null, tileId = null, text }) {
  const at = now();
  const info = db.prepare(`INSERT INTO activity(at, kind, user_id, other_id, subject_id, tile_id, text)
      VALUES(?,?,?,?,?,?,?)`).run(at, kind, userId, otherId, subjectId, tileId, text);
  const item = { id: Number(info.lastInsertRowid), at, kind, userId, otherId, subjectId, tileId, text };
  emit({ type: 'activity', item });
  return item;
}

const userName = (id) => db.prepare('SELECT username FROM users WHERE id = ?').get(id)?.username ?? 'someone';

/**
 * Settle ownership of a tile after `actorId` studied it.
 * Only the actor can gain a tile: claiming needs the threshold, stealing needs to beat the owner's current mastery.
 * Returns { event: 'claim'|'steal'|'hold'|null, mastery, ownerId, prevOwnerId }
 */
export function settleTile(tileId, actorId, t = now()) {
  const cfg = settings();
  const tile = db.prepare('SELECT id, subject_id, name FROM tiles WHERE id = ?').get(tileId);
  if (!tile) return { event: null };
  const mine = tileMastery(tileId, actorId, t);
  const own = db.prepare('SELECT user_id FROM ownership WHERE tile_id = ?').get(tileId);
  if (!own) {
    if (mine >= cfg.claimThreshold) {
      db.prepare('INSERT INTO ownership(tile_id, user_id, since) VALUES(?,?,?)').run(tileId, actorId, t);
      logActivity({ kind: 'claim', userId: actorId, subjectId: tile.subject_id, tileId,
        text: `${userName(actorId)} claimed ${tile.name}` });
      emit({ type: 'map', subjectId: tile.subject_id });
      return { event: 'claim', mastery: mine, ownerId: actorId };
    }
    return { event: null, mastery: mine, ownerId: null };
  }
  if (own.user_id === actorId) return { event: 'hold', mastery: mine, ownerId: actorId };
  const theirs = tileMastery(tileId, own.user_id, t);
  if (mine >= cfg.claimThreshold && mine >= theirs + cfg.stealMargin) {
    db.prepare('UPDATE ownership SET user_id = ?, since = ? WHERE tile_id = ?').run(actorId, t, tileId);
    logActivity({ kind: 'steal', userId: actorId, otherId: own.user_id, subjectId: tile.subject_id, tileId,
      text: `${userName(actorId)} stole ${tile.name} from ${userName(own.user_id)}` });
    emit({ type: 'map', subjectId: tile.subject_id });
    return { event: 'steal', mastery: mine, ownerId: actorId, prevOwnerId: own.user_id, theirs };
  }
  return { event: null, mastery: mine, ownerId: own.user_id, theirs };
}

// ---------- streaks ----------
export function recordAnswer(userId, correct, t = now()) {
  const cfg = settings();
  const day = dayOf(t);
  db.prepare(`INSERT INTO daily(user_id, day, answers, correct) VALUES(?,?,1,?)
      ON CONFLICT(user_id, day) DO UPDATE SET answers = answers + 1, correct = correct + excluded.correct`)
    .run(userId, day, correct ? 1 : 0);
  const { answers } = db.prepare('SELECT answers FROM daily WHERE user_id = ? AND day = ?').get(userId, day);
  if (answers !== cfg.streakAnswers) return null;
  const u = db.prepare('SELECT streak, streak_day, best_streak FROM users WHERE id = ?').get(userId);
  if (u.streak_day === day) return null;
  const streak = u.streak_day === addDays(day, -1) ? u.streak + 1 : 1;
  db.prepare('UPDATE users SET streak = ?, streak_day = ?, best_streak = MAX(best_streak, ?) WHERE id = ?')
    .run(streak, day, streak, userId);
  if (streak >= 2) {
    logActivity({ kind: 'streak', userId, text: `${userName(userId)} is on a ${streak}-day streak` });
  }
  return streak;
}

/** Current streak, 0 if it lapsed (no qualifying day today or yesterday). */
export function liveStreak(u, t = now()) {
  const today = dayOf(t);
  if (u.streak_day === today || u.streak_day === addDays(today, -1)) return u.streak;
  return 0;
}

// ---------- scores ----------
export const POINTS_PER_TILE = 100;
export const POINTS_PER_STREAK_DAY = 25;

export function leaderboard(subjectId = null, t = now()) {
  const users = db.prepare('SELECT id, username, colour, streak, streak_day FROM users ORDER BY id').all();
  const held = subjectId
    ? db.prepare(`SELECT o.user_id, COUNT(*) AS n FROM ownership o JOIN tiles t ON t.id = o.tile_id
        WHERE t.subject_id = ? GROUP BY o.user_id`).all(subjectId)
    : db.prepare('SELECT user_id, COUNT(*) AS n FROM ownership GROUP BY user_id').all();
  const heldMap = new Map(held.map((h) => [h.user_id, h.n]));
  const week = db.prepare(`SELECT user_id, SUM(answers) AS a, SUM(correct) AS c FROM daily WHERE day >= ? GROUP BY user_id`)
    .all(addDays(dayOf(t), -6));
  const weekMap = new Map(week.map((w) => [w.user_id, w]));
  let rows = users.map((u) => {
    const streak = liveStreak(u, t);
    const tiles = heldMap.get(u.id) || 0;
    const w = weekMap.get(u.id);
    return {
      id: u.id, username: u.username, colour: u.colour, tiles, streak,
      score: tiles * POINTS_PER_TILE + streak * POINTS_PER_STREAK_DAY,
      weekAnswers: w?.a || 0, weekAccuracy: w?.a ? Math.round((w.c / w.a) * 100) : null,
    };
  });
  if (subjectId) {
    const takers = new Set(db.prepare('SELECT user_id FROM user_subjects WHERE subject_id = ?').all(subjectId).map((r) => r.user_id));
    rows = rows.filter((r) => takers.has(r.id));
  }
  rows.sort((a, b) => b.score - a.score || b.tiles - a.tiles || b.weekAnswers - a.weekAnswers);
  return rows;
}
