import { el, append, button, link } from './workspace.js';

const groups = [
  ['weakness', 'To strengthen'],
  ['strength', 'What you do well'],
  ['preference', 'What helps you']
];
const wording = { plain: 'Stated plainly', hedged: 'Hedged', unsure: 'Unsure' };
const noteDraft = 'profileNote';

function insightCard(insight, { change, openTurn }) {
  const sources = el('ul');
  for (const item of insight.evidence) {
    const open = button(item.question, 'text-button', () => openTurn(item.topicId, item.turnId));
    sources.append(append(el('li'), el('span', 'small muted', item.topic + ' / ' + item.skill), open));
  }
  const dismiss = button('Not accurate', 'text-button', () => change({ action: 'dismiss', insight: insight.id }));
  dismiss.setAttribute('aria-label', 'Not accurate: ' + insight.title);
  return append(el('article', 'panel insight'), el('h3', '', insight.title), el('p', '', insight.detail),
    append(el('p', 'small adapt'), el('b', '', 'Tutor: '), el('span', '', insight.adapt)),
    append(el('div', 'spread small'),
      append(el('details'), el('summary', '', 'Based on ' + insight.evidence.length + ' answers'), sources), dismiss));
}

function status(profile, { change, picker }) {
  const { answers, unread, minimum, updating, updated, error } = profile;
  const bar = el('section', 'panel profile-status');
  const count = number => number + (number === 1 ? ' answer' : ' answers');
  let text;
  if (updating) text = 'Reading your answers. You can leave this page.';
  else if (answers < minimum) text = `Answer ${count(minimum - answers)} more in live lessons to start your profile. Demo answers don’t count.`;
  else if (!updated) text = count(answers) + ' ready to read.';
  else text = 'Updated ' + new Date(updated).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) +
    (unread ? ' · ' + unread + ' new since then' : ' · ' + count(answers) + ' read');
  const line = el('p', '', text);
  line.setAttribute('role', 'status');
  bar.append(line);
  if (!updating && unread && answers >= minimum) {
    const select = picker();
    bar.append(append(el('div', 'profile-actions'), select, button(updated ? 'Update profile' : 'Create profile', 'button primary', event => {
      event.currentTarget.disabled = true;
      change({ action: 'update', provider: select.querySelector('select').value });
    })));
  }
  if (updated && profile.topics.length === 1) {
    bar.append(el('p', 'small muted profile-caveat', 'Everything here comes from ' + profile.topics[0] + '. Another topic will show which patterns carry over.'));
  }
  if (error && !updating) bar.append(el('p', 'small profile-error', 'Last update failed. ' + error));
  return bar;
}

function confidenceTable(rows) {
  const table = el('table', 'confidence');
  const head = el('tr');
  for (const name of ['Wording', 'Correct', 'Partial', 'Incorrect']) {
    const cell = el('th', '', name);
    cell.scope = 'col';
    head.append(cell);
  }
  const body = el('tbody');
  for (const row of rows) {
    const name = el('th', '', wording[row.confidence]);
    name.scope = 'row';
    body.append(append(el('tr'), name, ...['correct', 'partial', 'incorrect'].map(key => el('td', '', String(row[key])))));
  }
  return append(el('section', 'panel'), el('h2', '', 'Confidence and accuracy'),
    el('p', 'small muted', 'How sure your wording sounded, against how the answer was graded.'),
    append(table, append(el('thead'), head), body));
}

function noteForm(profile, change) {
  const form = el('form', 'panel note-form');
  const label = el('label', 'field-label', 'Tell the tutor what you prefer');
  const input = el('textarea');
  input.id = 'profile-note';
  label.htmlFor = input.id;
  input.rows = 3;
  input.maxLength = 500;
  input.dir = 'auto';
  input.placeholder = 'e.g. Use networking examples and keep the setup short.';
  input.value = sessionStorage.getItem(noteDraft) ?? profile.note;
  const save = el('button', 'button secondary', 'Save preferences');
  input.addEventListener('input', () => {
    sessionStorage.setItem(noteDraft, input.value);
    save.textContent = 'Save preferences';
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const text = input.value;
    save.disabled = true;
    if (await change({ action: 'note', text })) {
      if (sessionStorage.getItem(noteDraft) === text) sessionStorage.removeItem(noteDraft);
      save.textContent = 'Saved';
      const current = document.querySelector('.note-form .button');
      if (current) current.textContent = 'Saved';
    }
    save.disabled = false;
  });
  return append(form, label, input, el('p', 'small muted', 'This takes priority over the patterns above.'), save);
}

export function profilePage(profile, actions) {
  const { insights, dismissed, calibration, misconceptions, updated } = profile;
  const view = [append(el('div', 'intro'), el('h1', '', 'How you learn'),
    el('p', '', 'Patterns in your answers across topics. The tutor uses them to shape practice questions, never to grade you.')),
    status(profile, actions)];
  for (const [kind, title] of groups) {
    const found = insights.filter(insight => insight.kind === kind);
    if (!found.length) continue;
    view.push(append(el('section', 'library'), el('h2', '', title),
      append(el('div', 'insights'), ...found.map(insight => insightCard(insight, actions)))));
  }
  if (updated && !insights.length) view.push(el('p', 'muted', 'No clear patterns yet. More answers will help.'));

  const grid = el('div', 'profile-grid');
  if (calibration.some(row => row.answers)) grid.append(confidenceTable(calibration));
  grid.append(noteForm(profile, actions.change));
  if (misconceptions.length) {
    const list = el('ul', 'open-ideas');
    for (const item of misconceptions) {
      list.append(append(el('li'), el('span', '', item.text), link(item.topic + ' / ' + item.skill, '#' + item.topicId, 'small')));
    }
    grid.append(append(el('section', 'panel'), el('h2', '', 'Ideas to revisit'),
      el('p', 'small muted', 'Misconceptions you haven’t yet cleared up in a later answer.'), list));
  }
  view.push(grid);
  if (dismissed.length) {
    const list = append(el('details', 'dismissed'), el('summary', '', 'Marked not accurate · ' + dismissed.length));
    for (const insight of dismissed) {
      list.append(append(el('div', 'spread'), el('span', '', insight.title),
        button('Restore', 'text-button', () => actions.change({ action: 'restore', insight: insight.id }))));
    }
    view.push(list);
  }
  return view;
}
