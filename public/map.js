import { el, append, button, levels, progress } from './workspace.js';

let observer;
export function disconnectMap() {
  observer?.disconnect();
}

function placementLabel(skill) {
  if (skill.level) return skill.level + '/5';
  if (skill.credit.length) return 'Needs confirmation';
  if (skill.probeLevel || skill.checks) return 'More evidence needed';
  return 'Unplaced';
}

function drawEdges(graph, edges, nodes) {
  const canvas = el('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  graph.prepend(canvas);
  const redraw = () => {
    const bounds = graph.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio, 2);
    canvas.width = bounds.width * ratio;
    canvas.height = bounds.height * ratio;
    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    for (const [from, to] of edges) {
      const start = nodes.get(from);
      const end = nodes.get(to);
      const active = start.ariaPressed === 'true' || end.ariaPressed === 'true';
      ctx.strokeStyle = active ? '#087367' : '#99b4ad';
      ctx.lineWidth = active ? 2 : 1.4;
      const a = start.getBoundingClientRect();
      const b = end.getBoundingClientRect();
      const x = a.left - bounds.left + a.width / 2;
      const y = a.bottom - bounds.top;
      const tx = b.left - bounds.left + b.width / 2;
      const ty = b.top - bounds.top;
      ctx.beginPath();
      ctx.moveTo(x, y);
      // Route longer connections through the outer gutter to avoid crossing cards.
      if (start.parentElement.nextElementSibling !== end.parentElement) {
        ctx.lineTo(x, y + 8);
        ctx.lineTo(4, y + 8);
        ctx.lineTo(4, ty - 10);
        ctx.lineTo(tx, ty - 10);
        ctx.lineTo(tx, ty);
      } else {
        const mid = (y + ty) / 2;
        ctx.bezierCurveTo(x, mid, tx, mid, tx, ty);
      }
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
  const panel = append(el('section', 'panel skill-panel'), el('h2', '', 'Skill map'));
  panel.id = 'skill-map';
  panel.tabIndex = -1;
  const { skills, target, phase, pending } = lesson;
  if (phase === 'diagnostic') {
    const count = skills.length >= 4 ? 5 : 4;
    return append(panel, el('p', 'muted', 'Your starting levels appear once you finish the diagnostic.'),
      progress(100 * lesson.diagnosticIndex / count, 'Diagnostic progress'),
      el('span', 'small', lesson.diagnosticIndex + ' of ' + count + ' questions answered'));
  }
  const focus = pending?.skill ?? lesson.focus;
  const score = skills.reduce((total, item) => total + Math.min(target, item.level), 0);
  const percent = Math.round(100 * score / (skills.length * target));
  append(panel, append(el('div', 'spread small'), el('span', '', 'Target · ' + levels[target] + ' ' + target + '/5'),
    el('b', '', percent + '% confirmed')), progress(percent, 'Confirmed progress toward target'));
  const graph = el('div', 'graph');
  const nodes = new Map();
  const depth = new Map();
  const edges = [];
  const rows = [];
  const selected = el('div', 'selected-skill');
  const dependencies = new Map();
  for (const skill of skills) {
    const parents = (skill.prerequisites ?? []).filter(id => nodes.has(id));
    dependencies.set(skill.id, parents);
    const rank = parents.length ? 1 + Math.max(...parents.map(id => depth.get(id))) : 0;
    depth.set(skill.id, rank);
    for (const id of parents) edges.push([id, skill.id]);
    const node = button('', 'skill-node', () => select(skill.id));
    const meta = el('span', 'node-meta');
    const label = pending?.mode !== 'review' && skill.id === focus && phase !== 'mastered' ? 'Focus' :
      due.includes(skill.id) ? 'Due' : skill.level >= target ? 'At target' : '';
    append(meta, el('span', '', placementLabel(skill)), label && el('span', '', label));
    const ticks = el('span', 'ticks');
    ticks.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 5; i++) ticks.append(el('i', i < skill.level ? 'filled' : ''));
    append(node, el('strong', '', skill.title), meta, ticks);
    nodes.set(skill.id, node);
    if (!rows[rank]) rows[rank] = el('div', 'graph-row');
    rows[rank].append(node);
  }
  graph.append(...rows);
  append(panel, el('p', 'small muted', edges.length ? 'Follow prerequisites from top to bottom. Select a skill to see the evidence.' :
    'Select a skill to see your progress and evidence.'), graph, selected);
  const redraw = drawEdges(graph, edges, nodes);
  function select(id) {
    const skill = skills.find(item => item.id === id);
    for (const [key, node] of nodes) node.ariaPressed = String(key === id);
    selected.replaceChildren();
    const branch = lesson.branches[skill.branch];
    append(selected, el('h3', 'eyebrow', branch), el('h4', '', skill.title),
      el('span', 'small', skill.level ? 'Level ' + skill.level + ' · ' + levels[skill.level] : placementLabel(skill)));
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
    if (skill.credit.length && skill.level < target) {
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
