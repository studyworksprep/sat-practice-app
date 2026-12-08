// Pure, injectable randomness for repeatable test scenarios. No answer key
// or question data crosses the server-action boundary.
import { gradeSprAnswer, toStrictNumber } from '../practice/spr-grade.mjs';
import { chooseModule2Route, resolveRoute } from '../practice-test/adaptive-routing.js';
import { scaleSectionScoreWithLookup, type ScoreConversionRow } from '../practice-test/scoring.ts';
import type { SubjectCode, RouteCode } from '../types/practice';

import type { Profile } from './simulation-scenarios';

export type Bank = 'sat' | 'act';
export type Topic = { section: string; skill: string };
export type Item = Topic & {
  id: string;
  difficulty: number; // normalized to -1 (easiest) through 1 (hardest)
  choices: { value: string; correct: boolean }[];
  numeric?: unknown;
  itemId?: string;
};
export type History = Topic & { correct: boolean };
export class SimulationError extends Error {}

export function ability(history: History[], override?: number, profile: Profile = 'recent') {
  const stats = new Map<string, { total: number; hits: number }>();
  for (const row of history) {
    for (const key of ['all', row.section, row.section + '/' + row.skill]) {
      const count = stats.get(key) ?? { total: 0, hits: 0 };
      count.total++;
      if (row.correct) count.hits++;
      stats.set(key, count);
    }
  }
  // Sparse skills borrow evidence from the section and overall history.
  function mean(key: string, prior: number, weight: number) {
    const stat = stats.get(key);
    return stat ? (stat.hits + prior * weight) / (stat.total + weight) : prior;
  }
  const overall = mean('all', 0.7, 8);
  return (item: Topic & { difficulty: number }, index = 0, total = 1) => {
    const section = mean(item.section, overall, 10);
    const local = mean(item.section + '/' + item.skill, section, 6);
    const base = override == null ? local : override / 100 + (local - overall) * 0.5;
    const lean = profile === 'math' ? 1 : profile === 'verbal' ? -1 : 0;
    const bias = item.section === 'science' ? 0 : (item.section === 'math' ? 1 : -1) * lean * 0.18;
    const position = index / Math.max(1, total - 1);
    const pattern = profile === 'uneven' ? (Math.floor(index / 3) % 2 ? -0.28 : 0.16)
      : profile === 'pace' ? -0.55 * Math.max(0, position - 0.55) / 0.45 : 0;
    return Math.min(0.99, Math.max(0.03, base + bias + pattern - item.difficulty * 0.17));
  };
}

function accepted(key: unknown): string {
  if (key == null) return '';
  if (Array.isArray(key)) return accepted(key[0]);
  if (typeof key !== 'object') return String(key).trim();
  const { text, number } = key as { text?: string; number?: number };
  if (text) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return accepted(parsed[0]);
    } catch { /* A single typed answer. */ }
    return text.trim();
  }
  return accepted(number);
}

export function numericResponse(key: unknown, right: boolean, random = Math.random) {
  const answer = accepted(key);
  const n = toStrictNumber(answer);
  if (!answer || !gradeSprAnswer(answer, key)) throw new SimulationError('An item has no usable numeric answer.');
  if (right) return answer;
  const delta = random() < 0.5 ? -1 : 1;
  const options = [n + delta, -n, n / 2, n * 2, n - delta, 0, 10, 100];
  for (const x of options) {
    const choice = String(Number(x.toFixed(3)));
    if (Number.isFinite(x) && !gradeSprAnswer(choice, key)) return choice;
  }
  throw new SimulationError('Unable to generate a distinct numeric answer.');
}

// Keep the original question order, including for passage groups. With
// a fixed quota, place hits on likelier items with a little variation.
export function selectHits(probabilities: number[], count?: number, random = Math.random) {
  if (count != null && (!Number.isInteger(count) || count < 0 || count > probabilities.length)) {
    throw new SimulationError('Invalid question count.');
  }
  const ranked = probabilities.map((p, index) => ({ index, rank: p + 0.65 * (random() - 0.5) }));
  const quota = count ?? Math.floor(probabilities.reduce((total, p) => total + p, 0) + random());
  return new Set(ranked.sort((a, b) => b.rank - a.rank).slice(0, quota).map(r => r.index));
}

