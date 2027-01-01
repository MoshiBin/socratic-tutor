// What the saved evidence says about a skill. The server and the browser share this file so they describe it the same way.

// A provisional reading of a skill without a confirmed level. It never counts as progress.
// Older lessons saved only the level to probe next, which came from the same answers.
export function estimatedLevel(skill) {
  return skill.level ? 0 : skill.estimate ?? skill.probeLevel ?? 0;
}

// Independent checks at the estimated level or above still needed to confirm it.
export function checksToConfirm(skill) {
  const level = estimatedLevel(skill);
  return Math.max(1, 2 - skill.credit.filter(check => (check.level ?? level) >= level).length);
}

export function mapEvidence({ skills, target }) {
  const confirmed = skills.filter(skill => skill.level).length;
  const estimated = skills.filter(estimatedLevel).length;
  const open = skills.filter(skill => !skill.level && !estimatedLevel(skill));
  const unused = open.filter(skill => skill.unused).length;
  const unclear = open.filter(skill => skill.checks && !skill.unused).length;
  const score = skills.reduce((sum, skill) => sum + Math.min(target, skill.level), 0);
  return {
    confirmed, estimated, unclear, unused, unchecked: open.length - unclear - unused,
    // Until every skill has a level, a percentage would count missing evidence as a low score.
    percent: confirmed === skills.length ? Math.round(100 * score / (skills.length * target)) : null
  };
}
