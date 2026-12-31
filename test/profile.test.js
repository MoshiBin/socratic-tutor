import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createLesson } from '../src/learning.js';
import { emptyProfile, mergeReading, profileView, setDismissed, tutorGuide } from '../src/profile.js';
import { createServer } from '../src/server.js';
import { openStore } from '../src/store.js';

const branches = [{ title: 'Basics', skills: [{ title: 'Slope', goal: 'Interpret slope' }] }];

function seed(store, id, provider, { phase = 'practice', mode = 'practice', verdicts, title = 'Lines' }) {
  const lesson = createLesson(title, 4, branches);
  lesson.phase = phase;
  lesson.pending = { mode: 'practice', skill: 1, level: 1, assisted: false, recall: true, integrative: false,
    lead: '', question: 'What does slope measure?', visual: null };
  lesson.misconceptions = [{ id: 1, skill: 1, text: 'Slope is height.', firstSeen: 1, lastSeen: 1, resolved: null }];
  verdicts.forEach((verdict, index) => store.save(id, index, provider, lesson, {
    id: randomUUID(), action: 'answer', learner: 'Answer ' + index, provider, refs: [],
    tutor: { lead: '', question: 'What does slope measure?', visual: null },
    answered: { mode, skill: 1, assisted: false, question: 'Question ' + index },
    grade: { verdict, evidence: 'Observed.', misconception: null }
  }, 1000 + index));
}

test('the learner record leaves out demo answers, clarifications and assessments in progress', () => {
  const store = openStore(':memory:');
  seed(store, 'live', 'codex', { verdicts: ['correct', 'clarification', 'partial'] });
  seed(store, 'demo', 'demo', { verdicts: ['correct'] });
  seed(store, 'testing', 'claude', { phase: 'diagnostic', mode: 'diagnostic', verdicts: ['incorrect'] });
  const { answers, misconceptions } = store.learnerRecord();
  assert.deepEqual(answers.map(answer => [answer.topicId, answer.verdict]), [['live', 'correct'], ['live', 'partial']]);
  assert.deepEqual(misconceptions.map(note => note.topicId), ['live']);
  assert.deepEqual(store.profile(), emptyProfile());
  store.close();
});

test('rejected insights stay out of prompts and later updates, and can be restored', () => {
  const insight = { id: 'a', kind: 'weakness', title: 'Skips limits', detail: 'You omit limits.', adapt: 'Ask for limits.', evidence: ['t/1', 't/2'] };
  let state = mergeReading(emptyProfile(), { readings: { 't/1': 'plain', 't/2': 'hedged' }, insights: [insight] }, 5);
  const answers = [{ key: 't/1', verdict: 'incorrect' }, { key: 't/2', verdict: 'correct' }];
  assert.deepEqual(tutorGuide(answers, state).insights, [{ kind: 'weakness', title: 'Skips limits', adapt: 'Ask for limits.' }]);
  assert.deepEqual(profileView(answers, [], state).calibration.map(row => [row.confidence, row.correct, row.incorrect]),
    [['plain', 0, 1], ['hedged', 1, 0], ['unsure', 0, 0]]);
  state = setDismissed(state, 'a', true);
  assert.equal(tutorGuide(answers, state), null);
  state = mergeReading(state, { readings: {}, insights: [{ ...insight, id: 'b', title: 'skips limits' }] }, 6);
  assert.deepEqual(state.insights, []);
  assert.equal(setDismissed(state, 'missing', false), null);
  assert.equal(setDismissed(state, 'a', false).insights.length, 1);
});

