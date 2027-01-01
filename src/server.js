import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { conforms, profileRequestSchema, startSchema, turnSchema } from './contracts.js';
import { LessonError, teach } from './learning.js';
import {
  MIN_ANSWERS, UPDATE_EVERY, mergeReading, profileView, readAnswers, setDismissed, tutorGuide, unreadAnswers
} from './profile.js';
import { openStore } from './store.js';
import { ProviderError, providerModels, providerStatus } from './providers.js';

process.umask(0o077);
const root = new URL('../', import.meta.url);
const files = new Map([
  ['/', ['public/index.html', 'text/html']],
  ['/app.js', ['public/app.js', 'text/javascript']],
  ['/visual.js', ['public/visual.js', 'text/javascript']],
  ['/visual.css', ['public/visual.css', 'text/css']],
  ['/evidence.js', ['public/evidence.js', 'text/javascript']],
  ['/map.js', ['public/map.js', 'text/javascript']],
  ['/map.css', ['public/map.css', 'text/css']],
  ['/workspace.js', ['public/workspace.js', 'text/javascript']],
  ['/profile.css', ['public/profile.css', 'text/css']],
  ['/profile.js', ['public/profile.js', 'text/javascript']],
  ['/picker.css', ['public/picker.css', 'text/css']],
  ['/picker.js', ['public/picker.js', 'text/javascript']],
  ['/style.css', ['public/style.css', 'text/css']],
  ['/skill-map.svg', ['assets/skill-map.svg', 'image/svg+xml']],
  ['/icon.svg', ['assets/icon.svg', 'image/svg+xml']]
]);

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function body(request, schema) {
  let length = 0;
  const chunks = [];
  for await (const part of request) {
    length += part.length;
    if (length > 32000) throw new HttpError(413, 'The request is too large.');
    chunks.push(part);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks)); }
  catch { throw new HttpError(400, 'Expected a JSON request.'); }
  if (!conforms(schema, value)) throw new HttpError(400, 'Check the request fields and length.');
  return value;
}

