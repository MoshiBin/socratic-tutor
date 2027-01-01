import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAnswer, createLesson, diagnosticLead, placementSummary, planQuestion, reviewsDue, skipQuestion, teach } from '../src/learning.js';
import { checksToConfirm, estimatedLevel, mapEvidence } from '../public/evidence.js';
import { openStore } from '../src/store.js';
import { questionSchema, conforms } from '../src/contracts.js';

const now = Date.UTC(2026, 0, 1);
const branches = [{ title: 'Foundations', skills: [{ title: 'Slope', goal: 'Find and interpret slope' }] }];
const grade = {
  verdict: 'correct', evidence: 'Explained a rate using changes on both axes.',
  independent: true, edgeCase: false, teachBack: false, misconception: null, resolved: [], suggestion: null
};

function attempt(lesson, options = {}) {
  lesson.pending = { ...planQuestion(lesson, now), ...options };
  applyAnswer(lesson, grade, now);
}

test('a provider echo appears once in the opening prompt, saved history and resume context', () => {
  const intro = diagnosticLead('');
  const echo = intro.replace('’', "'");
  const setup = 'Consider a machine running two guests.';
  const expected = intro + ' ' + setup;
  assert.equal(diagnosticLead(echo + ' ' + setup), expected);
  const store = openStore(':memory:');
  const lesson = createLesson('Virtualization', 4, branches);
  const tutor = { lead: intro + ' ' + echo + ' ' + setup, question: 'What is virtualization?', visual: null };
  lesson.pending = { ...planQuestion(lesson, now), ...tutor };
  store.save('lesson', 0, 'codex', lesson, { id: 'first', action: 'start', tutor }, now);
  const saved = store.detail('lesson');
  assert.equal(saved.lesson.pending.lead, expected);
  assert.equal(saved.history[0].tutor.lead, expected);
  assert.equal(store.recent('lesson')[0].tutor.lead, expected);
  store.close();
});

test('diagnose first, then require two unaided checks for each level gain', () => {
  const lesson = createLesson('Linear functions', 4, branches);
  for (let i = 0; i < 4; i++) attempt(lesson);
  assert.equal(lesson.phase, 'placement');
  assert.equal(lesson.skills[0].level, 3);
  lesson.phase = 'practice';
  attempt(lesson, { assisted: true });
  attempt(lesson);
  assert.equal(lesson.skills[0].level, 3);
  attempt(lesson);
  assert.equal(lesson.skills[0].level, 4);
  assert.equal(lesson.phase, 'final');
});

const broad = [
  { title: 'Foundations', skills: [
    { title: 'Coordinates', goal: 'Read a point', prerequisites: [1, 2] },
    { title: 'Slope', goal: 'Find a rate', prerequisites: [1, 1, 9] },
    { title: 'Intercept', goal: 'Find the starting value', prerequisites: [1] },
    { title: 'Linear model', goal: 'Build a line', prerequisites: [2, 3] }
  ] },
  { title: 'Applications', skills: [{ title: 'Projection', goal: 'Predict future values', prerequisites: [4] }] }
];

test('placement credits demonstrated reasoning beyond prompt difficulty and adapts the follow-up', () => {
  const lesson = createLesson('Lines', 5, broad);
  const strong = { ...grade, demonstratedLevel: 4, teachBack: true };
  for (let index = 0; index < 5; index++) {
    lesson.pending = { ...planQuestion(lesson, now), question: 'Scenario ' + index };
    if (index === 0) assert.equal(lesson.pending.level, 1);
    if (index === 1) assert.equal(lesson.pending.level, 2);
    if (index === 4) assert.equal(lesson.pending.level, 3);
    applyAnswer(lesson, index === 2 ? { ...strong, verdict: 'partial', demonstratedLevel: 3 } : {
      ...strong, relatedEvidence: [{ skill: 5, demonstratedLevel: 3, evidence: 'Explained extrapolation.' }]
    }, now);
  }
  assert.deepEqual(lesson.skills.map(skill => skill.level), [4, 0, 0, 0, 0]);
  assert.equal(lesson.skills[4].credit.length, 0);
  assert.equal(lesson.skills[4].probeLevel, 3);
  assert.equal(lesson.skills[2].credit.length, 0);
  assert.equal(lesson.skills[0].dueAt, now + 86400000);
  lesson.phase = 'practice';
  assert.equal(planQuestion(lesson, now).level, 5);
  lesson.focus = 2;
  lesson.pending = { ...planQuestion(lesson, now), question: 'Fresh problem' };
  assert.equal(lesson.pending.level, 4);
  applyAnswer(lesson, strong, now);
  assert.equal(lesson.skills[1].level, 4);
});

