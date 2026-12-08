import test from 'node:test';
import assert from 'node:assert/strict';
import { ability, answers, actRaw, checkTargetGap, numericResponse, satSection } from './simulate-answers.ts';
import { buildSimulation } from './build-simulation.ts';
import { assignmentSections, readTargets } from './simulation-catalog.ts';
import { gradeSprAnswer } from '../practice/spr-grade.mjs';
import { scaleSectionScoreWithLookup } from '../practice-test/scoring.ts';
import { belongsToActSession } from '../practice-test/act-report.ts';
import { ACT_FORMAT_SPECS, parsePlan } from '../practice/act-test-plan.ts';

const item = { section: 'math', skill: 'linear', difficulty: 0,
  choices: [{value:'A', correct:true},{value:'B',correct:false}] };
const mock = values => ({
  from(name) {
    const data = values[name] ?? [];
    const builder = new Proxy({}, { get(_, key) {
      if (key === 'then') return resolve => resolve({data,error:null});
      return () => builder;
    }});
    return builder;
  },
});

test('questions are ranked by skill and difficulty and returned in their original order', () => {
  const recent = Array.from({length:20}, () => [
    {...item, correct:true}, {...item, skill:'circles',correct:false},
  ]).flat();
  const predict = ability(recent);
  assert.equal(ability([])(item),0.7);
  assert.ok(predict(item)>predict({...item,skill:'circles'}));
  const items = [ {...item,id:'circle',skill:'circles'}, {...item,id:'hard',difficulty:1},
    {...item,id:'easy',difficulty:-1} ];
  const rows = answers(items,predict,1,()=>0.5,90000);
  assert.deepEqual(rows.map(r => [r.id,r.response]),[['circle','B'],['hard','B'],['easy','A']]);
  assert.ok(rows.reduce((n,r)=>n+r.ms,0)<=90000);
  assert.throws(()=>answers([{...item,choices:[]}],predict,1));
});

test('numeric hits and misses grade correctly across alternate responses and tolerances', () => {
  for (const key of [{text:'["1/2","-0.5"]',number:0.5,tolerance:0.1},0,['3.25','13/4'],{number:0.6,tolerance:1}]) {
    for (const hit of [true,false]) assert.equal(gradeSprAnswer(numericResponse(key,hit),key),hit);
  }
});

test('SAT scores are attainable only on the selected route, including custom thresholds and conversions', () => {
  const modules = ['std','easy','hard'].map((route,i)=>({subject_code:'RW',module_number:i?2:1,
    id:route, route_code:route, items:Array(27).fill(item)}));
  const lookup = [{section:'reading_writing',module1_correct:19,module2_correct:17,scaled_score:670}];
  for (const target of [200,350,450,540,670,750,800]) {
    const {score,parts:[a,b]} = satSection(modules,'RW',19,lookup,target);
    assert.equal(b.module.id,a.hits>=19?'hard':'easy');
    assert.equal(score,scaleSectionScoreWithLookup({subject:'RW',m1Correct:a.hits,m2Correct:b.hits,
      route:b.module.id,lookupRows:lookup,totalItems:54}));
    assert.ok(Math.abs(score-target)<=10);
  }
  assert.throws(()=>satSection(modules.slice(0,1),'RW',19,[],700));
});

test('ACT chooses the nearest available raw score and rejects missing scales', () => {
  const rows=[{raw_score:20,scaled_score:23},{raw_score:22,scaled_score:26},{raw_score:50,scaled_score:25}];
  assert.equal(actRaw(rows,40,25).raw_score,22);
  assert.throws(()=>actRaw([],40,25));
});

test('assignment sections and valid targets come from the selected work', () => {
  assert.deepEqual(assignmentSections('act',['reading','english']),['english','reading']);
  assert.deepEqual(assignmentSections('sat','rw'),['rw']);
  assert.deepEqual(assignmentSections('sat','unknown'),[]);
  const fd = new FormData();
  const choice={kind:'sat',bank:'sat',sections:['math']};
  for (const v of ['','200.5','600.0','613','810','-100','__proto__']) {
    fd.set('math',v);
    assert.throws(()=>readTargets(choice,fd));
  }
  fd.set('math','650');fd.set('rw','700');
  assert.deepEqual(readTargets(choice,fd),{math:650});
  fd.set('math','37');
  assert.throws(()=>readTargets({...choice,bank:'act'},fd));
  fd.set('accuracy','101');
  assert.throws(()=>readTargets({kind:'set'},fd));
});

