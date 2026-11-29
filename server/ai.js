// AI provider layer. Keys come only from the server environment (.env) and never reach the browser.
import Anthropic from '@anthropic-ai/sdk';
import { db, settings, now } from './db.js';
import { dayOf } from './game.js';

const PROVIDER = (process.env.AI_PROVIDER || (process.env.ANTHROPIC_API_KEY ? 'claude' : process.env.GEMINI_API_KEY ? 'gemini' : '')).toLowerCase();
const MODEL = process.env.AI_MODEL || (PROVIDER === 'gemini' ? 'gemini-2.5-flash' : 'claude-opus-5-5');

let anthropic = null;
if (PROVIDER === 'claude' && process.env.ANTHROPIC_API_KEY) anthropic = new Anthropic({ maxRetries: 2, timeout: 240000 });

let lastError = null;
export const aiLastError = () => lastError;

export function aiInfo() {
  const enabled = (PROVIDER === 'claude' && !!anthropic) || (PROVIDER === 'gemini' && !!process.env.GEMINI_API_KEY);
  return { enabled, provider: enabled ? PROVIDER : null, model: enabled ? (PROVIDER === 'gemini' ? geminiModel() : MODEL) : null };
}

export class QuotaError extends Error {}
export class AiUnavailable extends Error {}

// ---------- quotas ----------
function usedToday(userId, kind) {
  const start = Date.parse(dayOf(now()) + 'T00:00:00+01:00');
  return db.prepare('SELECT COUNT(*) AS n FROM ai_usage WHERE user_id = ? AND kind = ? AND at >= ?').get(userId, kind, start).n;
}
function usedTodayAll() {
  const start = Date.parse(dayOf(now()) + 'T00:00:00+01:00');
  return db.prepare('SELECT COUNT(*) AS n FROM ai_usage WHERE at >= ? AND kind != ?').get(start, 'grade').n;
}
/** Tokens (input + output) used by the whole group since the 1st of this month. */
export function monthTokens() {
  const d = new Date();
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  return db.prepare('SELECT COALESCE(SUM(input_tokens + output_tokens), 0) AS t FROM ai_usage WHERE at >= ?').get(start).t;
}

const LIMIT_KEYS = { generate: 'genPerDay', grade: 'gradePerDay', mockgen: 'mockGenPerDay', mockmark: 'mockMarkPerDay' };

export function quota(userId, kind) {
  const cfg = settings();
  const limit = cfg[LIMIT_KEYS[kind]] ?? 0;
  const used = usedToday(userId, kind);
  return { used, limit, left: Math.max(0, limit - used) };
}

export function assertQuota(userId, kind, isAdmin = false) {
  if (!aiInfo().enabled) throw new AiUnavailable('AI is not set up on the server yet.');
  const cap = settings().monthlyTokenCapK * 1000;
  if (cap > 0 && monthTokens() >= cap) throw new QuotaError('The group has used this month\'s AI allowance. It resets on the 1st, or Elliot can raise it in Admin.');
  if (isAdmin) return;
  const q = quota(userId, kind);
  if (q.left <= 0) throw new QuotaError(`Daily limit reached (${q.limit}). It resets at midnight.`);
  if (kind !== 'grade' && usedTodayAll() >= settings().aiDailyBudget) throw new QuotaError('The group has used today\'s AI budget. Try again tomorrow.');
}

function logUsage(userId, kind, inTok, outTok, ok) {
  db.prepare('INSERT INTO ai_usage(user_id, kind, at, input_tokens, output_tokens, ok) VALUES(?,?,?,?,?,?)')
    .run(userId, kind, now(), inTok || 0, outTok || 0, ok ? 1 : 0);
}

// ---------- core call: JSON out ----------
/**
 * @param {object} o
 * @param {string} o.system
 * @param {string} o.prompt user text
 * @param {object} o.schema JSON schema of the output
 * @param {'low'|'medium'|'high'} [o.effort]
 * @param {number} [o.maxTokens]
 * @param {{mime:string, base64:string}[]} [o.files] PDFs or images to attach
 */
export async function aiJson({ system, prompt, schema, effort = 'medium', maxTokens = 32000, files = [], userId = null, kind = 'misc' }) {
  const info = aiInfo();
  if (!info.enabled) throw new AiUnavailable('AI is not set up on the server yet.');
  try {
    const { json, inTok, outTok } = PROVIDER === 'claude'
      ? await claudeJson({ system, prompt, schema, effort, maxTokens, files })
      : await geminiJson({ system, prompt, schema, effort, maxTokens, files });
    logUsage(userId, kind, inTok, outTok, true);
    return json;
  } catch (e) {
    logUsage(userId, kind, 0, 0, false);
    lastError = { at: now(), kind, message: String(e.message || e).slice(0, 500) };
    console.error(`[ai] ${kind} failed: ${lastError.message}`);
    throw e;
  }
}