test('one answer gives an estimate, a miss clears it, and neither counts as progress', () => {
  const lesson = createLesson('Lines', 4, broad);
  const answer = (verdict, demonstratedLevel, extra) => {
    lesson.pending = { ...planQuestion(lesson, now), question: 'Scenario ' + lesson.attempts };
    applyAnswer(lesson, { ...grade, verdict, demonstratedLevel, evidence: verdict + ' evidence.', ...extra }, now);
  };
  answer('correct', 4, { relatedEvidence: [{ skill: 5, demonstratedLevel: 2, evidence: 'Mentioned a forecast.' }] });
  answer('partial', 4);
  answer('incorrect', 0);
  answer('incorrect', 0);
  assert.deepEqual(lesson.skills.map(estimatedLevel), [4, 3, 0, 0, 2]);
  assert.deepEqual(lesson.skills.map(skill => skill.level), [0, 0, 0, 0, 0]);
  assert.equal(checksToConfirm(lesson.skills[0]), 1);
  assert.equal(checksToConfirm(lesson.skills[1]), 2);
  assert.deepEqual(mapEvidence(lesson), { confirmed: 0, estimated: 3, unclear: 2, unused: 0, unchecked: 0, percent: null });
  const summary = placementSummary(lesson);
  assert.match(summary, /^From your answers — correct evidence\. partial evidence\. Estimated/);
  assert.match(summary, /Coordinates \(4\/5\), Slope \(3\/5\), Projection \(2\/5\)/);
  answer('incorrect', 0);
  assert.equal(estimatedLevel(lesson.skills[0]), 0);
  assert.equal(lesson.phase, 'placement');
});

test('the percentage waits for a level on every skill, and older lessons keep their estimates', () => {
  const lesson = createLesson('Lines', 4, broad);
  assert.deepEqual(mapEvidence(lesson), { confirmed: 0, estimated: 0, unclear: 0, unused: 0, unchecked: 5, percent: null });
  assert.match(placementSummary(lesson), /^Not checked yet — 5 skills\./);
  lesson.skills[0].checks = 1;
  assert.match(placementSummary(lesson), /^These few questions didn’t settle.*Not checked yet — 4 skills\./);
  lesson.skills[1].probeLevel = 3;
  assert.equal(estimatedLevel(lesson.skills[1]), 3);
  for (const skill of lesson.skills) skill.level = 2;
  assert.equal(mapEvidence(lesson).percent, 50);
  assert.equal(mapEvidence(lesson).estimated, 0);
});

test('the diagnostic climbs one level at a time, holds after a partial answer and drops two after a miss', () => {
  const levels = (verdicts, skills = branches) => {
    const lesson = createLesson('Lines', 4, skills);
    return verdicts.map((verdict, index) => {
      lesson.pending = { ...planQuestion(lesson, now), question: 'Scenario ' + index };
      applyAnswer(lesson, { ...grade, verdict, demonstratedLevel: verdict === 'correct' ? 4 : 0 }, now);
      return lesson.pending.level;
    });
  };
  assert.deepEqual(levels(['correct', 'correct', 'correct', 'correct']), [1, 2, 3, 4]);
  assert.deepEqual(levels(['correct', 'correct', 'incorrect', 'correct']), [1, 2, 3, 1]);
  assert.deepEqual(levels(['correct', 'partial', 'correct', 'correct']), [1, 2, 2, 3]);
  assert.deepEqual(levels(['correct', 'correct', 'correct', 'correct', 'correct'], broad), [1, 2, 2, 2, 3]);
});

