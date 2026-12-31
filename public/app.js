import { el, append, button, link, progress, experiment, phases, providers } from './workspace.js';
import { skillMap, disconnectMap } from './map.js';
import { renderVisual } from './visual.js';
import { profilePage } from './profile.js';

const screen = document.querySelector('#screen');
const notice = document.querySelector('#notice');
const working = document.querySelector('#working');
const apiRoot = '/api/topics';
let topic;
let dashboard;
let profile;
let selected;
let providerStatus;
let providerModels;
let pending;
let routeVersion = 0;
let watchTimer;
let chosenTitle = '';
let historyTarget;
let submitting = false;

function currentRoute() { return location.hash.slice(1); }
function topicRoute() { return /^[a-f0-9-]{36}$/.test(currentRoute()) ? currentRoute() : null; }
function asDate(time) {
  return new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

async function api(path, body) {
  const response = await fetch(path, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Tutor-Request': '1' },
    body: JSON.stringify(body)
  } : {});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function showError(error) {
  notice.replaceChildren(el('span', '', error.message), button('Refresh', 'text-button', () => load()));
  notice.hidden = false;
  notice.scrollIntoView({ block: 'nearest' });
}

function showWaiting(work) {
  const creating = work.topicId === work.requestId;
  const here = topic?.id === work.topicId;
  const container = el('div', 'turn-pending');
  const sent = JSON.parse(sessionStorage.getItem('submitted') || 'null');
  if (here && sent?.requestId === work.requestId && sent.revision === topic.revision && sent.action === 'answer') {
    const answer = sessionStorage.getItem(draftKey(topic.id, topic.revision))?.trim();
    if (answer) container.append(el('p', 'learner', answer));
  }
  const label = creating ? 'Tutor is preparing your first question' : 'Tutor is thinking';
  const dots = append(el('span', 'thinking-dots'), el('i'), el('i'), el('i'));
  dots.setAttribute('aria-hidden', 'true');
  const bubble = append(el('div', 'thinking'), dots, el('span', '', label));
  container.append(bubble);
  working.textContent = label;

  const form = screen.querySelector('.new-topic');
  if (here) screen.querySelector('.tutor').append(container);
  else if (creating && form) form.querySelector('.primary').after(container);
  else {
    if (!creating) bubble.append(link('Return to topic', '#' + work.topicId));
    screen.prepend(container);
  }
  if (here || (creating && form)) bubble.scrollIntoView({ block: 'nearest' });
}

function updateStatus() {
  const busy = Boolean(pending || submitting);
  screen.setAttribute('aria-busy', String(busy));
  screen.querySelector('.turn-pending')?.remove();
  if (pending) showWaiting(pending);
  else working.textContent = '';
  for (const node of screen.querySelectorAll('[data-turn], form button, form input, form select, form textarea, .picker select')) {
    node.disabled = busy;
  }
}

function showProviders() {
  if (!providerStatus) return;
  const status = id => providers[id] + (providerStatus[id] ? ' · signed in' : ' · check CLI sign-in');
  document.querySelector('#providers').textContent = status('codex') + '   /   ' + status('claude');
  for (const option of document.querySelectorAll('[data-kind=provider] option')) option.textContent = status(option.value);
}

function fillModels(select, provider, value) {
  const models = providerModels?.[provider] ?? [];
  select.replaceChildren(new Option('Default model', ''), ...models.map(model => new Option(model.name, model.id)));
  // A saved choice stays selected while the list loads, or after it leaves the catalog.
  if (value && !models.some(model => model.id === value)) select.add(new Option(value, value));
  select.value = value;
}

function providerPicker(value) {
  const provider = el('select');
  provider.dataset.kind = 'provider';
  provider.setAttribute('aria-label', 'Tutor provider');
  for (const id of ['codex', 'claude']) provider.add(new Option(providers[id], id, false, value.provider === id));
  const model = el('select');
  model.dataset.kind = 'model';
  model.setAttribute('aria-label', 'Tutor model');
  fillModels(model, value.provider, value.model ?? '');
  const read = () => ({ provider: provider.value, model: model.value || null });
  provider.addEventListener('change', () => {
    fillModels(model, provider.value, '');
    selected = read();
  });
  model.addEventListener('change', () => { selected = read(); });
  const node = append(el('div', 'picker'),
    append(el('label', 'provider'), el('span', 'field-label', 'Tutor'), provider),
    append(el('label', 'provider'), el('span', 'field-label', 'Model'), model));
  return { node, read };
}

function startView() {
  const form = el('form', 'new-topic panel');
  const title = el('input');
  title.name = 'topic';
  title.id = 'topic-title';
  title.required = true;
  title.maxLength = 100;
  title.dir = 'auto';
  title.placeholder = 'A subject or skill, e.g. Bayesian reasoning';
  title.value = chosenTitle || sessionStorage.getItem('topicDraft') || '';
  title.addEventListener('input', () => {
    chosenTitle = '';
    sessionStorage.setItem('topicDraft', title.value);
  });
  const label = el('label', 'field-label', 'What do you want to learn?');
  label.htmlFor = title.id;
  const target = el('select');
  target.setAttribute('aria-label', 'Mastery target');
  target.add(new Option('Independent · 4/5', '4'));
  target.add(new Option('Can teach it · 5/5', '5'));
  const picker = providerPicker(selected ?? {
    provider: providerStatus?.codex === false && providerStatus.claude ? 'claude' : 'codex'
  });
  const submit = el('button', 'button primary', 'Start diagnostic');
  append(form, label, title, append(el('div', 'form-options'), picker.node,
    append(el('label'), el('span', 'field-label', 'Mastery target'), target)), submit,
    el('p', 'small muted', 'Live lessons use the selected provider’s account. Progress saves locally after every turn.'));
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (title.value.trim()) start(title.value.trim(), picker.read(), Number(target.value));
    else title.focus();
  });
  const demo = dashboard.topics.find(item => item.provider === 'demo');
  const sample = experiment(() => {
    if (demo) location.hash = demo.id;
    else start('Linear functions', { provider: 'demo' }, 4);
  }, demo);
  sample.querySelector('button').dataset.turn = '';
  return [append(el('div', 'intro'), el('h1', '', 'Learn by reasoning.'),
    el('p', '', 'Start with a few questions. Your answers shape the next lesson.')),
    append(el('div', 'start-grid'), form, sample)];
}

