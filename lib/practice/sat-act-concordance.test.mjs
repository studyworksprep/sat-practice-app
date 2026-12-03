import assert from 'node:assert/strict';
import test from 'node:test';
import { actToSat, concord, satToAct, SCALES, tableKeys } from './sat-act-concordance.ts';

test('Table A2: ACT Composite → SAT Total gives the starred score and the printed range', () => {
  assert.deepEqual(actToSat('total', 36), { score: 1590, range: [1570, 1600] });
  assert.deepEqual(actToSat('total', 33), { score: 1460, range: [1450, 1480] });
  assert.deepEqual(actToSat('total', 28), { score: 1310, range: [1300, 1320] });
  assert.deepEqual(actToSat('total', 27), { score: 1280, range: [1260, 1290] });
  assert.deepEqual(actToSat('total', 19), { score: 1010, range: [990, 1020] });
  assert.deepEqual(actToSat('total', 9), { score: 590, range: [590, 610] });
});

test('Table A1: SAT Total → ACT Composite, row by row at the boundaries', () => {
  assert.equal(satToAct('total', 1600)?.score, 36);
  assert.equal(satToAct('total', 1570)?.score, 36);
  assert.equal(satToAct('total', 1560)?.score, 35);
  assert.equal(satToAct('total', 1260)?.score, 27);
  assert.equal(satToAct('total', 1250)?.score, 26);
  assert.equal(satToAct('total', 990)?.score, 19);
  assert.equal(satToAct('total', 590)?.score, 9);
  assert.equal(satToAct('total', 1200)?.range, null);
});

test('Tables B1/B2: SAT Math ↔ ACT Math', () => {
  assert.equal(satToAct('math', 800)?.score, 36);
  assert.equal(satToAct('math', 790)?.score, 35);
  assert.equal(satToAct('math', 700)?.score, 30);
  assert.equal(satToAct('math', 510)?.score, 19);
  assert.equal(satToAct('math', 260)?.score, 10);
  assert.deepEqual(actToSat('math', 35), { score: 780, range: null });
  assert.equal(actToSat('math', 26)?.score, 610);
  assert.equal(actToSat('math', 17)?.score, 470);
  assert.equal(actToSat('math', 10)?.score, 260);
});

test('Tables C1/C2: SAT ERW ↔ ACT English + Reading sum', () => {
  assert.equal(satToAct('rw', 800)?.score, 72);
  assert.equal(satToAct('rw', 700)?.score, 64);
  assert.equal(satToAct('rw', 530)?.score, 40);
  assert.equal(satToAct('rw', 280)?.score, 14);
  assert.equal(actToSat('rw', 72)?.score, 790);
  assert.equal(actToSat('rw', 65)?.score, 700);
  assert.equal(actToSat('rw', 57)?.score, 650);
  assert.equal(actToSat('rw', 14)?.score, 280);
});

test('C2 row 40 follows the College Board copy (530), which agrees with C1', () => {
  assert.equal(actToSat('rw', 40)?.score, 530);
  assert.equal(satToAct('rw', 530)?.score, 40);
  assert.equal(actToSat('rw', 39)?.score, 520);
});

test('C2 starred rows: where two ACT sums share an SAT score, C1 picks the starred one', () => {
  for (const [act, sat] of [[64, 700], [61, 680], [58, 660], [55, 640], [54, 630], [51, 610], [46, 580], [42, 540], [37, 500]]) {
    assert.equal(actToSat('rw', act)?.score, sat, `C2 ${act}`);
    assert.equal(satToAct('rw', sat)?.score, act, `C1 ${sat}`);
  }
});

test('off the table and off the scale return null', () => {
  assert.equal(satToAct('total', 580), null);
  assert.equal(satToAct('total', 1605), null);
  assert.equal(satToAct('total', 1215), null);
  assert.equal(actToSat('total', 8), null);
  assert.equal(actToSat('total', 37), null);
  assert.equal(actToSat('total', 27.5), null);
  assert.equal(satToAct('math', 250), null);
  assert.equal(actToSat('math', 9), null);
  assert.equal(satToAct('rw', 270), null);
  assert.equal(actToSat('rw', 13), null);
  assert.equal(actToSat('rw', 73), null);
  assert.equal(satToAct('total', Number.NaN), null);
});

test('concord routes by the source test', () => {
  assert.deepEqual(concord('total', 'act', 30), actToSat('total', 30));
  assert.deepEqual(concord('total', 'sat', 1370), satToAct('total', 1370));
});

// ── Structural checks: catch a mistyped row ──────────────────────────

const MEASURES = ['total', 'math', 'rw'];

test('SAT → ACT tables cover every 10-point SAT score from their floor to the top, without gaps', () => {
  const floors = { total: 590, math: 260, rw: 280 };
  for (const m of MEASURES) {
    const keys = tableKeys('satToAct', m);
    const expected = [];
    for (let s = floors[m]; s <= SCALES[m].sat.max; s += 10) expected.push(s);
    assert.deepEqual(keys, expected, m);
  }
});

test('ACT → SAT tables cover every ACT score from their floor to the top', () => {
  const floors = { total: 9, math: 10, rw: 14 };
  for (const m of MEASURES) {
    const keys = tableKeys('actToSat', m);
    const expected = [];
    for (let a = floors[m]; a <= SCALES[m].act.max; a++) expected.push(a);
    assert.deepEqual(keys, expected, m);
  }
});

test('every table is monotonic: a higher score never concords lower', () => {
  for (const m of MEASURES) {
    let prev = -Infinity;
    for (const s of tableKeys('satToAct', m)) {
      const act = satToAct(m, s).score;
      assert.ok(act >= prev, `${m} SAT ${s}`);
      prev = act;
    }
    prev = -Infinity;
    for (const a of tableKeys('actToSat', m)) {
      const sat = actToSat(m, a).score;
      assert.ok(sat >= prev, `${m} ACT ${a}`);
      prev = sat;
    }
  }
});

test('A2 ranges are exactly the SAT scores A1 sends to that composite, and hold the single score', () => {
  for (const a of tableKeys('actToSat', 'total')) {
    const { score, range } = actToSat('total', a);
    const inverse = tableKeys('satToAct', 'total').filter((s) => satToAct('total', s).score === a);
    assert.deepEqual(range, [Math.min(...inverse), Math.max(...inverse)], `ACT ${a}`);
    assert.ok(score >= range[0] && score <= range[1], `ACT ${a}`);
  }
});

test('A2 and B2 single scores are the starred A1/B1 rows: they convert back to the same ACT score', () => {
  for (const m of ['total', 'math']) {
    for (const a of tableKeys('actToSat', m)) {
      assert.equal(satToAct(m, actToSat(m, a).score).score, a, `${m} ACT ${a}`);
    }
  }
});
