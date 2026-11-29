import { db, settings, saveSettings, now } from './db.js';
import { inviteCode, hashPassword, token } from './auth.js';
import { aiInfo, monthTokens, aiJson, aiLastError } from './ai.js';
import { emit } from './game.js';

export function registerAdmin(app) {
  const admin = async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: 'Sign in first.' });
    if (!req.user.is_admin) return reply.code(403).send({ error: 'Admins only.' });
  };

  app.get('/api/admin/overview', { preHandler: admin }, async () => {
    const users = db.prepare(`SELECT u.id, u.username, u.colour, u.is_admin, u.created_at,
        (SELECT COUNT(*) FROM answers a WHERE a.user_id = u.id) AS answers,
        (SELECT COUNT(*) FROM cards c WHERE c.author_id = u.id) AS cards,
        (SELECT GROUP_CONCAT(subject_id) FROM user_subjects us WHERE us.user_id = u.id) AS subjects
        FROM users u ORDER BY u.id`).all();
    const invites = db.prepare('SELECT * FROM invites ORDER BY created_at DESC').all();
    const reports = db.prepare(`SELECT r.id, r.card_id, r.reason, r.at, u.username AS reporter, c.prompt, c.answer, c.status, c.subject_id,
        a.username AS author FROM reports r JOIN cards c ON c.id = r.card_id LEFT JOIN users u ON u.id = r.user_id
        LEFT JOIN users a ON a.id = c.author_id WHERE r.resolved = 0 ORDER BY r.at DESC`).all();
    const since = now() - 7 * 86400000;
    const usage = db.prepare(`SELECT u.username, x.kind, COUNT(*) AS calls, SUM(x.input_tokens) AS input_tokens, SUM(x.output_tokens) AS output_tokens,
        SUM(CASE WHEN x.ok = 0 THEN 1 ELSE 0 END) AS failed FROM ai_usage x LEFT JOIN users u ON u.id = x.user_id
        WHERE x.at > ? GROUP BY x.user_id, x.kind ORDER BY calls DESC`).all(since);
    const counts = db.prepare(`SELECT s.id, s.short, (SELECT COUNT(*) FROM cards c WHERE c.subject_id = s.id AND c.status = 'active') AS cards,
        (SELECT COUNT(*) FROM tiles t WHERE t.subject_id = s.id AND t.retired = 0) AS tiles FROM subjects s ORDER BY s.exam_at`).all();
    return { users, invites, reports, usage, settings: settings(), ai: aiInfo(), counts, monthTokens: monthTokens(), lastAiError: aiLastError() };
  });

  app.post('/api/admin/invites', { preHandler: admin }, async (req) => {
    const maxUses = Math.max(1, Math.min(20, Number(req.body?.maxUses) || 1));
    const code = inviteCode();
    db.prepare('INSERT INTO invites(code, created_by, created_at, max_uses, makes_admin, note) VALUES(?,?,?,?,?,?)')
      .run(code, req.user.id, now(), maxUses, req.body?.admin ? 1 : 0, String(req.body?.note || '').slice(0, 80));
    return { code, maxUses };
  });

  app.delete('/api/admin/invites/:code', { preHandler: admin }, async (req) => {
    db.prepare('DELETE FROM invites WHERE code = ?').run(req.params.code);
    return { ok: true };
  });

  app.delete('/api/admin/users/:id', { preHandler: admin }, async (req, reply) => {
    const id = Number(req.params.id);
    if (id === req.user.id) return reply.code(400).send({ error: 'You cannot delete yourself.' });
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    emit({ type: 'map', subjectId: null });
    return { ok: true };
  });

  app.post('/api/admin/users/:id/reset-password', { preHandler: admin }, async (req, reply) => {
    const id = Number(req.params.id);
    if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(id)) return reply.code(404).send({ error: 'No such user.' });
    const temp = token(9);
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(await hashPassword(temp), id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    return { password: temp };
  });

  app.post('/api/admin/users/:id/admin', { preHandler: admin }, async (req, reply) => {
    const id = Number(req.params.id);
    if (id === req.user.id) return reply.code(400).send({ error: 'You cannot change your own admin flag.' });
    db.prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(req.body?.admin ? 1 : 0, id);
    return { ok: true };
  });

  app.post('/api/admin/reports/:id/resolve', { preHandler: admin }, async (req) => {
    const r = db.prepare('SELECT card_id FROM reports WHERE id = ?').get(Number(req.params.id));
    if (r) {
      db.prepare('UPDATE reports SET resolved = 1 WHERE card_id = ?').run(r.card_id);
      if (req.body?.restore) db.prepare("UPDATE cards SET status = 'active' WHERE id = ? AND status = 'hidden'").run(r.card_id);
    }
    return { ok: true };
  });

  // One tiny AI call so problems show up here instead of in the server logs.
  app.post('/api/admin/ai-test', { preHandler: admin }, async (req) => {
    if (!aiInfo().enabled) return { ok: false, error: 'No AI key on the server. Run deploy/set-ai-key.sh gemini.' };
    const t = Date.now();
    try {
      const out = await aiJson({
        system: 'You are a test endpoint. Output JSON only.',
        prompt: 'Return {"ok": "yes", "answer": <the sum of 17 and 25 as a number>}.',
        schema: { type: 'object', properties: { ok: { type: 'string' }, answer: { type: 'number' } }, required: ['ok', 'answer'] },
        effort: 'low', maxTokens: 2000, userId: req.user.id, kind: 'test',
      });
      return { ok: true, model: aiInfo().model, ms: Date.now() - t, reply: out };
    } catch (e) {
      return { ok: false, model: aiInfo().model, ms: Date.now() - t, error: String(e.message || e).slice(0, 500) };
    }
  });

  app.put('/api/admin/settings', { preHandler: admin }, async (req) => saveSettings(req.body || {}));
}