function showTurn(id) {
  const transcript = document.querySelector('.transcript');
  const item = document.getElementById('turn-' + id);
  if (item && transcript) {
    transcript.open = true;
    item.focus();
    item.scrollIntoView({ block: 'center' });
  }
}

function openTurn(topicId, turnId) {
  if (topic?.id === topicId) showTurn(turnId);
  else {
    historyTarget = turnId;
    location.hash = topicId;
  }
}

function recommendations(items) {
  if (!items.length) return null;
  const cards = el('div', 'cards');
  for (const item of items) {
    const source = button('Why this topic?', 'text-button', () => openTurn(item.fromId, item.sourceTurnId));
    const choose = button(item.demo ? 'Explore with an agent' : 'Choose topic', 'button secondary', () => {
      chosenTitle = item.title;
      location.hash = 'new';
    });
    cards.append(append(el('article', 'panel suggestion'), el('span', 'eyebrow', item.relation), el('h3', '', item.title),
      el('p', '', item.reason), el('span', 'small muted', (item.demo ? 'Demo · ' : '') + item.from + ' / ' + item.skill),
      append(el('div', 'spread'), source, choose)));
  }
  return append(el('section', 'library'), el('h2', '', 'Suggested next topics'), cards);
}

function topicCard(item) {
  const card = link('', '#' + item.id, 'panel topic-card');
  const diagnostic = item.phase === 'diagnostic';
  const state = diagnostic ? item.attempts + ' answered' : item.progress + '% to target';
  const diagnosticProgress = 100 * item.attempts / (item.skills >= 4 ? 5 : 4);
  append(card, append(el('div', 'spread small'), el('span', 'tag', phases[item.phase]), el('span', 'muted', providers[item.provider])),
    el('h3', '', item.title), el('p', 'muted', item.phase === 'diagnostic' ? 'Finding your starting level' : item.currentSkill),
    diagnostic ? progress(diagnosticProgress, 'Diagnostic progress') : progress(item.progress, 'Progress toward target'),
    append(el('div', 'spread small'), el('span', '', state),
      item.due ? el('b', 'due', item.due + ' due') : el('span', '', item.skills + ' skills')),
    el('span', 'small muted', asDate(item.updated)));
  return card;
}