export function createServer({ dbPath, port = 4317 }) {
  const store = openStore(dbPath);
  let pending = null;
  let profileUpdate = null;
  let profileError = null;
  let probe;
  let probeExpiry = 0;
  let models;
  let modelsExpiry = 0;

  function replay(id, request) {
    const prior = store.priorTurn(id, request.id);
    if (!prior) return null;
    const { record, revision } = prior;
    if (request.action !== record.action || request.text !== record.learner ||
        request.provider !== record.provider || (request.model ?? null) !== (record.model ?? null) ||
        (request.revision ?? 0) !== revision - 1 ||
        (request.action === 'focus' && request.skill !== record.task?.skill) ||
        (request.action === 'start' && request.target !== store.get(id).lesson.target)) {
      throw new HttpError(409, 'This request was already saved with different details. Reload the lesson.');
    }
    return store.detail(id);
  }

  function profile() {
    const { answers, misconceptions } = store.learnerRecord();
    return {
      ...profileView(answers, misconceptions, store.profile()),
      updating: Boolean(profileUpdate), error: profileError
    };
  }

  // Runs beside lesson turns, so reading past answers never delays the next question.
  function updateProfile(provider, model) {
    if (profileUpdate) return;
    profileError = null;
    const { answers } = store.learnerRecord();
    profileUpdate = readAnswers(answers, store.profile(), provider, model)
      .then(reading => store.saveProfile(mergeReading(store.profile(), reading, Date.now())))
      .catch(error => {
        profileError = error instanceof ProviderError ? error.message : 'The profile could not be updated.';
        console.error('Profile update failed:', error.name, error.code ?? '');
      })
      .finally(() => { profileUpdate = null; });
  }

  function changeProfile(request) {
    if (request.action === 'update') {
      const { answers } = store.learnerRecord();
      if (answers.length < MIN_ANSWERS) throw new HttpError(400, `Answer at least ${MIN_ANSWERS} questions first.`);
      if (!unreadAnswers(answers, store.profile()).length) throw new HttpError(400, 'There are no new answers to read.');
      updateProfile(request.provider, request.model);
    } else if (request.action === 'note') {
      store.saveProfile({ ...store.profile(), note: request.text.trim() });
    } else {
      const state = setDismissed(store.profile(), request.insight, request.action === 'dismiss');
      if (!state) throw new HttpError(409, 'The profile changed. Refresh and try again.');
      store.saveProfile(state);
    }
    return profile();
  }

  async function complete(id, existing, request) {
    const history = existing ? store.recent(id, existing.revision) : [];
    let result;
    try {
      const guide = tutorGuide(store.learnerRecord().answers, store.profile());
      result = await teach(existing?.lesson, history, request.provider, request, Date.now(), guide);
    } catch (error) {
      if (error instanceof LessonError) throw new HttpError(400, error.message);
      if (error instanceof ProviderError) throw new HttpError(502, error.message);
      throw new HttpError(502, 'The tutor could not prepare this turn. Retry or choose another provider.');
    }
    if (!store.save(id, existing?.revision ?? 0, request.provider, result.lesson, result.record, Date.now())) {
      const saved = replay(id, request);
      if (saved) return saved;
      throw new HttpError(409, 'The lesson changed. Reload before submitting again.');
    }
    if (request.provider !== 'demo' && request.action === 'answer' &&
        unreadAnswers(store.learnerRecord().answers, store.profile()).length >= UPDATE_EVERY) {
      updateProfile(request.provider, request.model);
    }
    return store.detail(id);
  }

  const server = http.createServer(async (req, res) => {
    const reply = (status, data, type = 'application/json') => {
      res.writeHead(status, {
        'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Security-Policy': "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
      });
      res.end(type === 'application/json' ? JSON.stringify(data) : data);
    };
    try {
      const host = req.headers.host;
      const allowed = [`127.0.0.1:${server.address().port}`, `localhost:${server.address().port}`];
      if (!allowed.includes(host) || (req.headers.origin && req.headers.origin !== `http://${host}`)) {
        throw new HttpError(403, 'Use the loopback address for this app.');
      }
      const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
      if (req.method === 'GET' && files.has(pathname)) {
        const [file, type] = files.get(pathname);
        return reply(200, await readFile(new URL(file, root)), type);
      }
      const topicId = pathname.match(/^\/api\/topics\/([a-f0-9-]{36})$/)?.[1];
      if (req.method === 'GET' && pathname === '/api/providers') {
        if (Date.now() >= probeExpiry) {
          probe = providerStatus();
          probeExpiry = Date.now() + 15000;
        }
        return reply(200, await probe);
      }
      if (req.method === 'GET' && pathname === '/api/models') {
        if (Date.now() >= modelsExpiry) {
          models = providerModels();
          modelsExpiry = Date.now() + 300000;
        }
        return reply(200, await models);
      }
      if (req.method === 'GET' && pathname === '/api/pending') {
        return reply(200, { topicId: pending?.id ?? null, requestId: pending?.request.id ?? null });
      }
      if (req.method === 'GET' && pathname === '/api/topics') return reply(200, store.dashboard());
      if (req.method === 'GET' && pathname === '/api/profile') return reply(200, profile());
      if (req.method === 'GET' && topicId) {
        const topic = store.detail(topicId);
        return topic ? reply(200, topic) : reply(404, { error: 'Topic not found.' });
      }
      const starting = pathname === '/api/topics';
      if (req.method !== 'POST' || (!topicId && !starting && pathname !== '/api/profile')) throw new HttpError(404, 'Page not found.');
      if (req.headers['x-tutor-request'] !== '1' || req.headers['content-type']?.split(';')[0] !== 'application/json') {
        throw new HttpError(403, 'Open the app locally to submit a lesson turn.');
      }

      if (pathname === '/api/profile') return reply(200, changeProfile(await body(req, profileRequestSchema)));

      const input = await body(req, starting ? startSchema : turnSchema);
      const id = starting ? input.id : topicId;
      const request = starting ? { ...input, action: 'start', text: input.title.trim() } : { ...input, text: input.text.trim() };
      if (['start', 'answer'].includes(request.action) && !request.text) throw new HttpError(400, 'Enter some text first.');
      if (request.provider === 'demo' && request.model) throw new HttpError(400, 'The offline demo has no model to choose.');
      const saved = replay(id, request);
      if (saved) return reply(200, saved);
      if (pending) {
        if (pending.id === id && Object.keys(request).every(key => pending.request[key] === request[key])) {
          return reply(200, await pending.result);
        }
        throw new HttpError(409, 'A lesson turn is already running.');
      }
      if (starting && request.provider === 'demo' && request.target !== 4) {
        throw new HttpError(400, 'The offline demo supports the independent target (4/5).');
      }
      const existing = store.get(id);
      if (!starting && !existing) throw new HttpError(404, 'Topic not found.');
      if (starting ? existing : existing.revision !== input.revision) {
        throw new HttpError(409, 'The lesson changed. Reload before submitting again.');
      }
      if (existing && (existing.provider === 'demo') !== (input.provider === 'demo')) {
        throw new HttpError(400, 'Demo lessons use the offline tutor. Real lessons can switch between Codex and Claude Code.');
      }
      pending = { id, request, result: complete(id, existing, request) };
      try {
        reply(starting ? 201 : 200, await pending.result);
      } finally {
        pending = null;
      }
    } catch (error) {
      if (res.headersSent || res.destroyed) return;
      if (error instanceof HttpError) return reply(error.status, { error: error.message });
      console.error('Tutor request failed:', error.name, error.code ?? '');
      reply(500, { error: 'The local server could not complete the request.' });
    }
  });
  server.once('close', async () => {
    // A closing browser can drop its connection while a CLI is still writing its answer.
    if (pending) await pending.result.catch(() => {});
    await profileUpdate;
    store.close();
  });
  server.listen(port, '127.0.0.1');
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.TUTOR_PORT ?? 4317);
  const dbPath = resolve(process.env.TUTOR_DB ?? '.data/tutor.sqlite');
  const tutor = createServer({ dbPath, port });
  tutor.once('listening', function () {
    console.log(`Socratic Tutor is ready at http://127.0.0.1:${this.address().port}`);
  });
  tutor.once('error', async error => {
    if (error.code !== 'EADDRINUSE') throw error;
    const address = `http://127.0.0.1:${port}`;
    const response = await fetch(address + '/api/pending', {
      signal: AbortSignal.timeout(2000), redirect: 'error'
    }).then(result => result.json()).catch(() => null);
    if (response && Object.hasOwn(response, 'topicId') && Object.hasOwn(response, 'requestId')) {
      console.log(`Socratic Tutor is already running at ${address}`);
    } else {
      console.error(`Port ${port} is in use. Choose a different TUTOR_PORT.`);
      process.exitCode = 1;
    }
    tutor.close();
  });
}
