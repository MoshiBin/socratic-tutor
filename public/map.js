import { el, append, button, levels, progress } from './workspace.js';
import { checksToConfirm, estimatedLevel, mapEvidence } from './evidence.js';

let observer;
export function disconnectMap() {
  observer?.disconnect();
}

function placementLabel(skill) {
  const estimate = estimatedLevel(skill);
  if (estimate) return 'Looks like ' + estimate + '/5';
  if (skill.unused) return 'New to you';
  return skill.checks ? 'Level not clear yet' : 'Not checked yet';
}

function nodeStatus(skill, target, focused, due) {
  if (focused) return ['focus', 'Focus'];
  if (due) return ['pending', 'Review due'];
  if (skill.level >= target) return ['complete', 'At target'];
  if (skill.level) return ['started', ''];
  return [estimatedLevel(skill) ? 'estimated' : 'new', placementLabel(skill)];
}

function skillNode(skill, target, focused, due, onSelect) {
  const node = button('', 'skill-node', onSelect);
  const meta = el('span', 'node-meta');
  const [state, status] = nodeStatus(skill, target, focused, due);
  node.dataset.state = state;
  node.setAttribute('aria-controls', 'skill-details');
  if (status) meta.append(el('span', 'node-status', status));
  if (skill.level) meta.append(el('span', 'node-level', skill.level + '/5'));
  else if (focused || due) meta.append(el('span', 'node-level', placementLabel(skill)));
  return append(node, el('strong', '', skill.title), meta);
}

export function skillLayout(skills) {
  const depth = new Map();
  const edges = [];
  const dependencies = new Map();
  const ancestors = new Map();
  for (const skill of skills) {
    const parents = (skill.prerequisites ?? []).filter(id => depth.has(id));
    dependencies.set(skill.id, parents);
    const rank = parents.length ? 1 + Math.max(...parents.map(id => depth.get(id))) : 0;
    depth.set(skill.id, rank);
    // A → B → C already shows A → C. Keep all direct prerequisites in the details.
    const inherited = new Set(parents.flatMap(id => [...ancestors.get(id)]));
    for (const id of parents) if (!inherited.has(id)) edges.push([id, skill.id]);
    ancestors.set(skill.id, new Set([...inherited, ...parents]));
  }
  return { depth, edges, dependencies };
}