function dashboardView() {
  const { topics, suggestions } = dashboard;
  if (currentRoute() === 'profile') {
    const recent = topics.find(item => item.provider !== 'demo')?.provider;
    return profilePage(profile, {
      change: changeProfile, openTurn,
      picker: () => providerPicker(selected ?? { provider: recent ?? 'codex' })
    });
  }
  if (currentRoute() === 'new' || (!topics.length && currentRoute() !== 'reviews')) return startView();
  if (currentRoute() === 'reviews') {
    const due = topics.filter(item => item.due);
    const cards = el('div', 'cards');
    for (const item of due) cards.append(topicCard(item));
    return [append(el('div', 'intro'), el('h1', '', 'Spaced review'),
      el('p', '', due.length ? 'Open a topic to continue. Earlier skills return between practice questions.' :
        'You’re caught up. Reviews appear here as you practice and as time passes.')),
      cards, link('Back to overview', '#', 'text-button')];
  }
  const last = topics.find(item => item.phase !== 'mastered' || item.due);
  const view = [el('h1', 'dashboard-title', 'Your learning')];
  if (last) {
    const description = last.question || (last.phase === 'placement' ?
      'Your skill map is ready. Choose a starting point.' : 'A spaced review is ready.');
    view.push(append(el('section', 'resume'), append(el('div'), el('span', 'eyebrow', 'Pick up where you left off'),
      el('h2', '', last.title), el('p', 'excerpt', description)), link('Resume lesson →', '#' + last.id, 'button primary')));
  }
  const cards = el('div', 'cards');
  for (const item of topics) cards.append(topicCard(item));
  view.push(append(el('section', 'library'), el('h2', '', 'Your topics'), cards), recommendations(suggestions));
  return view.filter(Boolean);
}

function transcript(data) {
  const count = data.history.length;
  const details = append(el('details', 'transcript'), el('summary', '', 'Lesson history · ' + count + (count === 1 ? ' turn' : ' turns')));
  const list = el('ol');
  const actions = { harder: 'Harder question', easier: 'Easier question', focus: 'Changed focus', continue: 'Continued lesson', hint: 'Requested a hint', tell: 'Requested explanation' };
  for (const [index, turn] of data.history.entries()) {
    const item = el('li');
    item.id = 'turn-' + turn.id;
    item.tabIndex = -1;
    item.append(el('span', 'small muted', providers[turn.provider] + (turn.model ? ' · ' + turn.model : '') + ' · ' + asDate(turn.created)));
    if (turn.answered) item.append(el('p', 'history-question', turn.answered.question));
    if (turn.action !== 'start') item.append(el('p', 'learner', turn.learner || actions[turn.action]));
    const current = index === count - 1;
    if (!current && turn.tutor.lead) item.append(el('p', '', turn.tutor.lead));
    const answeredNext = data.history[index + 1]?.answered;
    const stimulus = turn.answered?.visual ?? (!current && !answeredNext && turn.tutor.visual);
    if (stimulus) {
      const visual = append(el('details'), el('summary', '', 'View ' + stimulus.title));
      visual.addEventListener('toggle', () => {
        if (visual.open && visual.childElementCount === 1) visual.append(renderVisual(stimulus));
      });
      item.append(visual);
    }
    if (!current && !answeredNext && turn.tutor.question) item.append(el('p', 'history-question', turn.tutor.question));
    list.append(item);
  }
  return append(details, list);
}

function responseForm(lesson) {
  const form = el('form', 'answer-form');
  const textarea = el('textarea');
  textarea.rows = 3;
  textarea.maxLength = 6000;
  textarea.dir = 'auto';
  textarea.id = 'answer';
  textarea.required = true;
  textarea.placeholder = topic.provider === 'demo' ? 'Enter a number or an (x, y) pair' : 'Explain your thinking…';
  const key = draftKey(topic.id, topic.revision);
  textarea.value = sessionStorage.getItem(key) ?? '';
  textarea.addEventListener('input', () => sessionStorage.setItem(key, textarea.value));
  const label = el('label', 'field-label', 'Your response');
  label.htmlFor = 'answer';
  const row = el('div', 'spread');
  if (lesson.pending.mode === 'practice') {
    const options = append(el('details', 'question-options'), el('summary', '', 'Question options'));
    for (const [action, name] of [['hint', 'Get a hint'], ['easier', 'Easier'], ['harder', 'Harder'], ['tell', 'Just tell me']]) {
      options.append(button(name, 'text-button', () => send(action)));
    }
    row.append(options);
  }
  row.append(el('button', 'button primary', 'Send response'));
  form.addEventListener('submit', event => {
    event.preventDefault();
    const answer = textarea.value.trim();
    if (!answer) return textarea.focus();
    if (answer.toLowerCase() === 'show progress') {
      document.querySelector('#skill-map').focus();
      textarea.value = '';
      sessionStorage.removeItem(key);
      return;
    }
    const commands = new Map([['just tell me', 'tell'], ['easier', 'easier'], ['harder', 'harder']]);
    const command = lesson.pending.mode === 'practice' && commands.get(answer.toLowerCase());
    send(command || 'answer', answer);
  });
  textarea.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) form.requestSubmit();
  });
  return append(form, label, textarea, row);
}