async function claudeJson({ system, prompt, schema, effort, maxTokens, files }) {
  const content = [];
  for (const f of files) {
    if (f.mime === 'application/pdf') {
      content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: f.base64 } });
    } else if (/^image\/(png|jpeg|gif|webp)$/.test(f.mime)) {
      content.push({ type: 'image', source: { type: 'base64', media_type: f.mime, data: f.base64 } });
    }
  }
  content.push({ type: 'text', text: prompt });
  const stream = anthropic.beta.messages.stream({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort, format: { type: 'json_schema', schema } },
    system,
    messages: [{ role: 'user', content }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') throw new Error('The AI declined this request.');
  if (msg.stop_reason === 'max_tokens') throw new Error('The AI ran out of room. Try a shorter piece of material.');
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { json: JSON.parse(text), inTok: msg.usage?.input_tokens, outTok: msg.usage?.output_tokens };
}

// Gemini: the configured model, or the one we discovered when the default was retired.
function geminiModel() {
  if (process.env.AI_MODEL) return process.env.AI_MODEL;
  return db.prepare('SELECT v FROM kv WHERE k = ?').get('geminiModel')?.v || 'gemini-2.5-flash';
}

/** Ask Google which models this key can use and pick the newest stable Flash model. */
async function discoverGeminiModel() {
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
    headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY }, signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) return null;
  const names = ((await r.json()).models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''))
    .filter((n) => /flash/.test(n) && !/(image|tts|audio|live|embedding|vision|8b|lite|thinking)/.test(n));
  const ver = (n) => parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
  const unstable = (n) => (/(preview|exp)/.test(n) ? 1 : 0);
  names.sort((a, b) => unstable(a) - unstable(b) || ver(b) - ver(a) || a.length - b.length);
  const pick = names[0] || null;
  if (pick) db.prepare('INSERT INTO kv(k, v) VALUES(?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run('geminiModel', pick);
  return pick;
}

function parseJsonText(text) {
  const t = text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '').trim();
  try { return JSON.parse(t); } catch { /* fall through */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error('The AI reply was not valid JSON.');
}

async function geminiJson({ system, prompt, schema, effort, maxTokens, files }) {
  const parts = [];
  for (const f of files) parts.push({ inline_data: { mime_type: f.mime, data: f.base64 } });
  parts.push({ text: prompt + '\n\nReply with JSON only, matching this schema:\n' + JSON.stringify(schema) });
  // Thinking tokens count against maxOutputTokens, so leave plenty of room and cap thinking on 2.5 models.
  const outTokens = Math.min(65536, Math.max(maxTokens, 16384));
  const body = (model, { withSchema, withThinking }) => ({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseMimeType: 'application/json',
      maxOutputTokens: outTokens,
      ...(withSchema ? { responseJsonSchema: schema } : {}),
      ...(withThinking && /2\.5/.test(model) ? { thinkingConfig: { thinkingBudget: effort === 'low' ? 512 : 2048 } } : {}),
    },
  });
  const call = (model, opts) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify(body(model, opts)),
    signal: AbortSignal.timeout(240000),
  });
  // Free tier: back off and retry when Google says "too many requests" or is briefly overloaded.
  const withRetry = async (model, opts) => {
    for (let attempt = 0; ; attempt++) {
      const r = await call(model, opts);
      if ((r.status !== 429 && r.status !== 503) || attempt >= 2) return r;
      const wait = Math.min(30, Number(r.headers.get('retry-after')) || 8 * (attempt + 1));
      await new Promise((ok) => setTimeout(ok, wait * 1000));
    }
  };
  // Try the full request, then simpler variants if this model rejects a field.
  const variants = [{ withSchema: true, withThinking: true }, { withSchema: false, withThinking: true }, { withSchema: false, withThinking: false }];
  let model = geminiModel();
  let res, errText = '';
  for (let round = 0; round < 2; round++) {
    for (const v of variants) {
      res = await withRetry(model, v);
      if (res.status !== 400) break;
      errText = await res.text();
    }
    // Model retired or unknown: discover a current one and try again once.
    if ((res.status === 404 || (res.status === 400 && /not (found|supported)/i.test(errText))) && round === 0 && !process.env.AI_MODEL) {
      const found = await discoverGeminiModel();
      if (found && found !== model) { model = found; continue; }
    }
    break;
  }
  if (res.status === 429) throw new Error('The free Gemini allowance is used up for now. Try again later.');
  if (!res.ok) {
    const raw = errText || await res.text();
    let msg = raw;
    try { msg = JSON.parse(raw).error?.message || raw; } catch { /* not JSON */ }
    throw new Error(`Gemini error ${res.status} (model ${model}): ${String(msg).slice(0, 300)}`);
  }
  const data = await res.json();
  const cand = data.candidates?.[0];
  if (!cand) throw new Error(`Gemini returned no answer (${data.promptFeedback?.blockReason || 'no candidates'}).`);
  if (cand.finishReason === 'SAFETY' || cand.finishReason === 'PROHIBITED_CONTENT') throw new Error('The AI declined this request.');
  const text = (cand.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
  if (!text.trim()) throw new Error(`Gemini returned an empty answer (finish reason ${cand.finishReason}).`);
  let json;
  try { json = parseJsonText(text); } catch (e) {
    throw new Error(cand.finishReason === 'MAX_TOKENS' ? 'The AI ran out of room before finishing.' : e.message);
  }
  return { json, inTok: data.usageMetadata?.promptTokenCount, outTok: (data.usageMetadata?.candidatesTokenCount || 0) + (data.usageMetadata?.thoughtsTokenCount || 0) };
}

