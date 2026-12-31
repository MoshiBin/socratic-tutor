export function el(tag, className = '', content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) {
    node.textContent = content;
    node.dir = 'auto';
  }
  return node;
}

export function append(node, ...children) {
  node.append(...children.filter(Boolean));
  return node;
}

export function button(label, className, handler) {
  const node = el('button', className, label);
  node.type = 'button';
  node.addEventListener('click', handler);
  return node;
}

export function link(label, href, className) {
  const node = el('a', className, label);
  node.href = href;
  return node;
}

export const providers = { codex: 'Codex', claude: 'Claude Code', demo: 'Offline demo' };
export const levels = ['Unaware', 'Heard of it', 'Can follow along', 'Can do with help', 'Independent', 'Can teach it'];
export const phases = { diagnostic: 'Diagnostic', placement: 'Choose your focus', practice: 'Practice', final: 'Final assessment', mastered: 'Mastered' };

export function progress(value, name) {
  const meter = el('progress');
  meter.max = 100;
  meter.value = value;
  meter.setAttribute('aria-label', name);
  return meter;
}

// A small, self-contained experiment gives the learner a way to try a plot before starting a course.
export function experiment(openDemo, resumed) {
  const panel = el('section', 'experiment');
  const chart = el('canvas');
  chart.width = 780;
  chart.height = 360;
  chart.setAttribute('aria-hidden', 'true');
  const input = el('input');
  input.type = 'range';
  input.min = '-2';
  input.max = '2';
  input.step = '0.25';
  input.value = '0.75';
  const output = el('output');
  const draw = () => {
    const ctx = chart.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, 390, 180);
    const slope = Number(input.value);
    function line(x, y, endX, endY, color, weight) {
      ctx.strokeStyle = color;
      ctx.lineWidth = weight;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(endX, endY);
      ctx.stroke();
    }
    for (let x = 15; x < 390; x += 20) line(x, 0, x, 180, '#cde1d7', 1);
    for (let y = 10; y < 180; y += 20) line(0, y, 390, y, '#cde1d7', 1);
    line(0, 90, 390, 90, '#729d90', 1);
    line(195, 0, 195, 180, '#729d90', 1);
    ctx.setLineDash([4, 4]);
    line(235, 90, 235, 90 - 40 * slope, '#ca6029', 2);
    ctx.setLineDash([]);
    line(0, 90 + 195 * slope, 390, 90 - 195 * slope, '#066c60', 3);
    ctx.fillStyle = '#c85829';
    ctx.beginPath();
    ctx.arc(235, 90 - 40 * slope, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '14px system-ui';
    ctx.fillStyle = '#7f361a';
    ctx.fillText('(2, ' + slope * 2 + ')', 249, Math.min(170, Math.max(16, 95 - slope * 40)));
    const term = new Map([[0, '0'], [1, 'x'], [-1, '−x']]);
    output.textContent = 'y = ' + (term.get(slope) ?? slope + 'x');
    input.setAttribute('aria-valuetext', 'Slope ' + slope + '. At x equals 2, y equals ' + slope * 2);
  };
  input.addEventListener('input', draw);
  draw();
  return append(panel, el('span', 'eyebrow', 'Try an interactive example'),
    el('h2', '', 'How does slope change a line?'), chart,
    append(el('label', 'slope'), el('span', '', 'Slope'), input, output),
    button(resumed ? 'Resume offline demo →' : 'Open offline demo', 'text-button', openDemo));
}