function topicView() {
  const { lesson, history, provider, due } = topic;
  const { phase, skills } = lesson;
  const phaseText = phase === 'diagnostic' ? 'Diagnostic · ' + (lesson.diagnosticIndex + 1) + ' of ' + (skills.length >= 4 ? 5 : 4) :
    phase === 'final' ? 'Final assessment · ' + (lesson.final.length + 1) + ' of ' + (skills.length + 1) : phases[phase];
  const heading = append(el('div', 'heading'), append(el('div', 'spread'), el('span', 'eyebrow', phaseText),
    el('span', 'small muted', 'Saved locally · ' + asDate(history.at(-1).created))), el('h1', '', lesson.title),
    button('View skill map ↓', 'mobile-map text-button', () => document.querySelector('#skill-map').focus()));
  const panel = el('section', 'panel tutor');
  panel.tabIndex = -1;
  append(panel, append(el('div', 'spread'), el('h2', '', 'Tutor'),
    provider === 'demo' ? el('span', 'tag', 'Offline demo') :
      providerPicker(selected ?? { provider, model: history.at(-1).model }).node),
    history.length > 1 && transcript(topic));
  const latest = history.at(-1);
  if (latest.learner && latest.action === 'answer') panel.append(el('p', 'learner', latest.learner));
  const message = el('div', 'message');
  const { lead, question, visual } = latest.tutor;
  if (lead) message.append(el('p', 'lead', lead));
  if (visual) message.append(renderVisual(visual));
  if (question) message.append(el('p', 'prompt', question));
  if (latest.profiled && lesson.pending) message.append(link('Shaped by your learning profile', '#profile', 'small profile-link'));
  panel.append(message);
  if (lesson.pending) panel.append(responseForm(lesson));
  else if (phase === 'placement' || due.length) {
    const proceed = button(phase === 'placement' ? 'Begin practice' : 'Start review', 'button primary', () => send('continue'));
    proceed.dataset.turn = '';
    panel.append(proceed);
  } else if (phase === 'mastered') {
    panel.append(link('See all topics', '#', 'button secondary'));
  }
  const related = lesson.pending?.mode !== 'review' && recommendations(dashboard.suggestions.filter(item => item.fromId === topic.id));
  return [heading, append(el('div', 'lesson-grid'), panel, skillMap(topic, send, showTurn)), related].filter(Boolean);
}

