import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { db, tx, now } from './db.js';
import { COLOURS, logActivity } from './game.js';

const COOKIE = 'turf_sid';
const SESSION_DAYS = 45;
const DEV = !!process.env.TURF_DEV;

export const token = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export function inviteCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = crypto.randomBytes(8);
  let s = '';
  for (let i = 0; i < 8; i++) s += alphabet[b[i] % alphabet.length];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

function setSession(reply, userId) {
  const t = token();
  const at = now();
  db.prepare('INSERT INTO sessions(token, user_id, created_at, expires_at) VALUES(?,?,?,?)')
    .run(t, userId, at, at + SESSION_DAYS * 86400000);
  reply.setCookie(COOKIE, t, {
    path: '/', httpOnly: true, sameSite: 'lax', secure: !DEV, maxAge: SESSION_DAYS * 86400,
  });
}

export function userFromRequest(req) {
  const t = req.cookies?.[COOKIE];
  if (!t) return null;
  const row = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token = ? AND s.expires_at > ?`).get(t, now());
  return row || null;
}

export function publicUser(u) {
  return { id: u.id, username: u.username, colour: u.colour, isAdmin: !!u.is_admin };
}

// Login throttling: 8 failures per 15 minutes per IP and per username.
function tooMany(key) {
  const since = now() - 15 * 60000;
  return db.prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE key = ? AND at > ?').get(key, since).n >= 8;
}
function failed(...keys) {
  for (const k of keys) db.prepare('INSERT INTO login_attempts(key, at) VALUES(?,?)').run(k, now());
  db.prepare('DELETE FROM login_attempts WHERE at < ?').run(now() - 86400000);
}

const USERNAME = /^[A-Za-z0-9_\-]{3,20}$/;

export function registerAuth(app) {
  app.post('/api/auth/signup', async (req, reply) => {
    const { username, password, invite, colour, subjects } = req.body || {};
    const ipKey = `ip:${req.ip}`;
    if (tooMany(ipKey)) return reply.code(429).send({ error: 'Too many attempts. Wait 15 minutes.' });
    if (!USERNAME.test(username || '')) return reply.code(400).send({ error: 'Username: 3 to 20 letters, numbers, - or _.' });
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) return reply.code(400).send({ error: 'Password needs at least 8 characters.' });
    const code = String(invite || '').trim().toUpperCase();
    const inv = db.prepare('SELECT * FROM invites WHERE code = ?').get(code);
    if (!inv || inv.uses >= inv.max_uses) { failed(ipKey); return reply.code(403).send({ error: 'That invite code is not valid.' }); }
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) return reply.code(409).send({ error: 'That username is taken.' });
    const taken = new Set(db.prepare('SELECT colour FROM users').all().map((r) => r.colour));
    let c = COLOURS.includes(colour) && !taken.has(colour) ? colour : COLOURS.find((x) => !taken.has(x)) || COLOURS[0];
    const hash = await bcrypt.hash(password, 11);
    const validSubjects = new Set(db.prepare('SELECT id FROM subjects').all().map((r) => r.id));
    const userId = tx(() => {
      const info = db.prepare('INSERT INTO users(username, pass_hash, colour, is_admin, created_at) VALUES(?,?,?,?,?)')
        .run(username, hash, c, inv.makes_admin ? 1 : 0, now());
      db.prepare('UPDATE invites SET uses = uses + 1 WHERE code = ?').run(code);
      const id = Number(info.lastInsertRowid);
      for (const s of Array.isArray(subjects) ? subjects : []) {
        if (validSubjects.has(s)) db.prepare('INSERT OR IGNORE INTO user_subjects(user_id, subject_id) VALUES(?,?)').run(id, s);
      }
      return id;
    });
    logActivity({ kind: 'join', userId, text: `${username} joined the campaign` });
    setSession(reply, userId);
    return { ok: true };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const { username, password } = req.body || {};
    const ipKey = `ip:${req.ip}`, userKey = `u:${String(username || '').toLowerCase()}`;
    if (tooMany(ipKey) || tooMany(userKey)) return reply.code(429).send({ error: 'Too many attempts. Wait 15 minutes.' });
    const u = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || ''));
    const ok = u && typeof password === 'string' && await bcrypt.compare(password, u.pass_hash);
    if (!ok) { failed(ipKey, userKey); return reply.code(401).send({ error: 'Wrong username or password.' }); }
    setSession(reply, u.id);
    return { ok: true };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const t = req.cookies?.[COOKIE];
    if (t) db.prepare('DELETE FROM sessions WHERE token = ?').run(t);
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  app.put('/api/me/password', async (req, reply) => {
    const u = req.user;
    if (!u) return reply.code(401).send({ error: 'Sign in first.' });
    const { current, next } = req.body || {};
    if (!(await bcrypt.compare(String(current || ''), u.pass_hash))) return reply.code(403).send({ error: 'Current password is wrong.' });
    if (typeof next !== 'string' || next.length < 8) return reply.code(400).send({ error: 'New password needs at least 8 characters.' });
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(await bcrypt.hash(next, 11), u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(u.id, req.cookies[COOKIE]);
    return { ok: true };
  });
}

export async function hashPassword(p) { return bcrypt.hash(p, 11); }

/** Make sure an admin invite exists while there are no users (first-run bootstrap). */
export function ensureBootstrapInvite() {
  const users = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (users > 0) return null;
  let code = (process.env.ADMIN_INVITE || '').trim().toUpperCase();
  if (!code) {
    const existing = db.prepare('SELECT code FROM invites WHERE makes_admin = 1 AND uses < max_uses').get();
    code = existing?.code || inviteCode();
  }
  db.prepare(`INSERT INTO invites(code, created_at, max_uses, makes_admin, note) VALUES(?,?,1,1,'first admin')
      ON CONFLICT(code) DO NOTHING`).run(code, now());
  console.log(`[turf] No users yet. Sign up as admin with invite code: ${code}`);
  return code;
}
