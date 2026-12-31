import assert from 'node:assert/strict';
import test from 'node:test';
import { skillLayout } from '../public/map.js';

test('map omits redundant paths but retains each prerequisite for the skill details', () => {
  const { depth, edges, dependencies } = skillLayout([
    { id: 1 }, { id: 2, prerequisites: [1] }, { id: 3, prerequisites: [1, 2] },
    { id: 4, prerequisites: [1, 2] }, { id: 5, prerequisites: [1, 3, 4] }
  ]);
  assert.deepEqual([...depth.values()], [0, 1, 2, 2, 3]);
  assert.deepEqual(edges, [[1, 2], [2, 3], [2, 4], [3, 5], [4, 5]]);
  assert.deepEqual(dependencies.get(5), [1, 3, 4]);
});

test('map keeps a path from a separate branch even when it skips a row', () => {
  const { edges } = skillLayout([
    { id: 1 }, { id: 2 }, { id: 3, prerequisites: [1] }, { id: 4, prerequisites: [2, 3] }
  ]);
  assert.deepEqual(edges, [[1, 3], [2, 4], [3, 4]]);
});
