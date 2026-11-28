import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.TURF_DATA || path.resolve('data');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new Database(process.env.TURF_DB || path.join(DATA_DIR, 'turf.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
db.pragma('synchronous = NORMAL');

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  colour TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  streak INTEGER NOT NULL DEFAULT 0,
  streak_day TEXT,
  best_streak INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions(
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS invites(
  code TEXT PRIMARY KEY,
  created_by INTEGER,
  created_at INTEGER NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 1,
  uses INTEGER NOT NULL DEFAULT 0,
  makes_admin INTEGER NOT NULL DEFAULT 0,
  note TEXT
);
CREATE TABLE IF NOT EXISTS subjects(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  short TEXT NOT NULL,
  exam_at INTEGER,
  paper TEXT,
  regions TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS tiles(
  id INTEGER PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  region TEXT NOT NULL,
  name TEXT NOT NULL,
  short TEXT NOT NULL,
  hl INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  retired INTEGER NOT NULL DEFAULT 0,
  UNIQUE(subject_id, slug)
);
CREATE TABLE IF NOT EXISTS user_subjects(
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  PRIMARY KEY(user_id, subject_id)
);
CREATE TABLE IF NOT EXISTS materials(
  id INTEGER PRIMARY KEY,
  subject_id TEXT NOT NULL,
  tile_id INTEGER,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  filename TEXT,
  text TEXT,
  chars INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'queued',
  cards_made INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cards(
  id INTEGER PRIMARY KEY,
  seed_id TEXT UNIQUE,
  subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  tile_id INTEGER NOT NULL REFERENCES tiles(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  prompt TEXT NOT NULL,
  answer TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  explain TEXT,
  source TEXT,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  material_id INTEGER REFERENCES materials(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS cards_tile ON cards(tile_id, status);
CREATE INDEX IF NOT EXISTS cards_subject ON cards(subject_id, status);
CREATE TABLE IF NOT EXISTS reviews(
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  stability REAL NOT NULL,
  difficulty REAL NOT NULL,
  due INTEGER NOT NULL,
  last INTEGER NOT NULL,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  last_grade INTEGER NOT NULL DEFAULT 3,
  PRIMARY KEY(user_id, card_id)
);
CREATE TABLE IF NOT EXISTS answers(
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  tile_id INTEGER NOT NULL,
  subject_id TEXT NOT NULL,
  grade INTEGER NOT NULL,
  correct INTEGER NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS answers_user ON answers(user_id, at);
CREATE TABLE IF NOT EXISTS ownership(
  tile_id INTEGER PRIMARY KEY REFERENCES tiles(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  since INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS activity(
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  other_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  subject_id TEXT,
  tile_id INTEGER REFERENCES tiles(id) ON DELETE SET NULL,
  text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS activity_at ON activity(at);
CREATE TABLE IF NOT EXISTS reports(
  id INTEGER PRIMARY KEY,
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT,
  at INTEGER NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  UNIQUE(card_id, user_id)
);
CREATE TABLE IF NOT EXISTS ai_usage(
  id INTEGER PRIMARY KEY,
  user_id INTEGER,
  kind TEXT NOT NULL,
  at INTEGER NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS ai_usage_user ON ai_usage(user_id, kind, at);
CREATE TABLE IF NOT EXISTS rounds(
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL,
  tile_id INTEGER,
  mode TEXT NOT NULL,
  state TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE TABLE IF NOT EXISTS daily(
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  answers INTEGER NOT NULL DEFAULT 0,
  correct INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(user_id, day)
);
CREATE TABLE IF NOT EXISTS mocks(
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  data TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT 'seed',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS mock_attempts(
  id INTEGER PRIMARY KEY,
  mock_id TEXT NOT NULL REFERENCES mocks(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at INTEGER NOT NULL,
  deadline INTEGER NOT NULL,
  submitted_at INTEGER,
  answers TEXT NOT NULL DEFAULT '{}',
  result TEXT,
  status TEXT NOT NULL DEFAULT 'active'
);
CREATE TABLE IF NOT EXISTS login_attempts(
  key TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS login_attempts_key ON login_attempts(key, at);
CREATE TABLE IF NOT EXISTS kv(
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);
`);

export function tx(fn) {
  return db.transaction(fn)();
}

const DEFAULT_SETTINGS = {
  claimThreshold: 70,
  stealMargin: 1,
  roundSize: 10,
  lives: 3,
  genPerDay: 6,
  gradePerDay: 200,
  mockGenPerDay: 2,
  mockMarkPerDay: 4,
  maxMaterialChars: 150000,
  aiDailyBudget: 400,
  monthlyTokenCapK: 3000,
  reportsToHide: 2,
  streakAnswers: 10,
};

export function settings() {
  const row = db.prepare('SELECT v FROM kv WHERE k = ?').get('settings');
  const saved = row ? JSON.parse(row.v) : {};
  return { ...DEFAULT_SETTINGS, ...saved };
}

export function saveSettings(patch) {
  const next = { ...settings() };
  for (const [k, v] of Object.entries(patch)) {
    if (k in DEFAULT_SETTINGS && typeof v === 'number' && Number.isFinite(v)) next[k] = v;
  }
  db.prepare('INSERT INTO kv(k, v) VALUES(?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v')
    .run('settings', JSON.stringify(next));
  return next;
}

export const now = () => Date.now();