test('a miss after a strong answer eases the practice that follows', () => {
  const lesson = createLesson('Slope', 4, branches);
  for (const verdict of ['correct', 'incorrect', 'incorrect', 'incorrect']) {
    lesson.pending = { ...planQuestion(lesson, now), question: 'Task ' + lesson.attempts };
    applyAnswer(lesson, { ...grade, verdict, demonstratedLevel: verdict === 'correct' ? 4 : 0 }, now);
  }
  lesson.phase = 'practice';
  assert.equal(planQuestion(lesson, now).level, 1);
});

test('skipping an unused skill records no miss, is not asked again and opens practice with help', async () => {
  const start = await teach(undefined, [], 'demo', { action: 'start', text: 'Linear functions', target: 4 }, now);
  let { lesson } = start;
  const turn = async (action, text = '') => {
    const result = await teach(lesson, [], 'demo', { action, text, skill: null }, now);
    lesson = result.lesson;
    return result.record;
  };
  const skipped = await turn('skip');
  assert.equal(skipped.grade, null);
  assert.equal(skipped.answered, null);
  assert.equal(lesson.attempts, 0);
  assert.equal(lesson.skills[0].checks, 0);
  assert.equal(lesson.skills[0].misses, 0);
  for (const skill of [2, 3, 4]) {
    assert.equal(lesson.pending.skill, skill);
    await turn('answer', solveDemoTask(lesson.pending));
  }
  assert.equal(lesson.pending.skill, 2);
  await turn('answer', solveDemoTask(lesson.pending));
  assert.equal(lesson.phase, 'placement');
  assert.equal(mapEvidence(lesson).unused, 1);
  assert.match(placementSummary(lesson), /New to you — Read coordinates\./);
  await turn('continue');
  assert.equal(lesson.pending.skill, 1);
  assert.equal(lesson.pending.assisted, true);
  assert.ok(lesson.pending.lead);
  await assert.rejects(turn('skip'), /only during the diagnostic/);
  await turn('answer', solveDemoTask(lesson.pending));
  assert.equal(lesson.skills[0].level, 0);
  assert.equal(lesson.skills[0].unused, undefined);
  assert.equal(lesson.pending.assisted, false);
});

test('the diagnostic ends early when every sampled skill is new', () => {
  for (const [skills, count] of [[branches, 1], [broad, 4]]) {
    const lesson = createLesson('Lines', 4, skills);
    for (let i = 0; i < count; i++) {
      assert.equal(lesson.phase, 'diagnostic');
      lesson.pending = planQuestion(lesson, now);
      skipQuestion(lesson, now);
    }
    assert.equal(lesson.phase, 'placement');
    assert.equal(lesson.focus, 1);
  }
  const lesson = createLesson('Slope', 4, branches);
  attempt(lesson, { question: 'First' });
  lesson.pending = planQuestion(lesson, now);
  skipQuestion(lesson, now);
  assert.equal(lesson.phase, 'placement');
  assert.equal(lesson.skills[0].unused, undefined);
});

test('an easy prompt alone cannot confer mastery and complete placement leads into the final', () => {
  for (const edgeCase of [false, true]) {
    const lesson = createLesson('Slope', 5, branches);
    for (let i = 0; i < 4; i++) {
      lesson.pending = { ...planQuestion(lesson, now), question: 'Task ' + i };
      applyAnswer(lesson, { ...grade, demonstratedLevel: 4, edgeCase: edgeCase && i === 3, teachBack: i === 0 }, now);
    }
    assert.equal(lesson.skills[0].level, edgeCase ? 5 : 4);
    assert.equal(lesson.phase, edgeCase ? 'final' : 'placement');
  }
});

