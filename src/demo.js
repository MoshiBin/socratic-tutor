export const demoTitle = 'Linear functions';

const skills = [
  { title: 'Read coordinates', goal: 'Use the horizontal and vertical axes to locate a point on a line.', prerequisites: [] },
  { title: 'Find slope', goal: 'Compare vertical change to horizontal change.', prerequisites: [1] },
  { title: 'Interpret intercepts', goal: 'Recover the initial value when the observations start later.', prerequisites: [1] },
  { title: 'Build a linear model', goal: 'Use a rate and initial value to make a prediction.', prerequisites: [2, 3] }
];

const hints = [
  'Look at the marked points on either side of the missing input. Track which axis each number came from.',
  'Pick two points. Compare how far you travel vertically with how far you travel horizontally.',
  'Work backward from the first reading to time zero, one equal interval at a time.',
  'Separate the one-time fee from the amount that depends on the number of hours.'
];

function chart(title, description, xLabel, yLabel, inputs, slope, intercept) {
  const points = inputs.map(x => ({ x, y: slope * x + intercept }));
  return { title, description, plot: { xLabel, yLabel, points }, steps: null };
}

function exercise(plan, n, difficulty) {
  const simple = plan.assisted || difficulty < 0;
  const advanced = !simple && (difficulty > 0 || plan.level >= 3);
  const rate = 2 + n % 4;
  const initial = 3 + n % 7;
  const hours = 5 + n % 5;
  if (plan.integrative) {
    return {
      question: `A workshop charges a setup fee and a constant hourly rate. Using these receipts, what would ${hours} hours cost in dollars?`,
      visual: chart('Workshop receipts', 'Each point records the total paid for one booking.', 'Hours', 'Total ($)', [1, 2, 4], rate, initial)
    };
  }
  if (plan.skill === 1) {
    const input = 2 + n % 3;
    const start = advanced ? -2 : 0;
    const slope = advanced ? -2 : 1;
    const intercept = advanced ? 1 + n % 5 : 1 + n % 4;
    const inputs = [start, input - 1, input + 1, input + 2];
    return {
      question: `The line has no marker at x = ${input}. What ordered pair (x, y) belongs there?`,
      visual: chart('A missing point', 'The markers are observations on a straight line. Select a marker or use the slider to inspect it.', 'Input x', 'Output y', inputs, slope, intercept)
    };
  }
  if (plan.skill === 2) {
    const inputs = simple ? [0, 1, 2] : [1, 3, 5];
    return {
      question: `Starting at a height of ${initial} meters, a lift moves at a steady speed. What is its signed slope in meters per second?`,
      visual: chart('Lift position', 'Each marker records a height relative to street level.', 'Time (s)', 'Height (m)', inputs, advanced ? -rate : rate, initial)
    };
  }
  if (plan.skill === 3) {
    const inputs = simple ? [1, 2, 3] : [2, 4, 6];
    const intercept = advanced ? initial + 30 : initial;
    return {
      question: `The first reading was ${intercept + inputs[0] * (advanced ? -rate : rate)} liters at minute ${inputs[0]}. What was the volume in liters at minute zero?`,
      visual: chart('Tank readings', 'The same pump ran at a constant rate from the start. Recording began later.', 'Time (min)', 'Volume (L)', inputs, advanced ? -rate : rate, intercept)
    };
  }
  return {
    question: `How many dollars would you pay for a ${hours}-hour bicycle rental?`,
    visual: {
      title: 'Bicycle rental pricing', description: 'The rental shop charges one unlock fee per ride and bills by the hour.',
      steps: [`Unlock for $${initial}`, `Ride for $${rate} per hour`, 'Pay the total'], plot: null
    }
  };
}

// Grade from the saved stimulus, so a reload or a replacement prompt never changes the key.
function answerKey(task) {
  const points = task.visual?.plot?.points;
  const input = Number(task.question.match(/x = (\d+)/)?.[1]);
  if (task.integrative && !points) return 11; // Original taxi example.
  if (points) {
    const [first, second] = points;
    const rate = (second.y - first.y) / (second.x - first.x);
    const initial = first.y - rate * first.x;
    if (task.integrative) return rate * Number(task.question.match(/(\d+) hours/)[1]) + initial;
    if (task.skill === 1) return [input, rate * input + initial];
    return task.skill === 2 ? rate : initial;
  }
  const [fee, rate] = task.visual?.steps ?? [];
  if (fee?.startsWith('Unlock')) {
    const hours = Number(task.question.match(/(\d+)-hour/)?.[1]);
    return Number(fee.match(/\d+/)[0]) + Number(rate.match(/\d+/)[0]) * hours;
  }
  // Existing sessions may still have a prompt from the original scripted lesson.
  if (task.skill === 2) return 2;
  if (task.skill === 3) return 3;
  return 2 * input + 3;
}