function render() {
  disconnectMap();
  document.querySelector('#count').textContent = dashboard.topics.reduce((sum, item) => sum + item.due, 0) || '';
  for (const item of document.querySelectorAll('nav a')) {
    if (item.hash.slice(1) === currentRoute()) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  document.title = topic ? topic.lesson.title + ' · Socratic Tutor' : 'Socratic Tutor';
  screen.replaceChildren(...(topic ? topicView() : dashboardView()));
  showProviders();
  updateStatus();
  if (historyTarget && topic) {
    showTurn(historyTarget);
    historyTarget = null;
  } else if (chosenTitle && currentRoute() === 'new') document.querySelector('#topic-title').focus();
}

function draftKey(id, revision) { return 'response:' + id + ':' + revision; }

async function load() {
  const version = ++routeVersion;
  clearTimeout(watchTimer);
  notice.hidden = true;
  const id = topicRoute();
  try {
    const work = await api('/api/pending');
    const [library, detail, insights] = await Promise.all([
      api(apiRoot), id ? api(apiRoot + '/' + id) : null, currentRoute() === 'profile' ? api('/api/profile') : null
    ]);
    if (version !== routeVersion) return;
    dashboard = library;
    topic = detail;
    profile = insights;
    pending = work.topicId ? work : null;
    const unfinished = JSON.parse(sessionStorage.getItem('submitted') || 'null');
    if (!pending && unfinished && !submitting) {
      sessionStorage.removeItem('submitted');
      const saved = library.topics.find(item => item.id === unfinished.topicId);
      if (saved?.revision > unfinished.revision) {
        sessionStorage.removeItem(draftKey(saved.id, unfinished.revision));
        if (!unfinished.revision && !id) {
          sessionStorage.removeItem('topicDraft');
          location.hash = saved.id;
          return;
        }
      } else showError(new Error('The last request stopped before saving. You can submit again.'));
    }
    render();
    if (pending && !submitting) watchTimer = setTimeout(() => checkPending(version), 1100);
    if (profile?.updating) setTimeout(() => watchProfile(version), 1500);
  } catch (error) {
    if (version === routeVersion) {
      showError(error);
      screen.setAttribute('aria-busy', 'false');
    }
  }
}

async function checkPending(version) {
  if (version !== routeVersion) return;
  try {
    const work = await api('/api/pending');
    if (version !== routeVersion) return;
    if (work.topicId) watchTimer = setTimeout(() => checkPending(version), 1100);
    else await load();
  } catch (error) {
    if (version === routeVersion) {
      pending = null;
      updateStatus();
      showError(error);
    }
  }
}

async function watchProfile(version) {
  if (version !== routeVersion) return;
  try {
    const latest = await api('/api/profile');
    if (version !== routeVersion) return;
    if (latest.updating) setTimeout(() => watchProfile(version), 1500);
    else await load();
  } catch (error) {
    if (version === routeVersion) showError(error);
  }
}

async function changeProfile(body) {
  try {
    await api('/api/profile', body);
    if (currentRoute() === 'profile') await load();
    return true;
  } catch (error) {
    showError(error);
    return false;
  }
}

async function submit(body) {
  if (pending || submitting) return;
  const creating = !body.revision;
  const topicId = creating ? body.id : topic.id;
  const route = currentRoute();
  const work = { topicId, requestId: body.id, revision: body.revision ?? 0, action: body.action };
  sessionStorage.setItem('submitted', JSON.stringify(work));
  submitting = true;
  pending = work;
  notice.hidden = true;
  updateStatus();
  try {
    await api(creating ? apiRoot : apiRoot + '/' + topicId, body);
    sessionStorage.removeItem(draftKey(topicId, work.revision));
    if (creating && body.provider !== 'demo') {
      chosenTitle = '';
      sessionStorage.removeItem('topicDraft');
    }
    sessionStorage.removeItem('submitted');
    submitting = false;
    pending = null;
    if (creating && currentRoute() === route) location.hash = topicId;
    else {
      await load();
      if (topicRoute() === topicId) {
        const message = document.querySelector('.message');
        if (message) {
          message.tabIndex = -1;
          message.focus({ preventScroll: true });
          message.scrollIntoView({ block: 'nearest' });
        }
      }
    }
  } catch (error) {
    submitting = false;
    pending = null;
    if (error instanceof TypeError) await load();
    else {
      sessionStorage.removeItem('submitted');
      showError(error);
    }
  } finally {
    updateStatus();
  }
}

function start(title, choice, target) {
  return submit({ id: crypto.randomUUID(), title, ...choice, target });
}

function send(action, text = '', skill = null) {
  return submit({ revision: topic.revision, id: crypto.randomUUID(), ...(selected ?? { provider: topic.provider, model: topic.history.at(-1).model ?? null }), action, text, skill });
}

window.addEventListener('hashchange', () => {
  selected = null;
  window.scrollTo(0, 0);
  load();
});
api('/api/providers').then(status => {
  providerStatus = status;
  showProviders();
  if (!topic && !selected && !status.codex && status.claude) {
    const select = document.querySelector('[data-kind=provider]');
    if (select) {
      select.value = 'claude';
      fillModels(document.querySelector('[data-kind=model]'), 'claude', '');
    }
  }
}).catch(() => { document.querySelector('#providers').textContent = 'Could not verify local sign-ins.'; });
api('/api/models').then(models => {
  providerModels = models;
  for (const picker of document.querySelectorAll('.picker')) {
    const [provider, model] = picker.querySelectorAll('select');
    fillModels(model, provider.value, model.value);
  }
}).catch(() => {});
load();