test('a single advanced performance stays provisional until confirmed by a different recall task', () => {
  const lesson = createLesson('Slope', 4, branches);
  for (const [question, level, assisted] of [['Basic', 1, false], ['Advanced', 4, false], ['Advanced', 4, false], ['Guided', 4, true]]) {
    lesson.pending = { ...planQuestion(lesson, now), question, assisted };
    applyAnswer(lesson, { ...grade, demonstratedLevel: level }, now);
  }
  assert.equal(lesson.skills[0].level, 1);
  assert.equal(lesson.skills[0].credit.length, 1);
  lesson.phase = 'practice';
  lesson.pending = { ...planQuestion(lesson, now), question: 'New case' };
  assert.equal(lesson.pending.level, 4);
  applyAnswer(lesson, { ...grade, demonstratedLevel: 4 }, now);
  assert.equal(lesson.skills[0].level, 4);
  assert.equal(lesson.phase, 'final');
});

test('diagnostic stays in the first branch, preserves single-check evidence and filters invalid graph edges', () => {
  const lesson = createLesson('Lines', 4, broad);
  assert.deepEqual(lesson.skills.map(skill => skill.prerequisites), [[], [1], [1], [2, 3], [4]]);
  const probes = [];
  for (let index = 0; index < 5; index++) {
    const task = planQuestion(lesson, now);
    probes.push([task.skill, task.level]);
    attempt(lesson, { question: 'Probe ' + index });
  }
  assert.deepEqual(probes, [[1, 1], [2, 2], [3, 2], [4, 2], [1, 3]]);
  assert.equal(lesson.phase, 'placement');
  assert.equal(planQuestion(lesson, now + 86400000), null);
  assert.deepEqual(lesson.skills.map(skill => skill.level), [1, 0, 0, 0, 0]);
  assert.deepEqual(lesson.skills.map(skill => skill.credit.length), [0, 1, 1, 1, 0]);
  lesson.phase = 'practice';
  lesson.focus = 2;
  attempt(lesson, { question: 'Probe 1' });
  assert.equal(lesson.skills[1].level, 0);
  attempt(lesson, { question: 'A separate slope check' });
  assert.equal(lesson.skills[1].level, 1);
});

test('clarifications leave placement and misconceptions untouched', () => {
  const lesson = createLesson('Lines', 4, branches);
  lesson.pending = planQuestion(lesson, now);
  const original = structuredClone(lesson);
  applyAnswer(lesson, { ...grade, verdict: 'clarification' }, now);
  assert.deepEqual(lesson, original);
});

test('a guided response cannot clear an unresolved misconception or earn an adjacent recommendation', () => {
  const lesson = createLesson('Lines', 4, branches);
  lesson.phase = 'practice';
  lesson.pending = planQuestion(lesson, now);
  applyAnswer(lesson, { ...grade, verdict: 'incorrect', misconception: 'Height and slope are identical.' }, now);
  const correction = {
    ...grade, resolved: [1],
    suggestion: { title: 'Acceleration', relation: 'Adjacent', reason: 'Use the demonstrated rate calculation with velocity.' }
  };
  lesson.pending = planQuestion(lesson, now);
  assert.equal(lesson.pending.assisted, true);
  applyAnswer(lesson, correction, now);
  assert.equal(lesson.misconceptions[0].resolved, null);
  assert.equal(lesson.suggestions.length, 0);
  lesson.pending = planQuestion(lesson, now);
  applyAnswer(lesson, correction, now);
  assert.equal(lesson.misconceptions[0].resolved, 3);
  assert.equal(lesson.suggestions[0].attempt, 3);
  assert.equal(lesson.suggestions[0].evidence, grade.evidence);
});