// ---------- schemas ----------
const CARD_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['cards'],
  properties: {
    cards: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['tile', 'type', 'prompt', 'answer', 'options', 'points', 'marks', 'unit', 'tolerance', 'explain', 'quote'],
        properties: {
          tile: { type: 'string', description: 'tile id from the list' },
          type: { type: 'string', enum: ['flash', 'mcq', 'short', 'calc'] },
          prompt: { type: 'string' },
          answer: { type: 'string' },
          options: { type: 'array', items: { type: 'string' }, description: 'mcq: exactly 4 options including the answer; otherwise empty' },
          points: { type: 'array', items: { type: 'string' }, description: 'short: marking points, 1 mark each; otherwise empty' },
          marks: { type: 'integer' },
          unit: { type: 'string', description: 'calc: unit, otherwise empty' },
          tolerance: { type: 'number', description: 'calc: absolute tolerance, otherwise 0' },
          explain: { type: 'string' },
          quote: { type: 'string', description: 'short quote from the material this card is based on' },
        },
      },
    },
  },
};

const CARD_RULES = `Card rules:
- One idea per card, short enough to read on a phone. British spelling.
- Mix types: about 40% flash (prompt is a question or term, answer is 1-3 sentences), 30% mcq (exactly 4 options, plausible distractors based on common mistakes, similar lengths, answer copied exactly from options), 20% short (IB command terms: Define, Outline, Describe, Explain; marks 2-4 with one marking point per mark), and calc only where the material has a formula or numbers (answer is just the number as a string, with unit and tolerance).
- Every card must be answerable from the material. Do not invent facts that contradict it. Use IB wording for definitions.
- explain: 1-2 sentences on why the answer is right or the trap to avoid; for calc, show the working.
- quote: a short exact quote from the material the card comes from.
- Skip admin text, page numbers, instructions to students and anything that is not examinable content.`;

export async function generateCards({ subject, tiles, fixedTile, title, text, files = [], count, userId }) {
  const tileList = tiles.map((t) => `- ${t.slug}: ${t.name}`).join('\n');
  const system = `You write revision cards for IB Diploma students preparing for a school test in ${subject.name}. Output JSON only, matching the schema.`;
  const prompt = `${CARD_RULES}

Topic tiles for this subject (use the id in "tile"):
${tileList}
${fixedTile ? `\nAll cards must use tile "${fixedTile.slug}" (${fixedTile.name}).` : '\nAssign each card to the best-fitting tile. If the material is not about any tile, return fewer cards rather than forcing a fit.'}

Write about ${count} cards from this material, titled "${title}".
<material>
${text || '(see the attached file)'}
</material>`;
  const out = await aiJson({ system, prompt, schema: CARD_SCHEMA, effort: 'medium', maxTokens: 32000, files, userId, kind: 'generate' });
  return out.cards || [];
}

const GRADE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['score', 'feedback', 'hit', 'missed'],
  properties: {
    score: { type: 'integer', description: 'marks awarded, 0 to max' },
    feedback: { type: 'string', description: 'one or two sentences to the student, direct and specific' },
    hit: { type: 'array', items: { type: 'string' }, description: 'marking points the answer earned' },
    missed: { type: 'array', items: { type: 'string' }, description: 'marking points it missed' },
  },
};

