import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
// @ts-ignore Node executes the TypeScript source directly.
import { GET } from '../app/api/game/events/route.ts';

test('legacy event hint is finite, constant, and database-free', async () => {
  const response = GET();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /text\/event-stream/);
  assert.equal(await response.text(), 'retry: 10000\n\nevent: ready\ndata: {"revision":0}\n\n');
  const source = await readFile(new URL('../app/api/game/events/route.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bimport\b|\bClient\b|\bLISTEN\b|setInterval|setTimeout|ReadableStream/);
});