test('new answers update the profile in the background and shape later questions but not grades', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'tutor-profile-'));
  const dbPath = join(dir, 'test.sqlite');
  const id = randomUUID();
  const store = openStore(dbPath);
  seed(store, id, 'claude', { verdicts: ['correct', 'partial', 'incorrect', 'partial'] });
  store.close();
  await writeFile(join(dir, 'claude'), `#!${process.execPath}
const fs = require('node:fs');
const schema = JSON.parse(process.argv[process.argv.indexOf('--json-schema') + 1]);
const prompt = fs.readFileSync(0, 'utf8');
const stage = schema.properties.readings ? 'profile' : schema.properties.verdict ? 'grade' : 'question';
fs.writeFileSync(__dirname + '/' + stage, prompt);
if (stage === 'profile' && fs.existsSync(__dirname + '/broken')) process.exit(1);
const insight = { kind: 'weakness', detail: 'You leave out limits.', adapt: 'Ask when the claim fails.' };
const replies = {
  profile: { readings: [{ answer: 1, confidence: 'plain' }, { answer: 5, confidence: 'hedged' }, { answer: 90, confidence: 'plain' }],
    insights: [{ ...insight, title: 'Omits limits', answers: [2, 4] }, { ...insight, title: 'One example', answers: [3, 90] }] },
  grade: { verdict: 'correct', evidence: 'Explained.', independent: true, demonstratedLevel: 3, relatedEvidence: [],
    edgeCase: false, teachBack: false, misconception: null, resolved: [], suggestion: null },
  question: { lead: '', question: 'What about case ' + Date.now() + '?', visual: null }
};
console.log(JSON.stringify({ subtype: 'success', session_id: 'test', structured_output: replies[stage] }));
`, { mode: 0o700 });
  const previousPath = process.env.PATH;
  process.env.PATH = dir;
  const server = createServer({ dbPath, port: 0 });
  await once(server, 'listening');
  t.after(async () => {
    process.env.PATH = previousPath;
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const get = async path => (await fetch(origin + path)).json();
  const post = (path, body) => fetch(origin + path, {
    method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'X-Tutor-Request': '1' }
  });
  const settled = async () => {
    for (let i = 0; i < 100; i++) {
      const profile = await get('/api/profile');
      if (!profile.updating) return profile;
      await delay(30);
    }
    throw new Error('The profile update did not finish.');
  };
  const answer = async () => {
    const reply = await post('/api/topics/' + id, {
      id: randomUUID(), revision: (await get('/api/topics/' + id)).revision, provider: 'claude',
      action: 'answer', text: 'I think it is the rate.', skill: null
    });
    assert.equal(reply.status, 200);
    return reply.json();
  };

  assert.equal((await post('/api/profile', { action: 'note', text: 'x'.repeat(501) })).status, 400);
  assert.equal((await post('/api/profile', { action: 'dismiss', insight: randomUUID() })).status, 409);
  await writeFile(join(dir, 'broken'), '');
  assert.equal((await post('/api/profile', { action: 'update', provider: 'claude' })).status, 200);
  const failed = await settled();
  assert.match(failed.error, /CLI failed/);
  assert.equal(failed.unread, 4);
  await rm(join(dir, 'broken'));

  // The fifth unread answer starts an update without delaying its own turn.
  assert.equal((await answer()).history.at(-1).profiled, false);
  const profile = await settled();
  assert.equal(profile.error, null);
  assert.equal(profile.unread, 0);
  assert.deepEqual(profile.insights.map(insight => [insight.title, insight.evidence.length]), [['Omits limits', 2]]);
  assert.deepEqual(profile.calibration.map(row => row.answers), [1, 1, 0]);
  assert.equal((await post('/api/profile', { action: 'update', provider: 'claude' })).status, 400);

  await post('/api/profile', { action: 'note', text: ' Use music examples. ' });
  assert.equal((await answer()).history.at(-1).profiled, true);
  const question = await readFile(join(dir, 'question'), 'utf8');
  assert.match(question, /Ask when the claim fails/);
  assert.match(question, /"statedPreferences":"Use music examples\."/);
  assert.doesNotMatch(await readFile(join(dir, 'grade'), 'utf8'), /Ask when the claim fails|music examples/);
});

test('assessment questions receive stated preferences without inferred insights', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'tutor-profile-'));
  const previousPath = process.env.PATH;
  await writeFile(join(dir, 'claude'), `#!${process.execPath}
const fs = require('node:fs');
const schema = JSON.parse(process.argv[process.argv.indexOf('--json-schema') + 1]);
fs.writeFileSync(__dirname + '/prompt', fs.readFileSync(0, 'utf8'));
console.log(JSON.stringify({ subtype: 'success', session_id: 'test', structured_output: schema.properties.branches
  ? { branches: [{ title: 'Basics', skills: [{ title: 'Slope', goal: 'Read slope', prerequisites: [] }] }] }
  : { lead: '', question: 'What is slope?', visual: null } }));
`, { mode: 0o700 });
  process.env.PATH = dir;
  t.after(async () => { process.env.PATH = previousPath; await rm(dir, { recursive: true, force: true }); });
  const { teach } = await import('../src/learning.js');
  const guide = { statedPreferences: 'Keep it short.', insights: [{ kind: 'weakness', title: 'Omits limits', adapt: 'Press on limits.' }], confidence: [] };
  const { record } = await teach(undefined, [], 'claude', { id: 'a', action: 'start', text: 'Lines', target: 4 }, 0, guide);
  const prompt = await readFile(join(dir, 'prompt'), 'utf8');
  assert.match(prompt, /Keep it short/);
  assert.doesNotMatch(prompt, /Press on limits/);
  assert.equal(record.profiled, false);
});