function score(lesson, answer) {
  const task = lesson.pending;
  const key = answerKey(task);
  const pair = Array.isArray(key);
  const normalized = answer.trim().replaceAll('−', '-').replace(/[.!]$/, '').replace(/^\((.*)\)$/, '$1').trim();
  const match = normalized.match(/^([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)$/);
  const single = normalized.match(/^(?:(?:the answer is|[my]\s*=)\s*)?\$?([+-]?\d+(?:\.\d+)?)\s*(?:m\/s|liters?|l|dollars?)?[.!]?$/i);
  const correct = pair ? Boolean(match) && Number(match[1]) === key[0] && Number(match[2]) === key[1]
    : Boolean(single) && Number(single[1]) === key;
  const reversed = pair && ((match && Number(match[1]) === key[1] && Number(match[2]) === key[0]) ||
    /y[- ]?axis (?:always )?comes first/i.test(answer));
  const skill = task.integrative ? 4 : task.skill;
  const successes = [
    'Located the unmarked point and wrote both coordinates in order.',
    'Found the signed rate of change from the height readings.',
    'Recovered the initial volume from the later readings.',
    'Predicted a total from the starting fee and hourly rate.'
  ];
  const evidence = correct ? successes[skill - 1] : reversed ? 'Used the vertical coordinate first.'
    : pair ? 'The response did not identify the requested ordered pair.' : 'The response did not give the expected numeric result.';
  let suggestion = null;
  if (reversed) {
    suggestion = { title: 'The coordinate plane', relation: 'Prerequisite', reason: 'Practice matching horizontal and vertical positions to the two entries in a coordinate pair.' };
  } else if (correct && lesson.phase !== 'diagnostic') {
    suggestion = {
      title: 'Systems of linear equations', relation: 'Adjacent',
      reason: 'You can ' + ['locate points on a line', 'compare rates of change', 'recover starting values', 'predict a total'][skill - 1] + '. Next, find where two lines meet.'
    };
  }
  return {
    verdict: correct ? 'correct' : 'incorrect', independent: correct, edgeCase: false, teachBack: false,
    ...(task.mode === 'diagnostic' || lesson.skills[skill - 1].probeLevel ?
      { demonstratedLevel: correct ? 4 : 0, relatedEvidence: [] } : {}),
    evidence, misconception: reversed ? 'Reversed the horizontal and vertical coordinates.' : null,
    resolved: correct ? lesson.misconceptions.filter(note => note.skill === task.skill && !note.resolved).map(note => note.id).slice(0, 8) : [],
    suggestion
  };
}

export function demoAgent(stage, { lesson, plan, request, evaluation } = {}) {
  if (stage === 'curriculum') return { branches: [{ title: 'Linear foundations', skills }] };
  if (stage === 'evaluate') return score(lesson, request.text);

  const previous = lesson.pending;
  const previousPractice = previous?.mode === 'practice';
  let lead = '';
  if (request.action === 'tell' || (previousPractice && evaluation?.verdict === 'incorrect' && lesson.failures === 0)) {
    const key = answerKey(previous);
    const result = Array.isArray(key) ? '(' + key.join(', ') + ')' : key;
    const reasoning = [
      'For this straight line, the missing height is halfway between the two neighboring heights. Write the input first.',
      'Divide the change in height by the elapsed time, keeping the sign of the change.',
      'Subtract the rate times the elapsed minutes from the first recorded volume.',
      'Multiply the hourly rate by the hours, then add the one-time fee.'
    ];
    lead = `The previous answer was ${result}. ${reasoning[previous.skill - 1]}`;
  } else if (request.action === 'hint' || (plan.assisted && (evaluation?.verdict === 'incorrect' || lesson.skills[plan.skill - 1].unused))) {
    lead = hints[plan.skill - 1];
  } else if (previousPractice && evaluation?.verdict === 'correct' && plan.mode === 'practice') {
    lead = evaluation.evidence;
  }

  const n = lesson.attempts;
  let next = exercise(plan, n, lesson.difficulty);
  // Hints, focus changes and difficulty controls do not increment the attempt counter.
  for (let offset = 1; offset <= 2 && next.question === previous?.question; offset++) {
    next = exercise(plan, n + offset, lesson.difficulty);
  }
  return { lead, ...next };
}
