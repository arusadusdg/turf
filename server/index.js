import path from 'node:path';
import fs from 'node:fs';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyCookie from '@fastify/cookie';
import fastifyMultipart from '@fastify/multipart';

// Load .env (KEY=VALUE lines) before anything reads process.env.
const envFile = process.env.TURF_ENV || path.resolve('.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

const { db } = await import('./db.js');
const { seedAll } = await import('./seed.js');
const { registerAuth, userFromRequest, ensureBootstrapInvite } = await import('./auth.js');
const { registerRoutes } = await import('./routes.js');
const { registerContent, resumeJobs } = await import('./routes-content.js');
const { registerAdmin } = await import('./routes-admin.js');
const { aiInfo } = await import('./ai.js');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const DEV = !!process.env.TURF_DEV;

seedAll();
ensureBootstrapInvite();
db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());

const app = Fastify({
  logger: { level: DEV ? 'info' : 'warn' },
  trustProxy: true,
  bodyLimit: 2 * 1024 * 1024,
});
await app.register(fastifyCookie);
await app.register(fastifyMultipart, { limits: { fileSize: 15 * 1024 * 1024, files: 1, fields: 10 } });

app.addHook('onRequest', async (req, reply) => {
  reply.header('x-content-type-options', 'nosniff');
  reply.header('referrer-policy', 'same-origin');
  reply.header('x-frame-options', 'DENY');
  reply.header('content-security-policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if (!req.url.startsWith('/api/')) return;
  reply.header('cache-control', 'no-store');
  // State-changing requests must come from our own pages.
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const origin = req.headers.origin;
    if (origin) {
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      try {
        if (new URL(origin).host !== host) return reply.code(403).send({ error: 'Cross-site request blocked.' });
      } catch { return reply.code(403).send({ error: 'Bad origin.' }); }
    }
  }
  req.user = userFromRequest(req);
});

app.setErrorHandler((err, req, reply) => {
  if (err.code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(413).send({ error: 'Files can be up to 15 MB.' });
  if (err.validation || err.statusCode === 400) return reply.code(400).send({ error: err.message });
  req.log.error(err);
  reply.code(err.statusCode && err.statusCode >= 400 ? err.statusCode : 500).send({ error: 'Something went wrong on the server.' });
});

registerAuth(app);
registerRoutes(app);
registerContent(app);
registerAdmin(app);

app.get('/healthz', async () => ({ ok: true, ai: aiInfo().enabled }));

const PUBLIC = path.resolve('public');
await app.register(fastifyStatic, {
  root: PUBLIC,
  prefix: '/',
  maxAge: DEV ? 0 : '1h',
  setHeaders(res, file) {
    if (file.includes(`${path.sep}fonts${path.sep}`)) res.setHeader('cache-control', 'public, max-age=31536000, immutable');
    else if (/\.(html|js|css|webmanifest)$/.test(file)) res.setHeader('cache-control', 'no-cache');
  },
});
// SPA fallback: unknown non-API paths serve the app shell.
app.setNotFoundHandler((req, reply) => {
  if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Not found.' });
  return reply.header('cache-control', 'no-cache').sendFile('index.html');
});

resumeJobs();
await app.listen({ port: PORT, host: HOST });
console.log(`[turf] listening on http://${HOST}:${PORT} (AI: ${aiInfo().enabled ? `${aiInfo().provider} ${aiInfo().model}` : 'off'})`);