for(const format of ['classic','enhanced']) test(format+' ACT has linked choices and the right composite',async()=>{
  const questions=[], scales=[];
  const sections=Object.keys(ACT_FORMAT_SPECS[format].sections);
  for(const section of sections) {
    const n=ACT_FORMAT_SPECS[format].sections[section].released;
    for(let i=1;i<=n;i++) {
      const id=section+i;
      questions.push({id,section,category:'topic',difficulty:3,source_ordinal:i,
        act_answer_options:[{id:id+'a',is_correct:true},{id:id+'b',is_correct:false}]});
    }
    for(let raw=0;raw<=n;raw++)scales.push({section,raw_score:raw,scaled_score:1+Math.round(35*raw/n)});
  }
  const db=mock({act_questions:questions,act_score_conversion:scales});
  const choice={kind:'act',bank:'act',form:'test',format,sections};
  const targets={english:25,math:25,reading:25,science:1};
  const run=await buildSimulation(db,'student',choice,targets);
  let sum=0;
  for(const {plan,rows} of run.parts) {
    assert.deepEqual(rows.map(r=>r.id),plan.question_ids);
    assert.ok(rows.every(r=>r.response===r.id+(r.correct?'a':'b')));
    const raw=rows.filter(r=>r.correct).length;
    const score=scales.find(s=>s.section===plan.section&&s.raw_score===raw).scaled_score;
    assert.equal(run.scores[plan.section],score);
    if(format==='classic'||plan.section!=='science')sum+=score;
  }
  assert.equal(run.composite,Math.round(sum/(format==='classic'?4:3)));
  const partial=await buildSimulation(db,'student',{...choice,sections:['math']},targets);
  assert.equal(partial.composite,null);
  assert.equal(partial.parts.length,1);
});

test('ACT reports separate overlapping simulations of the same questions',()=>{
  const [section]=parsePlan([{section:'math',question_ids:['q'],session_id:'one',simulated:true}]);
  assert.equal(belongsToActSession('test_sim:one',section.session_id,section.simulated),true);
  assert.equal(belongsToActSession('test_sim:two','one',true),false);
  assert.equal(belongsToActSession('practice','one',true),false);
  assert.equal(belongsToActSession('test_sim:one','two'),false);
  assert.equal(belongsToActSession('practice_test','two'),true);
});

test('SAT assignment retains original pool order and all numeric and choice values',async()=>{
  const db=mock({assignments_v2:{question_ids:['b','a']},questions_v2:[
    {id:'a',question_type:'mcq',options:[{label:'A'},{label:'B'}],correct_answer:{option_label:'B'}},
    {id:'b',question_type:'spr',correct_answer:{text:'["4","4.0"]'}},
  ]});
  const run=await buildSimulation(db,'student',{kind:'set',bank:'sat',assignment:'work'},{accuracy:100});
  assert.deepEqual(run.parts[0].rows.map(r=>r.response),['4','B']);
});

test('assigned lessons keep current block IDs and answer snapshots for review',async()=>{
  const db=mock({lesson_blocks:[
    {id:'t',block_type:'text',content:{}},
    {id:'c',block_type:'check',content:{prompt:'One?',choices:['1','2'],correct_index:0}},
    {id:'n',block_type:'check',content:{input:'numeric',answer:'3',allow_retry:true}},
  ]});
  const run=await buildSimulation(db,'student',{kind:'lesson',bank:'sat',assignment:'a',form:'l'},{});
  assert.deepEqual(run.blocks,['t','c','n']);
  assert.equal(run.checks.c.attempts[0].question.prompt,'One?');
  assert.equal(run.checks.n.correct,true);
  for (const accuracy of [0,50,100]) {
    const lesson=await buildSimulation(db,'student',{kind:'lesson',bank:'sat',assignment:'a',form:'l'},{accuracy});
    assert.equal(Object.values(lesson.checks).filter(c=>c.attempts[0].correct).length,accuracy/50);
    assert.equal(lesson.checks.n.correct,true);
  }
});

test('large score gaps offer attainable alternatives before writing a report', () => {
  checkTargetGap('sat', {rw:600,math:700}, {rw:590,math:720});
  checkTargetGap('act', {math:25}, {math:24});
  assert.throws(() => checkTargetGap('sat',{rw:200,math:800},{rw:330,math:750}),
    /No attempt saved.*Reading and Writing 330.*Math 750/);
  assert.throws(() => checkTargetGap('act',{science:3},{science:5}),/Science 5/);
});