test('review uses a fresh check, protects the pending review and resumes the previous focus', async () => {
  const lesson = createLesson('Lines', 4, broad);
  lesson.phase = 'practice';
  lesson.focus = 2;
  Object.assign(lesson.skills[0], { level: 4, dueAt: now });
  assert.equal(reviewsDue(lesson, now - 1).length, 0);
  lesson.pending = planQuestion(lesson, now);
  assert.equal(lesson.pending.mode, 'review');
  await assert.rejects(teach(lesson, [], 'demo', { action: 'focus', skill: 3 }, now), /Finish this question/);
  applyAnswer(lesson, grade, now);
  assert.equal(lesson.skills[0].dueAt, now + 3 * 86400000);
  assert.equal(planQuestion(lesson, now).skill, 2);
});

test('every skill is checked in the final before one combined problem, with missed areas revisited once', () => {
  const lesson = createLesson('Lines', 4, broad);
  lesson.phase = 'final';
  for (const skill of lesson.skills) skill.level = 4;
  for (const skill of lesson.skills) {
    lesson.pending = planQuestion(lesson, now);
    assert.equal(lesson.pending.skill, skill.id);
    assert.equal(lesson.pending.integrative, false);
    applyAnswer(lesson, { ...grade, independent: skill.id !== 2 }, now);
    assert.equal(lesson.phase, 'final');
  }
  lesson.pending = planQuestion(lesson, now);
  assert.equal(lesson.pending.integrative, true);
  applyAnswer(lesson, grade, now);
  assert.equal(lesson.phase, 'practice');
  assert.equal(lesson.focus, 2);
  assert.deepEqual(lesson.skills.map(item => item.level), [4, 3, 4, 4, 4]);
  assert.match(lesson.summary, /Slope/);
});

test('spaced review failure lowers mastery and records a prerequisite and misconception', () => {
  const lesson = createLesson('Linear functions', 4, branches);
  lesson.phase = 'mastered';
  lesson.completed = true;
  Object.assign(lesson.skills[0], { level: 4, dueAt: now });
  assert.equal(reviewsDue(lesson, now).length, 1);
  lesson.pending = planQuestion(lesson, now);
  assert.equal(lesson.pending.mode, 'review');
  applyAnswer(lesson, { ...grade, verdict: 'partial', misconception: 'Confused slope with height.',
    suggestion: { title: 'Coordinate plane', relation: 'Prerequisite', reason: 'Practice reading changes on the coordinate axes.' } }, now);
  assert.equal(lesson.skills[0].level, 3);
  assert.equal(lesson.phase, 'practice');
  assert.equal(lesson.misconceptions[0].skill, 1);
  assert.equal(lesson.suggestions[0].attempt, lesson.attempts);
});

test('level five requires edge case and teach-back; final includes integration and sends failures back to practice', () => {
  const lesson = createLesson('Linear functions', 5, branches);
  lesson.phase = 'practice';
  lesson.skills[0].level = 4;
  attempt(lesson);
  attempt(lesson);
  assert.equal(lesson.skills[0].level, 4);
  lesson.pending = planQuestion(lesson, now);
  applyAnswer(lesson, { ...grade, edgeCase: true }, now);
  lesson.pending = planQuestion(lesson, now);
  applyAnswer(lesson, { ...grade, teachBack: true }, now);
  assert.equal(lesson.phase, 'final');
  attempt(lesson);
  lesson.pending = planQuestion(lesson, now);
  assert.equal(lesson.pending.integrative, true);
  applyAnswer(lesson, { ...grade, verdict: 'partial' }, now);
  assert.equal(lesson.phase, 'practice');
  assert.equal(lesson.skills[0].level, 4);
});

test('a passed mixed assessment marks mastery and schedules review', () => {
  const lesson = createLesson('Linear functions', 4, branches);
  lesson.phase = 'final';
  lesson.skills[0].level = 4;
  attempt(lesson);
  attempt(lesson);
  assert.equal(lesson.phase, 'mastered');
  assert.equal(lesson.completed, true);
  assert.ok(lesson.skills[0].dueAt > now);
});

