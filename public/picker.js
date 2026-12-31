import { el, append, providers } from './workspace.js';

const catalog = { models: null, status: null };
let current;
let count = 0;

// 'claude-opus-5-6' and 'gpt-6.3-astra' both name a family and a version.
export function parseModel(id) {
  const claude = id.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?$/);
  const gpt = id.match(/^gpt-(\d+(?:\.\d+)?)-([a-z]+)$/);
  const [family, version] = claude ? [claude[1], claude[2] + (claude[3] ? '.' + claude[3] : '')] :
    gpt ? [gpt[2], gpt[1]] : [];
  if (!family) return { family: id, version: '', name: id };
  const title = family[0].toUpperCase() + family.slice(1);
  return { family: title, version, name: claude ? title + ' ' + version : 'GPT-' + version + ' ' + title };
}

export function modelFamilies(models) {
  const families = new Map();
  for (const { id, note } of models) {
    const model = parseModel(id);
    if (!families.has(model.family)) families.set(model.family, { name: model.family, note, versions: [] });
    families.get(model.family).versions.push({ id, ...model });
  }
  return [...families.values()];
}

// Sign-in status and the model list arrive after the first render.
export function updateTutors(details) {
  Object.assign(catalog, details);
  current?.refresh();
}

function option(group, value, checked, className, onPick) {
  const input = el('input');
  input.type = 'radio';
  input.name = group;
  input.value = value;
  input.checked = checked;
  input.addEventListener('change', onPick);
  return { input, label: append(el('label', className), input) };
}

export function tutorPicker(value, onChange) {
  const id = 'tutor-picker-' + ++count;
  let choice = { provider: value.provider, model: value.model ?? null };
  // Looking at the other provider and coming back keeps the version picked there.
  const remembered = { [choice.provider]: choice.model };

  const node = el('div', 'picker');
  const trigger = el('button', 'picker-trigger');
  trigger.type = 'button';
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('popovertarget', id);
  const panel = el('div', 'picker-panel');
  panel.id = id;
  panel.popover = 'auto';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Choose a tutor');
  const tabs = append(el('fieldset', 'picker-tabs'), el('legend', 'sr-only', 'Provider'));
  const list = append(el('fieldset', 'picker-models'));
  append(node, trigger, append(panel, tabs, list));

  const labels = {};
  for (const provider of ['codex', 'claude']) {
    const { input, label } = option(id + '-provider', provider, false, 'picker-tab', () => {
      pick({ provider, model: remembered[provider] ?? null });
      renderModels();
      place();
    });
    const state = el('span', 'picker-status');
    append(label, el('b', '', providers[provider]), state);
    tabs.append(label);
    labels[provider] = { input, state };
  }

  function pick(next) {
    choice = next;
    remembered[choice.provider] = choice.model;
    renderTrigger();
    onChange(choice);
  }

  function renderTrigger() {
    const name = choice.model ? parseModel(choice.model).name : 'Default model';
    trigger.replaceChildren(el('b', '', name), el('span', '', providers[choice.provider]));
    trigger.setAttribute('aria-label', 'Tutor: ' + providers[choice.provider] + ', ' + name);
  }

  function modelOption(model, className) {
    const made = option(id + '-model', model ?? '', choice.model === model, className, () => pick({ ...choice, model }));
    // A pointer click settles the choice. Arrow keys also click, with detail 0, and keep browsing.
    made.input.addEventListener('click', event => { if (event.detail) panel.hidePopover(); });
    return made;
  }

  function renderModels() {
    const models = catalog.models?.[choice.provider] ?? [];
    // A saved choice stays available while the list loads, or after it leaves the catalog.
    const missing = choice.model && !models.some(model => model.id === choice.model) ? [{ id: choice.model }] : [];
    const standard = append(modelOption(null, 'picker-default').label,
      append(el('span'), el('b', '', 'Default'), el('small', '', 'Let ' + providers[choice.provider] + ' decide')));
    const rows = modelFamilies([...missing, ...models]).map(family => {
      const versions = el('div', 'picker-versions');
      for (const version of family.versions) {
        const { input, label } = modelOption(version.id, 'picker-version');
        input.setAttribute('aria-label', version.name);
        versions.append(append(label, el('span', '', version.version || 'Select')));
      }
      return append(el('div', 'picker-family'),
        append(el('div'), el('b', '', family.name), family.note && el('small', '', family.note)), versions);
    });
    const focused = list.contains(document.activeElement);
    list.replaceChildren(el('legend', 'sr-only', 'Model'), standard, ...rows);
    if (focused) list.querySelector(':checked')?.focus({ preventScroll: true });
  }

  function refresh() {
    for (const [provider, { input, state }] of Object.entries(labels)) {
      input.checked = provider === choice.provider;
      const signedIn = catalog.status?.[provider];
      state.textContent = signedIn === undefined ? 'Checking…' : signedIn ? 'Signed in' : 'Check CLI sign-in';
      state.dataset.state = signedIn === undefined ? '' : signedIn ? 'ready' : 'problem';
    }
    renderTrigger();
    renderModels();
  }

  // The panel sits in the top layer, so place it against the button in page coordinates.
  // It opens where it fits, or scrolls on the roomier side, and stays there while providers change.
  let upward = false;
  function place(event) {
    const anchor = trigger.getBoundingClientRect();
    const below = innerHeight - anchor.bottom - 20;
    const over = anchor.top - 20;
    panel.style.maxHeight = 'none';
    if (event) upward = panel.offsetHeight > below && over > below;
    panel.style.maxHeight = Math.max(240, upward ? over : below) + 'px';
    const { offsetWidth: width, offsetHeight: height } = panel;
    const edge = document.documentElement.clientWidth - width - 12;
    panel.style.left = scrollX + Math.max(12, Math.min(anchor.left, edge)) + 'px';
    panel.style.top = scrollY + (upward ? anchor.top - height - 8 : anchor.bottom + 8) + 'px';
  }
  panel.addEventListener('toggle', event => {
    const open = event.newState === 'open';
    if (open) {
      place(event);
      const chosen = list.querySelector(':checked');
      chosen?.focus({ preventScroll: true });
      // Reveal a choice further down the list without moving the page.
      if (chosen) panel.scrollTop = Math.max(0, chosen.parentElement.offsetTop - panel.clientHeight / 2);
      addEventListener('resize', place);
    } else removeEventListener('resize', place);
  });
  panel.addEventListener('keydown', event => {
    // Enter confirms the choice instead of submitting the surrounding form.
    if (event.key === 'Enter') {
      event.preventDefault();
      panel.hidePopover();
    }
  });

  refresh();
  current = {
    refresh,
    set(next) {
      choice = { provider: next.provider, model: next.model ?? null };
      refresh();
    }
  };
  return { node, read: () => choice, set: current.set };
}
