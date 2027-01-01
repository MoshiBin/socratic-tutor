import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from '../src/server.js';
import { modelFamilies, parseModel } from '../public/picker.js';

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'tutor-server-'));
  const dbPath = join(dir, 'test.sqlite');
  let server;
  let origin;

  async function restart() {
    if (server) await new Promise(resolve => server.close(resolve));
    server = createServer({ port: 0, dbPath });
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
  }

  await restart();
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  return {
    dir, restart,
    get: async path => (await fetch(origin + path)).json(),
    post: (path, body, signal) => fetch(origin + path, {
      method: 'POST', signal, body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-Tutor-Request': '1' }
    })
  };
}

test('demo survives restart, hides diagnostic feedback and links recommendations to saved answers', async t => {
  const { get, post, restart } = await workspace(t);
  const topic = { id: randomUUID(), provider: 'demo', title: 'Linear functions', target: 4 };
  const path = '/api/topics/' + topic.id;
  assert.equal((await post('/api/topics', { ...topic, target: 5 })).status, 400);
  assert.equal((await post('/api/topics', topic)).status, 201);
  const first = await get(path);
  assert.equal(first.revision, 1);
  const answer = {
    id: randomUUID(), revision: 1, provider: 'demo', action: 'answer',
    text: 'The y-axis always comes first.', skill: null
  };
  const next = await (await post(path, answer)).json();
  assert.equal(next.revision, 2);
  await restart();
  assert.deepEqual(await get(path), next);
  assert.deepEqual(await (await post(path, answer)).json(), next);
  assert.equal((await post(path, { ...answer, text: 'some other answer' })).status, 409);
  assert.equal((await post(path, { ...answer, id: randomUUID() })).status, 409);
  const dashboard = await get('/api/topics');
  assert.deepEqual(dashboard.suggestions, []);
  assert.equal(dashboard.topics[0].attempts, 1);
  assert.equal(dashboard.topics[0].question, next.lesson.pending.question);
  assert.equal(dashboard.topics[0].target, 4);
  let saved = next;
  while (saved.lesson.phase === 'diagnostic' && saved.revision <= 5) {
    const reply = await post(path, { ...answer, id: randomUUID(), revision: saved.revision, text: 'Unsure' });
    assert.equal(reply.status, 200);
    saved = await reply.json();
  }
  assert.equal(saved.lesson.phase, 'placement');
  const { suggestions, topics } = await get('/api/topics');
  assert.equal(topics[0].progress, null);
  assert.equal(topics[0].checked, 4);
  assert.equal(suggestions[0].sourceTurnId, answer.id);
  assert.equal(suggestions[0].fromId, topic.id);
});

// External CLI fixtures mimic the processes' documented output envelopes. The
// PATH override is local to this test worker and cannot invoke a live agent.
test('sign-in probes, reload during a live turn and provider failure keep local state consistent', async t => {
  const { dir, get, post } = await workspace(t);
  const previousPath = process.env.PATH;
  process.env.PATH = dir;
  t.after(() => { process.env.PATH = previousPath; });
  const codex = `#!${process.execPath}
const fs = require('node:fs');
if (process.argv.includes('login')) {
  console.log('private status detail');
  process.exit(0);
}
const signal = __dirname + '/release';
fs.appendFileSync(__dirname + '/jobs', '1');
const schema = JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf('--output-schema') + 1], 'utf8'));
const curriculum = { branches: [{title: 'Basics', skills: [{title: 'Reading slope', goal: 'Read slope on a chart', prerequisites: []}]}] };
const question = { lead: '', question: 'What is the slope of y = 2x?', visual: null };
const start = Date.now();
const wait = setInterval(() => {
  if (Date.now() - start > 5000) process.exit(1);
  if (!fs.existsSync(signal)) return;
  clearInterval(wait);
  console.log(JSON.stringify({ type: 'thread.started', thread_id: 'test-thread' }));
  fs.writeFileSync(process.argv[process.argv.indexOf('-o') + 1], JSON.stringify(schema.properties.branches ? curriculum : question));
}, 10);
`;
  await writeFile(join(dir, 'codex'), codex, { mode: 0o700 });
  await writeFile(join(dir, 'claude'), `#!${process.execPath}
console.error('private error text');
console.log('private response text');
if (process.argv.includes('status')) process.exit(1);
`, { mode: 0o700 });
  assert.deepEqual(await get('/api/providers'), { codex: true, claude: false });
  const topic = { id: randomUUID(), provider: 'codex', title: 'Reading a slope', target: 4 };
  const path = '/api/topics/' + topic.id;
  const controller = new AbortController();
  const first = post('/api/topics', topic, controller.signal).catch(error => error);
  for (let i = 0; i < 50 && !(await get('/api/pending')).topicId; i++) await delay(20);
  assert.deepEqual(await get('/api/pending'), { topicId: topic.id, requestId: topic.id });
  controller.abort();
  assert.equal((await first).name, 'AbortError');
  assert.equal((await post('/api/topics', { ...topic, id: randomUUID() })).status, 409);
  const retry = post('/api/topics', topic);
  await writeFile(join(dir, 'release'), '');
  const resumed = await retry;
  assert.equal(resumed.status, 200);
  const snapshot = await resumed.json();
  assert.equal(snapshot.revision, 1);
  assert.equal(snapshot.history[0].refs.length, 2);
  assert.equal(await readFile(join(dir, 'jobs'), 'utf8'), '11');
  assert.deepEqual(await get('/api/pending'), { topicId: null, requestId: null });
  const failed = await post(path, {
    id: randomUUID(), revision: 1, action: 'answer', text: 'The slope is two.',
    skill: null, provider: 'claude'
  });
  assert.equal(failed.status, 502);
  assert.doesNotMatch(await failed.text(), /private/);
  assert.deepEqual(await get(path), snapshot);
  assert.deepEqual(await get('/api/pending'), { topicId: null, requestId: null });

  const scripted = `#!${process.execPath}
const fs = require('node:fs');
const count = __dirname + '/stages';
const schema = JSON.parse(process.argv[process.argv.indexOf('--json-schema') + 1]);
const grade = {verdict:'correct', evidence:'Read the coefficient.', independent:true, demonstratedLevel:4, relatedEvidence:[],
  edgeCase:false, teachBack:false, misconception:null, resolved:[], suggestion:null};
const grading = Boolean(schema.properties.verdict);
fs.appendFileSync(count, grading ? 'g' : 'q');
const question = fs.readFileSync(count, 'utf8') === 'gq' ? 'Why? What else?' : 'What is the slope of y = -3x?';
console.log(JSON.stringify({subtype:'success', session_id:'test-session',
  structured_output: grading ? grade : {lead:'', question, visual:null}}));
`;
  await writeFile(join(dir, 'claude'), scripted);
  const corrected = await post(path, {
    id: randomUUID(), revision: 1, action: 'answer', text: 'The slope is two.',
    skill: null, provider: 'claude'
  });
  assert.equal(corrected.status, 200);
  assert.equal(await readFile(join(dir, 'stages'), 'utf8'), 'gqq');
  const recovered = await corrected.json();
  assert.equal(recovered.lesson.attempts, 1);
  assert.equal(recovered.revision, 2);
  assert.equal(recovered.lesson.pending.question, 'What is the slope of y = -3x?');
});