export async function gradeShort({ subject, card, given, userId }) {
  const d = JSON.parse(card.data || '{}');
  const marks = d.marks || (d.points?.length) || 2;
  const system = `You are an IB ${subject.name} examiner marking one short answer. Be fair and consistent with an IB markscheme: award a mark for each marking point that is clearly present, accept equivalent wording and valid examples, do not reward vague or irrelevant text. Output JSON only.`;
  const prompt = `Question [${marks} marks]: ${card.prompt}
Marking points: ${(d.points || []).map((p, i) => `\n${i + 1}. ${p}`).join('') || '(none listed)'}
Model answer: ${card.answer}

Student answer:
<answer>
${given.slice(0, 4000)}
</answer>

Return the score (0 to ${marks}), which points were hit and missed, and short feedback.`;
  const out = await aiJson({ system, prompt, schema: GRADE_SCHEMA, effort: 'low', maxTokens: 4000, userId, kind: 'grade' });
  out.score = Math.max(0, Math.min(marks, Math.round(out.score)));
  out.marks = marks;
  return out;
}

const MARK_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['questions', 'overall'],
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['id', 'score', 'feedback'],
        properties: {
          id: { type: 'string' },
          score: { type: 'number' },
          feedback: { type: 'string', description: 'what earned marks, what was missing, one improvement' },
        },
      },
    },
    overall: { type: 'string', description: '2-4 sentences: strengths, the weakest topics, what to revise first' },
  },
};

export async function markMock({ subject, paper, answers, source, userId }) {
  const qs = [];
  for (const sec of paper.sections) for (const cs of sec.cases) for (const q of cs.questions) {
    qs.push(`--- Question ${q.id} [${q.marks} marks] (case: ${cs.title}) type=${q.type}
${q.prompt}
Markscheme:
${(q.markscheme || []).join('\n')}
${q.model ? `Model answer: ${q.model}` : ''}${q.answer ? `\nCorrect final answer: ${q.answer}${q.unit ? ' ' + q.unit : ''}` : ''}
Student answer:
<answer id="${q.id}">
${String(answers[q.id] || '').slice(0, 12000) || '(blank)'}
</answer>`);
  }
  const cases = paper.sections.flatMap((s) => s.cases.map((c) => `## ${c.title}\n${c.text}`)).join('\n\n');
  const system = `You are an experienced IB ${subject.name} examiner marking a practice paper. Mark strictly to the markscheme and IB markbands, accepting equivalent wording and valid points not listed if they are correct and relevant. For calculations, give the method mark(s) when working is shown even if the final answer is wrong. A blank answer scores 0. Output JSON only.`;
  const prompt = `Case studies:
${cases}

${source ? `Course material the questions are based on (for checking facts):\n<material>\n${source}\n</material>\n` : ''}
Mark every question:
${qs.join('\n\n')}`;
  return aiJson({ system, prompt, schema: MARK_SCHEMA, effort: 'medium', maxTokens: 32000, userId, kind: 'mockmark' });
}

const PAPER_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['title', 'cases'],
  properties: {
    title: { type: 'string' },
    cases: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['title', 'text', 'questions'],
        properties: {
          title: { type: 'string' },
          text: { type: 'string', description: 'case study / stimulus text; empty if not needed' },
          questions: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['id', 'tile', 'type', 'prompt', 'marks', 'markscheme', 'model', 'answer', 'unit'],
              properties: {
                id: { type: 'string', description: 'e.g. 1a' },
                tile: { type: 'string' },
                type: { type: 'string', enum: ['short', 'calc', 'essay'] },
                prompt: { type: 'string' },
                marks: { type: 'integer' },
                markscheme: { type: 'array', items: { type: 'string' } },
                model: { type: 'string' },
                answer: { type: 'string', description: 'calc only: final number, otherwise empty' },
                unit: { type: 'string' },
              },
            },
          },
        },
      },
    },
  },
};

export async function generateMock({ subject, tiles, minutes, total, examples, source, userId }) {
  const system = `You write realistic IB Diploma ${subject.name} practice papers for a school semester test, with precise markschemes. Output JSON only.`;
  const prompt = `Write a ${minutes}-minute practice paper worth exactly ${total} marks for "${subject.name}".
Cover the topic tiles below in proportion to their importance, tagging each question with its tile id. Use IB command terms and mark allocations, realistic stimulus or case material, and at least one longer extended-response question if the subject uses them. Questions must be answerable from the course material.

Tiles:
${tiles.map((t) => `- ${t.slug}: ${t.name}`).join('\n')}

Examples of questions from the class bank (style reference, do not copy):
${examples}

${source ? `Course material:\n<material>\n${source}\n</material>` : ''}`;
  return aiJson({ system, prompt, schema: PAPER_SCHEMA, effort: 'medium', maxTokens: 48000, userId, kind: 'mockgen' });
}
