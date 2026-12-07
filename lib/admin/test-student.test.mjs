import test from 'node:test';
import assert from 'node:assert/strict';
import { readTestCommand, daysBefore, scenarios, resets, summarizeTestResult } from './test-student.ts';
import { hasAssignedTutor } from '../api/hasAssignedTutor.js';
import { shouldRouteToWelcome, EMPTY_INTAKE } from '../plan/intake.ts';

const today = '2026-12-06';
function command(args) {
  const form = new FormData();
  for (const [key,value] of Object.entries(args)) form.set(key, String(value));
  return readTestCommand(form, today);
}
const sample = { operation: 'seed', confirm: 'student@example.org', section: 'both', math: 0, rw: 100,
  count: 500, start: '2026-01-01', end: today };

test('all practice presets and boundary values are valid', () => {
  assert.equal(daysBefore('2024-03-01',1),'2024-02-29');
  for (const p of scenarios) {
    const result = command({ ...sample, ...p, start: daysBefore(today,p.days-1) });
    assert.ok(result.ok);
    assert.equal(result.options.count,p.count);
    assert.equal(result.options.math,p.math);
    assert.equal(result.options.rw,p.rw);
  }
  assert.equal(command(sample).ok,true);
  for (const section of ['math','rw']) assert.ok(command({ ...sample, section, count:1, start:today }).ok);
});

test('invalid or forged data cannot fall through to another command', () => {
  for (const patch of [{count:0},{count:501},{math:-1},{rw:101},{count:'1.5'},{math:''},{section:'act'},
    {operation:'__proto__'},{operation:'constructor'},{operation:''},{confirm:' '},{end:'2026-12-07'},
    {start:'2026-02-29'},{start:'2025-12-06'},{start:'2026-12-02',end:'2026-11-29'}]) {
    assert.equal(command({ ...sample,...patch }).ok,false,JSON.stringify(patch));
  }
});

test('every data operation needs confirmation and email is opt-in', () => {
  for (const operation of Object.keys(resets)) {
    assert.equal(command({operation}).ok,false);
    assert.deepEqual(command({...sample,operation,exam:'on'}).options, {resend:false});
    assert.equal(command({...sample,operation,resend:'on'}).options.resend, ['new','full','onboarding'].includes(operation));
  }
  assert.equal(command({operation:'mode',mode:'admin'}).ok,false);
  assert.deepEqual(command({ ...sample, operation:'mode',mode:'self' }).options,{mode:'self'});
  assert.match(summarizeTestResult('seed',{answers:15,correct:12,sessions:2,replaced:0}),/15 answers \(12 correct\) across 2 sessions/);
});

test('only the simulated self-study view opens onboarding with an assigned tutor', async () => {
  const query = { from:()=>query, select:()=>query, eq:()=>query, limit:()=>query, maybeSingle:()=>({data:{student_id:'a'}}) };
  for (const [mode, expected] of [[null,false],['self',true],['tutor',false]]) {
    const hasTutor = await hasAssignedTutor(query,'a',mode);
    const args = { hasTutor, intake:EMPTY_INTAKE, hasActivePlan:false, hasPracticeHistory:false };
    assert.equal(shouldRouteToWelcome(args),expected);
    assert.equal(shouldRouteToWelcome({ ...args,hasPracticeHistory:true }),false);
    assert.equal(shouldRouteToWelcome({ ...args,hasActivePlan:true }),false);
  }
  assert.equal(await hasAssignedTutor(null,'b','tutor'),true);
});
