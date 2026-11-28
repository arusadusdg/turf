// FSRS-4.5 scheduler (default weights). Stability is in days, times are in ms.
// Grades: 1 Again, 2 Hard, 3 Good, 4 Easy.

const W = [0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975, 0.031, 1.6474,
  0.1367, 1.0461, 2.1072, 0.0793, 0.3246, 1.587, 0.2272, 2.8755];
const DECAY = -0.5;
const FACTOR = 19 / 81;
const DAY = 86400000;
export const RETENTION = 0.9;

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Probability of recall after `elapsedMs`, for a card with stability `s` days. */
export function retrievability(s, elapsedMs) {
  if (!s || s <= 0) return 0;
  const t = Math.max(0, elapsedMs) / DAY;
  return Math.pow(1 + FACTOR * t / s, DECAY);
}

function initDifficulty(g) {
  return clamp(W[4] - (g - 3) * W[5], 1, 10);
}

function nextDifficulty(d, g) {
  const d1 = d - W[6] * (g - 3);
  return clamp(W[7] * initDifficulty(3) + (1 - W[7]) * d1, 1, 10);
}

function recallStability(d, s, r, g) {
  const hard = g === 2 ? W[15] : 1;
  const easy = g === 4 ? W[16] : 1;
  return s * (Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp(W[10] * (1 - r)) - 1) * hard * easy + 1);
}

function forgetStability(d, s, r) {
  return W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp(W[14] * (1 - r));
}

function intervalDays(s) {
  return (s / FACTOR) * (Math.pow(RETENTION, 1 / DECAY) - 1);
}

/**
 * Schedule a review.
 * @param prev existing review row ({stability, difficulty, last, reps, lapses}) or null for a new card
 * @param grade 1..4
 * @param at time of review (ms)
 * @param examAt optional exam time (ms): the next due date is capped so the card comes back before it
 */
export function schedule(prev, grade, at, examAt) {
  let s, d, reps, lapses;
  if (!prev) {
    s = W[grade - 1];
    d = initDifficulty(grade);
    reps = 1;
    lapses = grade === 1 ? 1 : 0;
  } else {
    const elapsed = at - prev.last;
    const r = retrievability(prev.stability, elapsed);
    d = nextDifficulty(prev.difficulty, grade);
    if (elapsed < DAY / 2) {
      // Same-session review: short-term update, small change in stability.
      const factor = grade === 1 ? 0.5 : grade === 2 ? 0.95 : grade === 3 ? 1.15 : 1.4;
      s = Math.max(0.05, prev.stability * factor);
    } else if (grade === 1) {
      s = Math.min(prev.stability, forgetStability(d, prev.stability, r));
    } else {
      s = recallStability(prev.difficulty, prev.stability, r, grade);
    }
    reps = prev.reps + 1;
    lapses = prev.lapses + (grade === 1 ? 1 : 0);
  }
  s = clamp(s, 0.02, 36500);

  let ivlMs;
  if (grade === 1) ivlMs = 10 * 60000;            // relearn in 10 minutes
  else if (grade === 2 && s < 1) ivlMs = 60 * 60000; // hard and fragile: an hour
  else ivlMs = Math.max(intervalDays(s) * DAY, 4 * 3600000);

  if (examAt && examAt > at) {
    // Make sure the card is seen again before the exam (halfway there at most).
    const cap = Math.max(20 * 60000, (examAt - at) / 2);
    ivlMs = Math.min(ivlMs, cap);
  }
  return { stability: s, difficulty: d, last: at, due: Math.round(at + ivlMs), reps, lapses };
}
