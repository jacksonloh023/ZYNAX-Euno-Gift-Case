// Run only in an isolated, network-denied test VM after `next build`.
// This proxy never forwards API requests to Next, so a missed browser mock
// cannot import the application's database/store route.
import {createServer, request} from 'node:http';
import {createServer as createTcpServer} from 'node:net';
import {spawn} from 'node:child_process';
import {readdir, access} from 'node:fs/promises';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

export function safeProcessEnvironment() {
  const env = {NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1'};
  for (const name of ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return env;
}

async function unusedPort() {
  const server = createTcpServer();
  await new Promise((accept, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', accept);
  });
  const port = server.address().port;
  await new Promise(accept => server.close(accept));
  return port;
}

export async function startCredentialServer() {
  const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  if ((await readdir(appRoot)).some(name => /^\.env(?:\.|$)/.test(name))) {
    throw Error('The browser fixture requires an app directory without .env files.');
  }
  await access(resolve(appRoot, '.next', 'BUILD_ID'));
  const port = await unusedPort();
  const child = spawn(process.execPath, [resolve(appRoot, 'node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: appRoot, env: safeProcessEnvironment(), stdio: 'ignore', windowsHide: true,
  });
  let childFailed = false;
  child.once('error', () => { childFailed = true; });
  child.once('exit', () => { childFailed = true; });
  const killChild = () => child.kill('SIGKILL');
  process.once('exit', killChild);
  let proxy;
  const stop = async () => {
    proxy?.closeAllConnections();
    if (proxy?.listening) await new Promise(accept => proxy.close(accept));
    killChild();
    process.removeListener('exit', killChild);
  };
  try {
    const readyDeadline = Date.now() + 15_000;
    for (;;) {
      if (childFailed || Date.now() > readyDeadline) throw Error('The compiled fixture app did not start.');
      try {
        const response = await fetch(`http://127.0.0.1:${port}/`, {signal: AbortSignal.timeout(500)});
        await response.body?.cancel();
        if (response.ok) break;
      } catch {}
      await new Promise(accept => setTimeout(accept, 100));
    }
    let rejectedApiRequests = 0;
    proxy = createServer((incoming, outgoing) => {
      const url = new URL(incoming.url, 'http://127.0.0.1');
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        rejectedApiRequests++;
        outgoing.writeHead(503, {'content-type': 'application/json'});
        outgoing.end('{"error":"Browser fixture API requests must be intercepted."}');
        return;
      }
      const upstream = request({hostname: '127.0.0.1', port, path: incoming.url, method: incoming.method, headers: {...incoming.headers, host: `127.0.0.1:${port}`}}, response => {
        outgoing.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(outgoing);
      });
      upstream.on('error', () => { outgoing.writeHead(502); outgoing.end(); });
      incoming.pipe(upstream);
    });
    await new Promise((accept, reject) => {
      proxy.once('error', reject);
      proxy.listen(0, '127.0.0.1', accept);
    });
    return {origin: `http://127.0.0.1:${proxy.address().port}`, stop, rejectedApiRequests: () => rejectedApiRequests};
  } catch (error) {
    await stop();
    throw error;
  }
}