test('the chosen model reaches the CLI, is saved with the turn and is listed per provider', async t => {
  const { dir, get, post, restart } = await workspace(t);
  const previousPath = process.env.PATH;
  process.env.PATH = dir;
  t.after(() => { process.env.PATH = previousPath; });
  await writeFile(join(dir, 'codex'), `#!${process.execPath}
console.log(JSON.stringify({ models: [
  { slug: 'listed-model', description: 'For testing.', visibility: 'list' },
  { slug: 'hidden-model', visibility: 'hide' },
  { slug: '--unsafe', visibility: 'list' }
] }));
`, { mode: 0o700 });
  await writeFile(join(dir, 'claude'), `#!${process.execPath}
const fs = require('node:fs');
const flag = process.argv.indexOf('--model');
fs.appendFileSync(__dirname + '/models', (flag < 0 ? 'default' : process.argv[flag + 1]) + '\\n');
const schema = JSON.parse(process.argv[process.argv.indexOf('--json-schema') + 1]);
const curriculum = { branches: [{title: 'Basics', skills: [{title: 'Reading slope', goal: 'Read slope on a chart', prerequisites: []}]}] };
const question = { lead: '', question: 'What is the slope of y = 2x?', visual: null };
console.log(JSON.stringify({subtype:'success', session_id:'test-session',
  structured_output: schema.properties.branches ? curriculum : question}));
`, { mode: 0o700 });

  const models = await get('/api/models');
  assert.deepEqual(models.codex, [{ id: 'listed-model', note: 'For testing' }]);
  const opus = modelFamilies(models.claude).find(family => family.name === 'Opus');
  assert.deepEqual(opus.versions.slice(0, 2).map(({ id, name }) => [id, name]),
    [['claude-opus-5-6', 'Opus 5.6'], ['claude-opus-5-5', 'Opus 5.5']]);
  assert.deepEqual(modelFamilies([{ id: 'gpt-6.3-astra' }, { id: 'gpt-6-sol' }, { id: 'gpt-6-astra' }])
    .map(family => [family.name, family.versions.map(item => item.version)]), [['Astra', ['6.3', '6']], ['Sol', ['6']]]);
  assert.equal(parseModel('something-else').name, 'something-else');

  const topic = { id: randomUUID(), provider: 'claude', model: 'claude-opus-5-6', title: 'Reading a slope', target: 4 };
  assert.equal((await post('/api/topics', { ...topic, model: '--help' })).status, 400);
  assert.equal((await post('/api/topics', { ...topic, provider: 'demo' })).status, 400);
  const created = await post('/api/topics', topic);
  assert.equal(created.status, 201);
  const snapshot = await created.json();
  assert.equal(snapshot.history[0].model, 'claude-opus-5-6');
  assert.equal(await readFile(join(dir, 'models'), 'utf8'), 'claude-opus-5-6\n'.repeat(2));

  await restart();
  assert.deepEqual(await (await post('/api/topics', topic)).json(), snapshot);
  assert.equal((await post('/api/topics', { ...topic, model: 'claude-opus-5-5' })).status, 409);

  const other = await post('/api/topics', { ...topic, id: randomUUID(), model: null });
  assert.equal((await other.json()).history[0].model, null);
  assert.equal(await readFile(join(dir, 'models'), 'utf8'), 'claude-opus-5-6\n'.repeat(2) + 'default\n'.repeat(2));
});
