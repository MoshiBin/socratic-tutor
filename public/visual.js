function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function svg(tag, attributes, value) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, attribute] of Object.entries(attributes)) node.setAttribute(key, attribute);
  if (value !== undefined) node.textContent = value;
  return node;
}

// Suggested ticks use round values. Keep data positions exact even on a narrow axis.
function axis(values, start, end) {
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const span = max - min;
  const position = value => start + ((value - min) / span) * (end - start);
  const unit = 10 ** Math.floor(Math.log10(span / 4));
  const step = [1, 2, 2.5, 5, 10].map(n => n * unit).find(n => n >= span / 6);
  const ticks = [];
  // Cap the loop even for subnormal numbers or near-identical coordinates.
  if (step > 0) {
    const first = Math.ceil(min / step);
    for (let offset = 0; offset < 7; offset++) {
      const value = Number(((first + offset) * step).toPrecision(12));
      if (value >= min && value <= max) ticks.push(value);
    }
  }
  const labels = ticks.map(value => String(value).length <= 7 ? String(value) : value.toExponential(1));
  const distinct = new Set(labels).size === labels.length;
  return { position, ticks: distinct ? ticks : [], labels };
}

function drawPlot(figure, { xLabel, yLabel, points }, description) {
  const left = 62;
  const right = 390;
  const top = 15;
  const bottom = 183;
  const x = axis(points.map(point => point.x), left, right);
  const y = axis(points.map(point => point.y), bottom, top);
  const chart = svg('svg', {
    viewBox: '0 0 420 210', role: 'img', 'aria-label': description,
    class: 'tutor-chart'
  });
  const grid = svg('g', { class: 'chart-grid' });
  const line = (x1, y1, x2, y2, value) =>
    svg('line', { x1, y1, x2, y2, class: value === 0 ? 'chart-zero' : 'chart-rule' });
  x.ticks.forEach((value, index) => {
    const px = x.position(value);
    grid.append(line(px, top, px, bottom, value),
      svg('text', { x: px, y: bottom + 19, 'text-anchor': 'middle' }, x.labels[index]));
  });
  y.ticks.forEach((value, index) => {
    const py = y.position(value);
    grid.append(line(left, py, right, py, value),
      svg('text', { x: left - 10, y: py + 4, 'text-anchor': 'end' }, y.labels[index]));
  });
  const positions = points.map(point => ({ x: x.position(point.x), y: y.position(point.y) }));
  const guide = svg('polyline', { class: 'chart-guide' });
  const series = svg('polyline', {
    class: 'chart-series', points: positions.map(point => point.x + ',' + point.y).join(' ')
  });
  chart.append(grid, guide, series);
  for (const point of positions) {
    chart.append(svg('circle', { cx: point.x, cy: point.y, r: 4, class: 'chart-marker' }));
  }
  const active = svg('g', { class: 'chart-selection' });
  active.append(svg('circle', { r: 13 }), svg('circle', { r: 7 }));
  chart.append(active);

  const controls = element('div', 'plot-control');
  const slider = element('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = String(points.length - 1);
  slider.setAttribute('aria-label', 'Inspect plotted point');
  const readout = element('output', 'coordinates');
  const rows = points.map(point => {
    const row = element('tr');
    row.append(element('td', '', point.x), element('td', '', point.y));
    return row;
  });

  function select(index) {
    const point = points[index];
    const pixel = positions[index];
    active.setAttribute('transform', 'translate(' + pixel.x + ' ' + pixel.y + ')');
    guide.setAttribute('points', left + ',' + pixel.y + ' ' + pixel.x + ',' + pixel.y + ' ' + pixel.x + ',' + bottom);
    slider.value = String(index);
    slider.setAttribute('aria-valuetext', xLabel + ' ' + point.x + ', ' + yLabel + ' ' + point.y);
    readout.textContent = '(' + point.x + ', ' + point.y + ')';
    rows.forEach((row, i) => row.classList.toggle('current-point', i === index));
  }

  function inspect(event) {
    const transform = chart.getScreenCTM();
    if (!transform) return;
    const cursor = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse());
    let nearest = 0;
    let distance = Infinity;
    positions.forEach((point, index) => {
      const d = Math.hypot(point.x - cursor.x, point.y - cursor.y);
      if (d < distance) {
        distance = d;
        nearest = index;
      }
    });
    select(nearest);
  }

  chart.addEventListener('pointerdown', inspect);
  chart.addEventListener('pointermove', event => {
    if (event.buttons === 1) inspect(event);
  });
  slider.addEventListener('input', () => select(Number(slider.value)));
  select(Math.floor((points.length - 1) / 2));
  controls.append(element('span', '', 'Inspect point'), slider, readout);

  const values = element('details', 'plot-values');
  const table = element('table');
  const header = table.createTHead().insertRow();
  for (const label of [xLabel, yLabel]) {
    const cell = element('th', '', label);
    cell.scope = 'col';
    header.append(cell);
  }
  table.createTBody().append(...rows);
  values.append(element('summary', '', 'Plot data'), table);
  figure.append(element('div', 'chart-label', yLabel), chart, element('div', 'chart-label chart-x', xLabel), controls, values);
}

function drawSteps(figure, steps) {
  const list = element('ol', steps.length > 4 ? 'step-diagram stacked' : 'step-diagram');
  for (const text of steps) {
    const item = element('li');
    item.append(element('span', '', text));
    list.append(item);
  }
  figure.append(list);
}

export function renderVisual(visual) {
  const figure = element('figure', 'visual');
  const title = element('figcaption', '', visual.title);
  title.dir = 'auto';
  figure.append(title);
  if (visual.plot) drawPlot(figure, visual.plot, visual.description);
  if (visual.steps) drawSteps(figure, visual.steps);
  const description = element('p', 'visual-description', visual.description);
  description.dir = 'auto';
  figure.append(description);
  return figure;
}
