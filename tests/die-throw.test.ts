import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Node loads the TypeScript source directly.
import {makeLiveThrow} from '../lib/die-throw.ts';

test('a live throw has one physical pose per roll, across reconnects and pause/resume', () => {
  const first = makeLiveThrow(4, '2-p19-64-1739900000000', 3200);
  assert.deepEqual(makeLiveThrow(4, '2-p19-64-1739900000000', 3200), first);
  assert.notDeepEqual(makeLiveThrow(4, '3-p20-68-1739900010000', 3200), first);
  assert.equal(makeLiveThrow(null, '', 0), null);
});

test('each confirmed result maps to its physical face, including older rolls without events', () => {
  const expectedAxes = [[0,0], [0,-90], [-90,0], [90,0], [0,90], [0,180]];
  expectedAxes.forEach(([x,y], i) => {
    for (const id of ['', 'shared-roll']) {
      const result = i + 1;
      const plan = makeLiveThrow(result, id, 3200)!;
      assert.equal(plan.result, result);
      assert.ok(plan.rest.endsWith(`rotateX(${x}deg) rotateY(${y}deg)`));
    }
  });
});
