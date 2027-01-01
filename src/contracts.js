import Ajv from 'ajv';

const object = props => ({
  type: 'object', properties: props, required: Object.keys(props), additionalProperties: false
});
const text = (max, min = 1) => ({ type: 'string', minLength: min, maxLength: max });
const integer = (min, max) => ({ type: 'integer', minimum: min, maximum: max });
const list = (items, min, max) => ({ type: 'array', items, minItems: min, maxItems: max });
const choice = (...values) => ({ type: 'string', enum: values });
const optional = value => ({ anyOf: [value, { type: 'null' }] });
const coordinate = { type: 'number', minimum: -10000, maximum: 10000 };

export const curriculumSchema = object({
  branches: list(object({
    title: text(70), skills: list(object({
      title: text(80), goal: text(200), prerequisites: list(integer(1, 9), 0, 3)
    }), 1, 10)
  }), 1, 4)
});

export const evaluationSchema = object({
  verdict: choice('correct', 'partial', 'incorrect', 'clarification'),
  evidence: text(240),
  independent: { type: 'boolean' },
  edgeCase: { type: 'boolean' },
  teachBack: { type: 'boolean' },
  misconception: optional(text(180)),
  resolved: list(integer(1, 100000), 0, 8),
  suggestion: optional(object({
    title: text(80), relation: choice('Prerequisite', 'Adjacent'), reason: text(220)
  }))
});

// These ratings describe evidence in a response. Only the learning engine awards levels.
export const placementEvaluationSchema = object({
  ...evaluationSchema.properties,
  demonstratedLevel: integer(0, 4),
  relatedEvidence: list(object({
    skill: integer(1, 10), evidence: text(240), demonstratedLevel: integer(1, 4)
  }), 0, 2)
});

export const questionSchema = object({
  lead: text(550, 0),
  question: text(650),
  visual: optional(object({
    title: text(80), description: text(240),
    plot: optional(object({
      xLabel: text(24), yLabel: text(24),
      points: list(object({ x: coordinate, y: coordinate }), 2, 32)
    })),
    steps: optional(list(text(65), 2, 6))
  }))
});

export const profileSchema = object({
  readings: list(object({ answer: integer(1, 100), confidence: choice('plain', 'hedged', 'unsure') }), 0, 40),
  insights: list(object({
    kind: choice('strength', 'weakness', 'preference'), title: text(80), detail: text(320), adapt: text(240),
    answers: list(integer(1, 100), 2, 4)
  }), 0, 6)
});

export const providerNames = ['codex', 'claude', 'demo'];
const id = { type: 'string', pattern: '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' };
// Passed to a CLI as an argument, so it cannot start with a dash. Null or absent means the CLI's default.
export const modelSchema = { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._:/\\[\\]-]{0,79}$' };
const withModel = schema => ({ ...schema, properties: { ...schema.properties, model: optional(modelSchema) } });
export const startSchema = withModel(object({
  id, title: text(100), target: integer(4, 5), provider: choice(...providerNames)
}));
export const turnSchema = withModel(object({
  revision: integer(1, 1000000), id, provider: choice(...providerNames),
  action: choice('answer', 'skip', 'hint', 'tell', 'continue', 'focus', 'easier', 'harder'),
  text: text(6000, 0), skill: optional(integer(1, 10))
}));

export const profileRequestSchema = {
  anyOf: [
    withModel(object({ action: choice('update'), provider: choice('codex', 'claude') })),
    object({ action: choice('note'), text: text(500, 0) }),
    object({ action: choice('dismiss', 'restore'), insight: id })
  ]
};

const ajv = new Ajv();
const validators = new Map();
export function conforms(schema, value) {
  if (!validators.has(schema)) validators.set(schema, ajv.compile(schema));
  return validators.get(schema)(value);
}