export function answers(items: Item[], predict: ReturnType<typeof ability>, count?: number,
  random = Math.random, limitMs?: number, profile: Profile = 'recent') {
  if (!items.length) throw new SimulationError('Invalid question count.');
  const hits = selectHits(items.map((item, i) => predict(item, i, items.length)), count, random);
  const rows = items.map((item, i) => {
    const correct = hits.has(i);
    const candidates = item.choices.filter(c => c.correct === correct);
    const response = item.numeric != null ? numericResponse(item.numeric, correct, random)
      : candidates[Math.floor(random() * candidates.length)]?.value;
    if (!response || (item.numeric == null && !item.choices.some(c => c.correct))) {
      throw new SimulationError('A question has an incomplete answer key. No changes saved.');
    }
    const pace = profile === 'pace' ? (i / items.length >= 0.75 ? 0.22 : 1.65)
      : profile === 'uneven' ? (i % 2 ? 0.52 : 1.45) : 1;
    const ms = Math.round(1000 * pace * (42 + item.difficulty * 12 + random() * 30 + (correct ? 0 : 8)));
    return { id: item.id, item: item.itemId, response, correct, ms };
  });
  const total = rows.reduce((sum, r) => sum + r.ms, 0);
  if (limitMs && total > limitMs) {
    for (const r of rows) r.ms = Math.floor(r.ms * limitMs * 0.96 / total);
  }
  return rows;
}

export type SatModule = { id: string; subject_code: string; module_number: number; route_code: string;
  time_limit_seconds: number; items: Item[] };

export function satSection(modules: SatModule[], subject: SubjectCode, threshold: number | null,
  lookupRows: ScoreConversionRow[], target: number) {
  const available = modules.filter(m => m.subject_code === subject && m.items.length);
  const first = available.find(m => m.module_number === 1 && m.route_code === 'std');
  if (!first) throw new SimulationError('The first SAT module is missing.');
  const seconds = available.filter(m => m.module_number === 2);
  const routes = new Set(seconds.map(m => m.route_code));
  let best: { cost: number; score: number; parts: { module: SatModule; hits: number }[] } | null = null;
  // Search attainable raw pairs only. For equally close scores prefer a
  // plausible split over an extreme swing between the two modules.
  for (let a = 0; a <= first.items.length; a++) {
    const preferred = chooseModule2Route({ subject, threshold, module1CorrectCount: a });
    const route = resolveRoute(routes, preferred) as RouteCode;
    const second = seconds.find(m => m.route_code === route);
    if (!second) continue;
    for (let b = 0; b <= second.items.length; b++) {
      const score = scaleSectionScoreWithLookup({ subject, m1Correct: a, m2Correct: b, route,
        totalItems: first.items.length + second.items.length, lookupRows });
      if (score == null) continue;
      const split = a / first.items.length - b / second.items.length;
      const cost = Math.abs(score - target) * 10 + Math.abs(split - (route === 'hard' ? 0.1 : -0.1))
        + 0.2 * Math.abs((a + b) / (first.items.length + second.items.length) - (target - 200) / 600);
      if (!best || cost < best.cost) best = { cost, score, parts: [{ module: first, hits: a }, { module: second, hits: b }] };
    }
  }
  if (!best) throw new SimulationError('No valid second SAT module is available.');
  return best;
}

export function actRaw(rows: { raw_score: number; scaled_score: number }[], total: number, target: number) {
  const valid = rows.filter(r => r.raw_score >= 0 && r.raw_score <= total && r.scaled_score >= 1 && r.scaled_score <= 36);
  if (!valid.length) throw new SimulationError('This ACT section has no usable score table. Choose another form.');
  const distance = (r: typeof valid[number]) =>
    Math.abs(r.scaled_score - target) * 10 + Math.abs(r.raw_score / total - (target - 1) / 35);
  return valid.sort((a, b) => distance(a) - distance(b))[0];
}

// A sparse form-specific conversion table can put even the closest score
// far outside the requested range. Offer the achievable value before saving.
export function checkTargetGap(bank: Bank, targets: Record<string, number>, scores: Record<string, number>) {
  const names: Record<string, string> = {
    rw: 'Reading and Writing', math: 'Math', english: 'English', reading: 'Reading', science: 'Science',
  };
  const misses = Object.entries(scores)
    .filter(([section, score]) => Math.abs(score - targets[section]) > (bank === 'sat' ? 20 : 1))
    .map(([section, score]) => names[section] + ' ' + score + ' (requested ' + targets[section] + ')');
  if (misses.length) {
    throw new SimulationError('No attempt saved. The closest this form can score is ' + misses.join(', ')
      + '. Use the suggested score or choose another form.');
  }
}

export function prefixSize(total: number, progress = 100) {
  if (progress === 100) return total;
  if (total < 2) throw new SimulationError('Choose work with at least two items to simulate a partial attempt.');
  return Math.max(1, Math.min(total - 1, Math.round(total * progress / 100)));
}
