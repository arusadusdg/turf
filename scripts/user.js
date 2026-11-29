#!/usr/bin/env node
// Account rescue from the server shell. Run as the app user so file ownership stays right:
//   sudo -u turf node /opt/turf/scripts/user.js list
//   sudo -u turf node /opt/turf/scripts/user.js reset <username>     (prints a new temporary password)
//   sudo -u turf node /opt/turf/scripts/user.js admin <username>     (makes the user an admin)
import fs from 'node:fs';
import crypto from 'node:crypto';

const envFile = process.env.TURF_ENV || '/etc/turf.env';
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
}
const { db } = await import('../server/db.js');
const bcrypt = (await import('bcryptjs')).default;

const [cmd, name] = process.argv.slice(2);
const find = (n) => db.prepare('SELECT * FROM users WHERE username = ?').get(n);

if (cmd === 'list') {
  const rows = db.prepare(`SELECT u.id, u.username, u.colour, u.is_admin, datetime(u.created_at / 1000, 'unixepoch') AS joined,
      (SELECT GROUP_CONCAT(subject_id, ', ') FROM user_subjects s WHERE s.user_id = u.id) AS subjects FROM users u ORDER BY u.id`).all();
  if (!rows.length) console.log('No accounts yet.');
  for (const r of rows) console.log(`${r.username}${r.is_admin ? ' (admin)' : ''}  colour=${r.colour}  joined=${r.joined} UTC  subjects=${r.subjects || '-'}`);
  const invites = db.prepare('SELECT code, uses, max_uses, makes_admin, note FROM invites ORDER BY created_at').all();
  console.log('\nInvite codes:');
  for (const i of invites) console.log(`  ${i.code}  used ${i.uses}/${i.max_uses}${i.makes_admin ? '  (admin code)' : ''}${i.note ? '  ' + i.note : ''}`);
} else if (cmd === 'reset' && name) {
  const u = find(name);
  if (!u) { console.error(`No user called "${name}". Run "list" to see usernames (they are not case-sensitive).`); process.exit(1); }
  const temp = crypto.randomBytes(6).toString('base64url');
  db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(await bcrypt.hash(temp, 11), u.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  console.log(`New temporary password for ${u.username}: ${temp}\nSign in with it, then change it under your profile (your initial, top right).`);
} else if (cmd === 'admin' && name) {
  const u = find(name);
  if (!u) { console.error(`No user called "${name}".`); process.exit(1); }
  db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(u.id);
  console.log(`${u.username} is now an admin.`);
} else {
  console.log('Usage: sudo -u turf node /opt/turf/scripts/user.js list | reset <username> | admin <username>');
  process.exit(cmd ? 1 : 0);
}