function solveDemoTask({ skill, visual, question, integrative }) {
  if (visual.steps) {
    const [fee, rate] = visual.steps.map(step => Number(step.match(/\d+/)?.[0]));
    return String(fee + rate * Number(question.match(/(\d+)-hour/)[1]));
  }
  const [first, second] = visual.plot.points;
  const slope = (second.y - first.y) / (second.x - first.x);
  const intercept = first.y - slope * first.x;
  if (integrative) return String(intercept + slope * Number(question.match(/(\d+) hours/)[1]));
  if (skill === 2) return String(slope);
  if (skill === 3) return String(intercept);
  const x = Number(question.match(/x = (\d+)/)[1]);
  return `(${x}, ${slope * x + intercept})`;
}

test('the saved demo can reach mastery, return for review, fail and recover', async () => {
  let lesson;
  let clock = now;
  const history = [];
  async function turn(action, text = '') {
    const request = { id: String(history.length), action, text, target: 4 };
    const result = await teach(lesson, history, 'demo', request, clock);
    lesson = JSON.parse(JSON.stringify(result.lesson));
    history.push(result.record);
    return result.record;
  }
  async function complete() {
    for (let i = 0; i < 100 && lesson.phase !== 'mastered'; i++) {
      const record = await turn('answer', solveDemoTask(lesson.pending));
      assert.equal(record.grade.verdict, 'correct');
    }
    assert.equal(lesson.phase, 'mastered');
    assert.equal(lesson.final.length, lesson.skills.length + 1);
    assert.equal(lesson.pending, null);
  }

  await turn('start', 'Linear functions');
  for (let i = 0; i < 5; i++) await turn('answer', solveDemoTask(lesson.pending));
  assert.equal(lesson.phase, 'placement');
  await turn('continue');
  await turn('tell');
  const assisted = await turn('answer', solveDemoTask(lesson.pending));
  assert.equal(assisted.answered.assisted, true);
  assert.equal(assisted.levelBefore, assisted.levelAfter);
  await complete();
  assert.equal(reviewsDue(lesson, clock).length, 0);
  clock += 86400000;
  await turn('continue');
  assert.equal(lesson.pending.mode, 'review');
  const missed = await turn('answer', 'I am unsure.');
  assert.equal(missed.levelAfter, missed.levelBefore - 1);
  assert.equal(lesson.phase, 'practice');
  assert.equal(lesson.pending.skill, missed.answered.skill);
  assert.equal(lesson.pending.assisted, true);
  await complete();
  assert.match(lesson.summary, /needed more work/);
});

test('only one revision can commit; the transcript and snapshot advance together', () => {
  const store = openStore(':memory:');
  const lesson = createLesson('Linear functions', 4, branches);
  assert.equal(store.save('lesson', 0, 'codex', lesson, { id: 'first' }, now), true);
  assert.equal(store.save('lesson', 1, 'claude', lesson, { id: 'second' }, now), true);
  assert.equal(store.save('lesson', 1, 'codex', lesson, { id: 'stale' }, now), false);
  assert.equal(store.save('lesson', 2, 'codex', lesson, { id: 'second' }, now), false);
  const topic = store.detail('lesson');
  assert.equal(topic.revision, 2);
  assert.equal(topic.provider, 'claude');
  assert.deepEqual(topic.history.map(turn => turn.id), ['first', 'second']);
  store.close();
});

test('visuals reject invalid fields and out-of-bounds numeric data', () => {
  const visual = { title: 'Plot', description: 'A line', steps: null,
    plot: { xLabel: 'x', yLabel: 'y', points: [{ x: 0, y: 1 }, { x: 10, y: 2 }] } };
  assert.equal(conforms(questionSchema, { lead: '', question: 'What changes?', visual }), true);
  visual.plot.points[1].x = 10001;
  assert.equal(conforms(questionSchema, { lead: '', question: 'What changes?', visual }), false);
  assert.equal(conforms(questionSchema, { lead: '', question: 'What changes?', visual: { html: 'arbitrary' } }), false);
});