function drawEdges(graph, edges, nodes) {
  if (!edges.length) return () => {};
  const canvas = el('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  graph.prepend(canvas);
  const redraw = () => {
    const bounds = graph.getBoundingClientRect();
    if (!bounds.width) return;
    const ratio = Math.min(window.devicePixelRatio, 2);
    canvas.width = bounds.width * ratio;
    canvas.height = bounds.height * ratio;
    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    ctx.lineJoin = 'round';
    for (const [from, to] of edges) {
      const start = nodes.get(from);
      const end = nodes.get(to);
      const active = start.ariaPressed === 'true' || end.ariaPressed === 'true';
      ctx.strokeStyle = active ? '#368e80' : '#a3bdb5';
      ctx.lineWidth = active ? 2 : 1.5;
      const a = start.getBoundingClientRect();
      const b = end.getBoundingClientRect();
      const x = a.left - bounds.left + a.width / 2;
      const y = a.bottom - bounds.top;
      const tx = b.left - bounds.left + b.width / 2;
      const ty = b.top - bounds.top;
      ctx.beginPath();
      ctx.moveTo(x, y);
      // Use the gutter if the path skips a rank or a row has wrapped.
      if (start.parentElement.nextElementSibling !== end.parentElement ||
          a.bottom < start.parentElement.getBoundingClientRect().bottom - 1 ||
          b.top > end.parentElement.getBoundingClientRect().top + 1) {
        ctx.lineTo(x, y + 6);
        ctx.lineTo(5, y + 6);
        ctx.lineTo(5, ty - 6);
        ctx.lineTo(tx, ty - 6);
      } else if (Math.abs(x - tx) > 1) {
        const mid = (y + ty) / 2;
        const radius = Math.min(9, Math.abs(tx - x) / 2);
        ctx.arcTo(x, mid, tx, mid, radius);
        ctx.arcTo(tx, mid, tx, ty, radius);
      }
      ctx.lineTo(tx, ty);
      ctx.stroke();
    }
  };
  observer = new ResizeObserver(redraw);
  observer.observe(graph);
  for (const node of nodes.values()) observer.observe(node);
  return redraw;
}

export function skillMap(topic, send, showTurn) {
  const { lesson, history, due } = topic;
  const { skills, target, phase, pending } = lesson;
  const header = append(el('header', 'map-header'), el('h2', '', 'Skill map'),
    el('p', 'map-target', 'Target · ' + levels[target] + ' ' + target + '/5'));
  const panel = append(el('section', 'panel skill-panel'), header);
  panel.id = 'skill-map';
  panel.tabIndex = -1;
  if (phase === 'diagnostic') {
    const count = skills.length >= 4 ? 5 : 4;
    append(header, progress(100 * lesson.diagnosticIndex / count, 'Diagnostic progress'),
      el('b', '', lesson.diagnosticIndex + ' of ' + count + ' done'));
    return append(panel, el('p', 'map-intro muted', 'Your first estimates appear once you finish the diagnostic. It samples a few skills, so the rest will show as not checked yet.'));
  }
  const focus = pending?.skill ?? lesson.focus;
  const { percent, ...counts } = mapEvidence(lesson);
  if (percent === null) {
    const labels = [['confirmed', 'confirmed'], ['estimated', 'estimated'], ['unclear', 'not clear yet'], ['unused', 'new to you'], ['unchecked', 'not checked yet']];
    header.append(el('p', 'map-counts', labels.filter(([key]) => counts[key])
      .map(([key, label]) => (counts[key] + ' ' + label).replaceAll(' ', '\u00a0')).join(' · ')));
  } else append(header, progress(percent, 'Confirmed progress toward target'), el('b', '', percent + '% confirmed'));
  const graph = el('div', 'graph');
  const nodes = new Map();
  const selected = el('div', 'selected-skill');
  selected.id = 'skill-details';
  const { depth, edges, dependencies } = skillLayout(skills);
  const rows = [];
  for (const skill of skills) {
    const rank = depth.get(skill.id);
    const focused = pending?.mode !== 'review' && skill.id === focus && phase !== 'mastered';
    const node = skillNode(skill, target, focused, due.includes(skill.id), () => {
      select(skill.id);
      selected.querySelector('h4').scrollIntoView({ block: 'nearest' });
    });
    nodes.set(skill.id, node);
    if (!rows[rank]) rows[rank] = el('div', 'graph-row');
    rows[rank].append(node);
  }
  graph.append(...rows);
  append(panel, graph, selected);
  const redraw = drawEdges(graph, edges, nodes);
  function select(id) {
    const skill = skills.find(item => item.id === id);
    for (const [key, node] of nodes) node.ariaPressed = String(key === id);
    selected.replaceChildren();
    const branch = lesson.branches[skill.branch];
    append(selected, el('h3', 'eyebrow', branch), el('h4', '', skill.title),
      el('span', 'skill-placement', skill.level ? 'Level ' + skill.level + ' · ' + levels[skill.level] : placementLabel(skill)));
    if (phase === 'final' || pending?.mode === 'review') {
      redraw();
      return;
    }
    selected.append(el('p', '', skill.goal));
    const parents = dependencies.get(id);
    if (parents.length) {
      const links = append(el('div', 'small parents'), el('span', '', 'Builds on'));
      for (const key of parents) {
        links.append(button(skills.find(item => item.id === key).title, 'text-button', () => {
          select(key);
          nodes.get(key).focus();
        }));
      }
      selected.append(links);
    }
    const estimate = estimatedLevel(skill);
    if (estimate) {
      const checks = checksToConfirm(skill);
      selected.append(el('p', 'small muted', 'An estimate from your answers so far, close to “' + levels[estimate] + '”. ' +
        checks + ' more independent ' + (checks === 1 ? 'check' : 'checks') + ' at this level to confirm.'));
    } else if (skill.credit.length && skill.level < target) {
      const earned = skill.credit.length;
      const remaining = [];
      if (earned < 2) remaining.push('another independent check');
      if (!skill.credit.some(item => item.recall)) remaining.push('unaided recall');
      if (skill.level === 4) {
        if (!skill.credit.some(item => item.edgeCase)) remaining.push('an edge case');
        if (!skill.credit.some(item => item.teachBack)) remaining.push('a clear teach-back');
      }
      const next = remaining.length ? ' Still needed — ' + remaining.join(', ') + '.' : '';
      const candidate = skill.credit.find(item => item.level > skill.level);
      const goal = candidate ? ' toward level ' + candidate.level : ' toward the next level';
      selected.append(el('p', 'small muted', earned + ' independent ' + (earned === 1 ? 'check' : 'checks') + goal + '.' + next));
    }
    const related = history.filter(turn => turn.grade?.independent && !turn.answered?.assisted &&
      turn.grade.relatedEvidence?.some(note => note.skill === id));
    for (const turn of related) {
      const note = turn.grade.relatedEvidence.find(item => item.skill === id);
      selected.append(append(el('div', 'evidence'), el('b', '', 'Observed in another answer'),
        el('p', '', note.evidence), button('See exchange', 'text-button', () => showTurn(turn.id))));
    }
    const checks = history.filter(turn => turn.answered?.skill === id && turn.grade && turn.grade.verdict !== 'clarification');
    const notes = lesson.misconceptions.filter(note => note.skill === id);
    if (checks.length) {
      const details = append(el('details'), el('summary', '', 'Evidence · ' + checks.length + (checks.length === 1 ? ' attempt' : ' attempts')));
      for (const check of checks.reverse()) {
        const grade = check.grade;
        const label = check.levelAfter > check.levelBefore ? 'Reached level ' + check.levelAfter :
          grade.verdict === 'correct' ? 'Correct' : grade.verdict === 'partial' ? 'Partially demonstrated' : 'Revisit';
        append(details, append(el('div', 'evidence'), el('b', '', label), el('p', '', grade.evidence),
          button('See exchange', 'text-button', () => showTurn(check.id))));
      }
      selected.append(details);
    }
    if (notes.length) {
      const details = append(el('details'), el('summary', '', 'Misconceptions · ' + notes.filter(n => !n.resolved).length + ' open'));
      for (const note of notes) details.append(el('p', '', (note.resolved ? 'Resolved · ' : 'Revisit · ') + note.text));
      selected.append(details);
    }
    if (skill.dueAt) {
      const spacing = phase === 'practice' ? ' or in ' + Math.max(1, skill.dueTurn - lesson.attempts) + ' attempts' : '';
      selected.append(el('p', 'small muted', due.includes(id) ? 'Ready for spaced review' :
        'Review by ' + new Date(skill.dueAt).toLocaleDateString() + spacing));
    }
    if (['placement', 'practice'].includes(phase) && !(pending && pending.skill === id)) {
      const choose = button(skill.level >= target ? 'Review this skill' : 'Practice this skill', 'button secondary', () => send('focus', '', id));
      choose.dataset.turn = '';
      selected.append(choose);
    }
    redraw();
  }
  select(focus);
  return panel;
}
