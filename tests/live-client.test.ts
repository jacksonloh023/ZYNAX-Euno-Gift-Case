import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Node strip-types resolves the authored source directly.
import { startLiveSync } from '../lib/live-client.ts';

class Source extends EventTarget {
  onerror: (() => void) | null = null;
  closed = false;
  close() { this.closed = true; }
  emit(type: string) { this.dispatchEvent(new Event(type)); }
}
const turn = () => new Promise(resolve => setTimeout(resolve, 0));

test('live signals coalesce while a fetch is running and resync after ready', async () => {
  const source = new Source();
  const statuses: string[] = [];
  let calls = 0;
  let release: (() => void) | undefined;
  const sync = startLiveSync({
    connect: () => source as unknown as EventSource,
    status: value => statuses.push(value),
    refresh: async () => { calls++; if(calls === 1) await new Promise<void>(resolve => {release = resolve;}); },
  });
  source.emit('ready');
  for(let i=0;i<53;i++)source.emit('revision');
  assert.equal(calls,1);
  release!();
  await turn();
  assert.equal(calls,2);
  assert.deepEqual(statuses,['connecting','live']);
  sync.stop();
  assert.equal(source.closed,true);
  source.emit('revision');
  await turn();
  assert.equal(calls,2);
});

test('a failed state fetch does not produce an unhandled rejection', async () => {
  const source=new Source();const statuses:string[]=[];
  const sync=startLiveSync({connect:()=>source as unknown as EventSource,status:s=>statuses.push(s),refresh:async()=>{throw Error('offline');}});
  await turn();
  assert.equal(statuses.at(-1),'reconnecting');
  sync.stop();
});
