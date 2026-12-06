import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVITY_MAX_DAYS,
  activityStartDay,
  parseSkillSort,
  parseStatsRange,
  parseStatsTab,
  rangeDays,
  rangeLabel,
  rangeStartIso,
  trendWeeks,
} from './stats-view.ts';

const NOW = Date.UTC(2026, 11, 6, 12, 0, 0); // 2026-12-06T12:00Z

test('parseStatsTab accepts known tabs and falls back to overview', () => {
  assert.equal(parseStatsTab('skills'), 'skills');
  assert.equal(parseStatsTab(['trend', 'skills']), 'trend');
  assert.equal(parseStatsTab('tests'), 'tests');
  assert.equal(parseStatsTab('nope'), 'overview');
  assert.equal(parseStatsTab(undefined), 'overview');
});

test('parseStatsRange defaults to all time', () => {
  assert.equal(parseStatsRange('90'), '90');
  assert.equal(parseStatsRange(['30', '90']), '30');
  assert.equal(parseStatsRange('all'), 'all');
  assert.equal(parseStatsRange('365'), 'all');
  assert.equal(parseStatsRange(undefined), 'all');
});

test('parseSkillSort defaults to grouped by domain', () => {
  assert.equal(parseSkillSort('accuracy'), 'accuracy');
  assert.equal(parseSkillSort('weakest'), 'domain');
  assert.equal(parseSkillSort(undefined), 'domain');
});

test('range length, label and start', () => {
  assert.equal(rangeDays('all'), null);
  assert.equal(rangeDays('90'), 90);
  assert.equal(rangeLabel('30'), 'Last 30 days');
  assert.equal(rangeStartIso('all', NOW), null);
  assert.equal(rangeStartIso('30', NOW), '2026-11-06T12:00:00.000Z');
});

test('the daily chart never reaches back further than its cap', () => {
  // 30 days ending today → starts 29 days back.
  assert.equal(activityStartDay('30', NOW), '2026-11-07');
  const capped = new Date(NOW - (ACTIVITY_MAX_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  assert.equal(activityStartDay('90', NOW), capped);
  assert.equal(activityStartDay('all', NOW), capped);
});

test('trendWeeks follows a fixed range', () => {
  assert.equal(trendWeeks('30', null, NOW), 5);
  assert.equal(trendWeeks('90', '2020-01-01', NOW), 13);
});

test('trendWeeks for all time runs from the first answer, within bounds', () => {
  assert.equal(trendWeeks('all', null, NOW), 13);            // no answers yet
  assert.equal(trendWeeks('all', '2026-12-01', NOW), 13);    // a new student still gets a quarter
  assert.equal(trendWeeks('all', '2026-06-07', NOW), 27);    // 26 weeks and a half-day
  assert.equal(trendWeeks('all', '2020-01-01', NOW), 104);   // capped at two years
  assert.equal(trendWeeks('all', 'not-a-date', NOW), 13);
});
