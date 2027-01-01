import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { createServer } from '../src/server.js';

const real = process.argv.includes('--live');
const placement = real && process.argv.includes('--placement');
const primary = process.env.TUTOR_TEST_PRIMARY ?? 'codex';
const alternate = process.env.TUTOR_TEST_ALTERNATE ?? 'claude';
const tmp = await mkdtemp(join(tmpdir(), 'tutor-smoke-'));
const dbPath = join(tmp, 'smoke.sqlite');
let server;
let browser;
let origin;
const errors = [];

async function startServer(port) {
  server = createServer({ dbPath, port });
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
}
async function chooseTutor(page, provider, model) {
  await page.getByRole('button', { name: /^Tutor: / }).click();
  await page.getByRole('radio', { name: provider === 'claude' ? /^Claude Code/ : /^Codex/ }).check();
  await page.getByRole('radio', { name: model ?? /^Default/, exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
}
async function stopServer() {
  const stopped = once(server, 'close');
  server.close();
  await stopped;
}

try {
  await startServer(0);
  const browserEnv = { ...process.env };
  const localLibs = resolve('.data/chromium-libs');
  if (process.platform === 'linux' && existsSync(localLibs)) {
    browserEnv.LD_LIBRARY_PATH = [localLibs, browserEnv.LD_LIBRARY_PATH].filter(Boolean).join(':');
  }
  browser = await chromium.launch({
    env: browserEnv,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined
  });
  const page = await browser.newPage({ viewport: { width: real ? 1280 : 390, height: 860 } });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  await page.getByRole('heading', { name: 'Learn by reasoning.' }).waitFor();
  if (real) {
    await page.getByLabel('What do you want to learn?').fill('Reading and graphing linear functions from plotted points');
    await chooseTutor(page, primary);
    const accepted = page.waitForRequest(req => req.method() === 'POST');
    await page.getByRole('button', { name: 'Start diagnostic' }).click();
    await accepted;
    if (placement) {
      await page.waitForFunction(async () => (await fetch('/api/pending').then(r => r.json())).topicId);
      await page.reload();
    }
  } else {
    const trigger = page.getByRole('button', { name: /^Tutor: / });
    await chooseTutor(page, 'claude', 'Opus 5.5');
    assert.equal(await trigger.getAttribute('aria-label'), 'Tutor: Claude Code, Opus 5.5');
    // Arrow keys browse with the panel open. Enter confirms without submitting the form.
    await trigger.click();
    await page.waitForFunction(() => document.activeElement.value === 'claude-opus-5-5');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await page.getByRole('dialog').isVisible(), true);
    await page.keyboard.press('Enter');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.equal(await trigger.getAttribute('aria-label'), 'Tutor: Claude Code, Opus 5.6');
    await trigger.click();
    const box = await page.getByRole('dialog').boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.getByRole('button', { name: 'Open offline demo' }).click();
  }
  const waitForLesson = async predicate => {
    try {
      await page.waitForFunction(predicate, null, { timeout: 300000 });
    } catch (error) {
      const alert = await page.locator('#notice').textContent();
      if (alert) throw new Error(alert);
      throw error;
    }
  };
  await waitForLesson(() => document.querySelector('.prompt') || !document.querySelector('#notice').hidden);
  if (await page.locator('#notice').isVisible()) throw new Error(await page.locator('#notice').textContent());

  const url = page.url();
  const id = new URL(url).hash.slice(1);
  const topic = () => fetch(origin + '/api/topics/' + id).then(response => response.json());
  const initial = await topic();
  assert.equal(initial.history.length, 1);
  assert.equal(initial.provider, real ? primary : 'demo');
  if (real) assert.ok(initial.history[0].refs.length, 'Real session reference persisted');

  const before = await page.locator('.prompt').textContent();
  const initialVisual = await page.locator('figure.visual').count();
  if (!real) {
    const slider = page.getByRole('slider', { name: 'Inspect plotted point' });
    const initialPoint = await page.locator('.coordinates').textContent();
    await slider.focus();
    await slider.press('ArrowRight');
    assert.notEqual(await page.locator('.coordinates').textContent(), initialPoint);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }
  await stopServer();
  await startServer(Number(new URL(origin).port));
  await page.reload();
  assert.equal(await page.locator('.prompt').textContent(), before);
  assert.equal(await page.locator('figure.visual').count(), initialVisual);

  if (real) await chooseTutor(page, alternate);
  if (!real) {
    // Hold one reply so the transient UI can be checked even with the instant demo tutor.
    const endpoint = origin + '/api/topics/' + id;
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route(endpoint, async route => {
      await held;
      await route.fulfill({ status: 502, json: { error: 'Test interruption' } });
    }, { times: 1 });
    const draft = 'A response that should survive interruption.';
    await page.getByLabel('Your response').fill(draft);
    await page.getByRole('button', { name: 'Send response' }).click();
    const waiting = page.locator('.tutor .turn-pending');
    try {
      await waiting.waitFor({ timeout: 3000 });
      assert.equal(await waiting.locator('.learner').textContent(), draft);
      assert.equal(await waiting.locator('.thinking').textContent(), 'Tutor is thinking');
      assert.equal(await page.locator('.answer-form').isVisible(), false);
      assert.equal(await waiting.evaluate(node => node.getAnimations({ subtree: true }).length), 3);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.equal(await waiting.evaluate(node => node.getAnimations({ subtree: true }).length), 0);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    } finally {
      release();
    }
    await waiting.waitFor({ state: 'detached' });
    assert.equal(await page.getByLabel('Your response').inputValue(), draft);
    assert.equal(await page.getByRole('button', { name: 'Send response' }).isEnabled(), true);
  }
  const answer = 'I used the vertical axis for x and the horizontal axis for y. I also think a point’s height is the same thing as the slope of its line.';
  async function respond(text, turns) {
    await page.getByLabel('Your response').fill(text);
    const result = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith(id), { timeout: 300000 });
    await page.getByRole('button', { name: 'Send response' }).click();
    const response = await result;
    const data = await response.json();
    assert.equal(response.status(), 200, data.error);
    await waitForLesson(() => document.querySelector('#screen').getAttribute('aria-busy') === 'false');
    assert.equal(data.revision, turns);
    return data;
  }
  let next = await respond(real ? answer : 'The y-axis always comes first.', 2);
  assert.equal(next.provider, real ? alternate : 'demo');
  assert.equal(next.history.length, 2);
  assert.equal(next.history[1].answered.question, before);
  assert.equal(next.lesson.attempts, 1);
  assert.ok(next.history[1].grade.evidence);
  if (real) {
    assert.deepEqual([...new Set(next.history[1].refs.map(ref => ref.stage))], ['evaluate', 'question']);
    if (placement) {
      assert.ok(initialVisual);
      assert.equal((await fetch(origin + '/api/topics').then(response => response.json())).suggestions.length, 0);
      while (next.lesson.phase === 'diagnostic' && next.revision < 7) {
        next = await respond('I think the slope must equal the y-intercept, so I would use that value here.', next.revision + 1);
      }
      assert.equal(next.lesson.phase, 'placement');
      assert.ok(next.lesson.skills.some(skill => skill.prerequisites.length));
      await page.locator('.graph').waitFor();
      assert.equal(await page.locator('.skill-node').count(), next.lesson.skills.length);
    }
  } else {
    assert.equal(next.lesson.misconceptions.length, 1);
    const skip = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith(id));
    await page.getByRole('button', { name: 'I haven’t used this yet' }).click();
    next = await (await skip).json();
    await waitForLesson(() => document.querySelector('#screen').getAttribute('aria-busy') === 'false');
    assert.equal(next.revision, 3);
    assert.equal(next.lesson.attempts, 1);
    while (next.lesson.phase === 'diagnostic') {
      next = await respond('I am unsure how to work that out.', next.revision + 1);
    }
    await page.getByRole('heading', { name: 'Linear foundations' }).waitFor();
    const graph = page.locator('.graph');
    assert.match(await page.locator('.map-counts').textContent(), /^3\snot\sclear\syet · 1\snew\sto\syou$/);
    assert.equal(await page.locator('.map-header progress').count(), 0);
    assert.equal(await graph.locator('.skill-node').count(), 4);
    await graph.getByRole('button', { name: /Build a linear model/ }).click();
    assert.equal(await page.locator('.parents button').count(), 2);
    await page.locator('.parents').getByRole('button', { name: 'Find slope' }).click();
    await page.getByRole('heading', { name: 'Find slope' }).waitFor();
    await page.getByRole('button', { name: 'Practice this skill' }).click();
    await page.locator('.prompt').waitFor();
    next = await topic();
    assert.equal(next.lesson.pending.skill, 2);
    assert.equal(next.lesson.phase, 'practice');
    await page.getByText('Question options').click();
    await page.getByRole('button', { name: 'Get a hint' }).click();
    await page.waitForFunction(() => document.querySelector('.question-options')?.open === false);
    next = await topic();
    assert.equal(next.lesson.pending.assisted, true);
    // Answer the guided task, then earn a level through independent checks.
    for (let i = 0; i < 3; i++) {
      const [a, b] = next.lesson.pending.visual.plot.points;
      const slope = (b.y - a.y) / (b.x - a.x);
      next = await respond(String(slope), next.revision + 1);
      assert.equal(next.lesson.skills[1].level, i === 2 ? 1 : 0);
    }
    const slopeNode = graph.getByRole('button', { name: /Find slope/ });
    assert.match(await slopeNode.textContent(), /1\/5/);
    await page.getByText(/Evidence ·/).click();
    await page.getByText('Reached level 1').waitFor();
    assert.ok(next.lesson.skills[1].dueAt);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.getByLabel('Your response').fill('Draft before reload');
  }

  await page.reload();
  if (!real) assert.equal(await page.getByLabel('Your response').inputValue(), 'Draft before reload');
  assert.equal((await topic()).revision, next.revision);
  await page.getByText(/Lesson history/).click();
  await page.locator('.transcript').getByText(real ? answer : 'The y-axis always comes first.', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'Overview' }).click();
  const recs = (await fetch(origin + '/api/topics').then(response => response.json())).suggestions;
  if (!real || placement) assert.ok(recs.length);
  if (!real) assert.deepEqual(new Set(recs.map(item => item.relation)), new Set(['Prerequisite', 'Adjacent']));
  if (recs.length) {
    await page.getByRole('heading', { name: recs[0].title }).waitFor();
    await page.getByRole('button', { name: 'Why this topic?' }).first().click();
    await page.locator('.transcript[open]').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'turn-' + recs[0].sourceTurnId);
    await page.getByRole('link', { name: 'Overview' }).click();
    await page.getByRole('button', { name: real ? 'Choose topic' : 'Explore with an agent' }).first().click();
    assert.equal(await page.getByLabel('What do you want to learn?').inputValue(), recs[0].title);
  }

  if (!real) {
    await page.getByRole('link', { name: 'Profile' }).click();
    await page.getByRole('heading', { name: 'How you learn' }).waitFor();
    await page.getByText('Demo answers don’t count.').waitFor();
    await page.getByLabel('Tell the tutor what you prefer').fill('Use cycling examples.');
    await page.getByRole('button', { name: 'Save preferences' }).click();
    await page.getByRole('button', { name: 'Saved', exact: true }).waitFor();
    await page.reload();
    assert.equal(await page.getByLabel('Tell the tutor what you prefer').inputValue(), 'Use cycling examples.');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }

  const crossOrigin = await fetch(origin + '/api/topics', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Tutor-Request': '1', Origin: 'https://example.org' },
    body: '{}'
  });
  assert.equal(crossOrigin.status, 403);
  assert.deepEqual(errors, []);
  console.log(real
    ? `Live browser smoke passed (${primary} → ${alternate}; ${recs.length} suggestion(s), ${initialVisual} opening visual(s)).`
    : 'Offline browser smoke passed (responsive viewport, plot, restart, placement, history, and recommendation selection).');
} finally {
  await browser?.close();
  if (server?.listening) await stopServer();
  await rm(tmp, { recursive: true, force: true });
}
