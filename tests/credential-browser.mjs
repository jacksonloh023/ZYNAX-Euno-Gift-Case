// No production URL, store import, database credentials, or database mutations.
// Build the app in a network-denied VM, then run:
//   node tests/credential-browser.mjs
// BROWSER_TEST_TOOLS: path to Playwright module (default below).
// BROWSER_EXECUTABLE_PATH: optional installed Chromium executable.
// EXPECT_RETAINED_BASELINE=1: observe the old host-logout defect, then stop.
import {createRequire} from 'node:module';
import {startCredentialServer, safeProcessEnvironment} from './credential-browser-server.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.BROWSER_TEST_TOOLS || '/vercel/test-tools/node_modules/playwright');
const dummy = {host: 'dummy-host-browser-only', player: 'dummy-player-browser-only', viewer: 'dummy-viewer-browser-only', setup: 'dummy-setup-browser-only', generated: 'dummy-generated-browser-only'};
const roles = {
  host: {view: 'host', field: 'Host access code', submit: 'Open host desk', leave: 'Sign out of host desk', type: 'hostLogin'},
  player: {view: 'player', field: 'Private player code', submit: 'Join the case', leave: 'Leave this private screen', type: 'join'},
  viewer: {view: 'watch', field: 'Viewer access code', submit: 'Open live view', leave: 'Leave viewer screen', type: 'viewerJoin'},
};
const state = {
  id: 'dummy-browser-game', roomCode: 'dummy-room', title: 'Dummy browser fixture', revision: 1,
  phase: 'lobby', players: [
    {id: 'p1', name: 'Dummy Alpha', contributed: 1, gift: null, allocation: null, cards: [], position: 0, stealUsed: false},
    {id: 'p2', name: 'Dummy Beta', contributed: 2, gift: null, allocation: null, cards: [], position: 0, stealUsed: false},
  ], round: 0, maxRounds: 5, currentIndex: 0, heistFromRound: null, turnStatus: 'ready',
  rollEvent: null, deadline: null, challenge: null, lastRoll: null, paused: true,
  pauseRemaining: null, requests: {}, resolutions: [], log: [{at: 1, message: 'Dummy fixture ready.'}],
  settings: {turnSeconds: 18, challengeSeconds: 8, finalSeconds: 120},
  challengeBank: [{id: 'dummy-clue', prompt: 'Dummy prompt', answer: 'Dummy answer', duration: 8}],
  lastOutcome: null, lockedGifts: [],
};
const mock = {
  role: 'public', playerId: 'p1', revision: 1, eventExists: true, failLogout: false,
  unauthorized: false, holdNextRead: false, pendingRead: null, requests: 0,
  authExchanges: 0, unexpected: 0, staleReleased: 0, completedFullReads: 0, revisionGate: null,
};
const result = {status: 'running', checks: 0, requests: 0, authExchanges: 0};
let currentCheck = 'fixture-start';
let currentStage = 'start';
let scriptErrors = 0;
let firstBrowserError;
let fixture;
let browser;
let page;
let documentStart;

function assert(value, name) { if (!value) throw Error(name); }
function check(name) { currentCheck = name; currentStage = 'start'; }
function pass() { result.checks++; }
function redactedFailure(error) {
  let message = error instanceof Error ? error.message : String(error);
  for (const value of [...Object.values(dummy), 'dummy-other-player', fixture?.origin].filter(Boolean)) {
    message = message.replaceAll(value, '[redacted]');
  }
  message = message.replace(/https?:\/\/127\.0\.0\.1:\d+/g, '[fixture-origin]').replace(/\s+/g, ' ');
  return {name: String(error?.name || 'Error').slice(0, 40), message: message.slice(0, 120)};
}
function responseData() {
  const game = mock.role === 'public' ? null : structuredClone(state);
  if (game) {
    game.revision = mock.revision;
    if (mock.role !== 'host') {
      for (const player of game.players) {
        delete player.allocation;
        if (mock.role !== 'player' || player.id !== mock.playerId) {
          delete player.contributed;
          player.cardCount = player.cards.length;
          delete player.cards;
        }
      }
      game.challengeBank = game.challengeBank.map(({id, prompt, duration}) => ({id, prompt, duration}));
    }
  }
  return {
    role: mock.role, game, eventExists: mock.eventExists, revision: mock.revision, serverNow: Date.now(),
    ...(mock.role === 'player' ? {playerId: mock.playerId} : {}),
    ...(mock.role === 'viewer' ? {viewerId: 'dummy-viewer', viewerName: 'Dummy viewer'} : {}),
    ...(mock.role === 'host' ? {canUndo: false, viewers: [], playerCodes: [{id: 'p1', name: 'Dummy Alpha', code: dummy.player}, {id: 'p2', name: 'Dummy Beta', code: 'dummy-other-player'}]} : {}),
  };
}
function switchRole(role, revision = mock.revision + 1) { mock.role = role; mock.revision = revision; }
async function frames() {
  await page.evaluate(() => new Promise(accept => requestAnimationFrame(() => requestAnimationFrame(accept))));
}
async function navigate(view) {
  await page.getByRole('link', {name: 'ZYNAX case briefing', exact: true}).click();
  if (view !== 'home') await page.getByRole('button', {name: {host: 'Open host control', player: 'Join as player', watch: 'Watch the game'}[view], exact: true}).click();
  await page.locator(`.app-shell.view-${view}`).waitFor();
  assert(await page.evaluate(() => performance.timeOrigin) === documentStart, 'Navigation replaced the document.');
}
async function field(name) {
  // A wrapped label's accessible name can include its explanatory <small>.
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const locator = page.getByLabel(new RegExp(`^${escaped}`));
  await locator.waitFor(); return locator;
}
async function blank(name) {
  const locator = await field(name);
  await until(async () => await locator.inputValue() === '', 'A credential or draft was retained.');
}
async function showRole(role) {
  if (role === 'host') await page.getByRole('heading', {name: 'Run the investigation.', exact: true}).waitFor();
  else if (role === 'player') await page.locator('.private-identity').waitFor();
  else await page.getByRole('button', {name: roles.viewer.leave, exact: true}).waitFor();
}
async function login(role) {
  currentStage = `${role}-login-navigate`;
  await navigate(roles[role].view);
  currentStage = `${role}-login-fill`;
  await (await field(roles[role].field)).fill(dummy[role]);
  currentStage = `${role}-login-submit`;
  await page.getByRole('button', {name: roles[role].submit, exact: true}).click();
  currentStage = `${role}-login-render`;
  await showRole(role);
  await frames();
  currentStage = 'after-login';
}
async function logout(role) {
  currentStage = `${role}-logout-submit`;
  await page.getByRole('button', {name: roles[role].leave, exact: true}).click();
  currentStage = `${role}-logout-home`;
  await page.locator('.app-shell.view-home').waitFor();
  await frames();
  currentStage = 'after-logout';
}
async function refreshAs(role, eventExists = true, revision = mock.revision + 1) {
  // Revision checks resume only after this forced full read has rendered, so
  // polling cannot substitute an incidental request for the intended transition.
  let release;
  mock.revisionGate = new Promise(accept => { release = accept; });
  try {
    switchRole(role, revision); mock.eventExists = eventExists;
    const before = mock.completedFullReads;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await until(() => mock.completedFullReads > before, 'The fixture full read did not finish.');
    await frames();
  } finally {
    mock.revisionGate = null; release();
  }
}
async function until(predicate, message) {
  const deadline = Date.now() + 4_000;
  while (!await predicate()) {
    if (Date.now() > deadline) throw Error(message);
    await new Promise(accept => setTimeout(accept, 15));
  }
}
async function seedPublicCredentials() {
  for (const role of ['host', 'player', 'viewer']) {
    await navigate(roles[role].view);
    await (await field(roles[role].field)).fill(dummy[role]);
  }
}
async function assertAllCredentialsBlank() {
  for (const role of ['host', 'player', 'viewer']) {
    await navigate(roles[role].view);
    await blank(roles[role].field);
  }
}
async function intercept(route) {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin !== fixture.origin) { mock.unexpected++; await route.abort(); return; }
  if (!url.pathname.startsWith('/api/')) { await route.continue(); return; }
  mock.requests++;
  if (mock.requests > 500) { mock.unexpected++; await route.abort(); return; }
  const send = async (status, value) => {
    try { await route.fulfill({status, contentType: 'application/json', body: JSON.stringify(value)}); return true; }
    catch { return false; /* A deliberately stale, aborted read may no longer be fulfillable. */ }
  };
  if (url.pathname === '/api/game/revision' && request.method() === 'GET') {
    if (mock.revisionGate) await mock.revisionGate;
    if (mock.unauthorized) {
      mock.unauthorized = false; switchRole('public');
      await send(401, {error: 'Dummy session expired.'});
    } else await send(200, {revision: mock.revision});
    return;
  }
  if (url.pathname === '/api/game' && request.method() === 'GET') {
    const snapshot = responseData();
    if (mock.holdNextRead) {
      mock.holdNextRead = false;
      // A high stale revision must not bypass the authentication epoch fence.
      snapshot.revision += 100;
      if (snapshot.game) snapshot.game.revision = snapshot.revision;
      await new Promise(accept => { mock.pendingRead = accept; });
      mock.pendingRead = null; mock.staleReleased++;
    }
    if (await send(200, snapshot)) mock.completedFullReads++;
    return;
  }
  if (url.pathname === '/api/game' && request.method() === 'POST') {
    let body;
    try { body = request.postDataJSON(); } catch {}
    const role = {hostLogin: 'host', join: 'player', viewerJoin: 'viewer'}[body?.type];
    if (role) {
      mock.authExchanges++;
      if (body.code !== dummy[role]) { await send(403, {error: 'Dummy credential rejected.'}); return; }
      switchRole(role); await send(200, responseData()); return;
    }
    if (body?.type === 'logout') {
      if (mock.failLogout) { await send(503, {error: 'Dummy logout failed.'}); return; }
      switchRole('public'); await send(200, responseData()); return;
    }
    if (body?.type === 'setup' && !mock.eventExists && body.setupCode === dummy.setup) {
      mock.eventExists = true; switchRole('host');
      await send(200, {...responseData(), hostAccessCode: dummy.generated}); return;
    }
  }
  mock.unexpected++;
  await send(400, {error: 'Only dummy authentication operations are allowed.'});
}

async function run() {
  fixture = await startCredentialServer();
  browser = await chromium.launch({headless: true, executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined, env: safeProcessEnvironment(), args: ['--no-sandbox', '--disable-dev-shm-usage']});
  const context = await browser.newContext({serviceWorkers: 'block'});
  // The OS permits only loopback; model an online UI while every API is mocked.
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', {get: () => true}));
  await context.route('**/*', intercept);
  page = await context.newPage();
  page.setDefaultTimeout(4_000);
  page.on('pageerror', error => { scriptErrors++; firstBrowserError ??= redactedFailure(error); });
  await page.goto(fixture.origin, {waitUntil: 'networkidle', timeout: 15_000});
  documentStart = await page.evaluate(() => performance.timeOrigin);

  // Keep the original, focused reproduction first, even as coverage grows.
  check('host-logout-same-document');
  await login('host');
  await logout('host');
  await navigate('host');
  const retained = await (await field(roles.host.field)).inputValue() !== '';
  if (process.env.EXPECT_RETAINED_BASELINE === '1') {
    assert(retained, 'The expected old credential retention was not observed.');
    pass(); result.status = 'baseline-retention-observed'; return;
  }
  assert(!retained, 'The host credential was retained after logout.'); pass();

  for (const role of ['host', 'player', 'viewer']) {
    check(`${role}-successful-auth-clears-other-drafts`);
    await seedPublicCredentials();
    await login(role);
    for (const other of (role === 'host' ? ['player'] : role === 'player' ? ['host'] : ['host', 'player'])) {
      await navigate(roles[other].view); await blank(roles[other].field);
    }
    pass();
    check(`${role}-failed-then-successful-logout`);
    await navigate(roles[role].view); await showRole(role);
    mock.failLogout = true;
    await page.getByRole('button', {name: roles[role].leave, exact: true}).click();
    await page.getByRole('alert').filter({hasText: 'Dummy logout failed.'}).waitFor();
    assert(await page.locator(`.app-shell.view-${roles[role].view}`).count() === 1, 'Failed logout changed the current screen.');
    await showRole(role);
    mock.failLogout = false;
    await logout(role); pass();
    check(`${role}-blank-form-cannot-reuse-auth`);
    await navigate(roles[role].view); await blank(roles[role].field);
    const authBefore = mock.authExchanges;
    await page.getByRole('button', {name: roles[role].submit, exact: true}).click();
    await frames();
    assert(mock.authExchanges === authBefore, 'An unchanged form performed another authentication exchange.');
    await assertAllCredentialsBlank(); pass();
  }

  check('direct-principal-switch-and-public-get-downgrade');
  await login('host');
  const highRevision = mock.revision + 100;
  await refreshAs('host', true, highRevision);
  await page.getByRole('button', {name: 'Challenge bank', exact: true}).click();
  await (await field('Challenge prompt')).fill('Dummy unsaved prompt');
  await (await field('Host-only reference answer')).fill('Dummy unsaved answer');
  await navigate('player');
  await (await field(roles.player.field)).fill(dummy.player);
  mock.playerId = 'p2';
  await refreshAs('player', true, highRevision - 10);
  await page.locator('.private-identity').filter({hasText: 'Dummy Beta'}).waitFor();
  await navigate('host'); await blank(roles.host.field);
  await (await field(roles.host.field)).fill(dummy.host);
  await refreshAs('viewer', true, highRevision - 20); await blank(roles.host.field);
  await navigate('player'); await blank(roles.player.field);
  await (await field(roles.player.field)).fill(dummy.player);
  await refreshAs('public', true, highRevision - 30); await blank(roles.player.field);
  await refreshAs('host'); await navigate('host'); await showRole('host');
  await page.getByRole('button', {name: 'Challenge bank', exact: true}).click();
  await blank('Challenge prompt'); await blank('Host-only reference answer'); pass();

  check('revision-unauthorized-clears-drafts');
  await (await field('Challenge prompt')).fill('Dummy expired prompt');
  await navigate('player'); await (await field(roles.player.field)).fill(dummy.player);
  mock.unauthorized = true;
  await page.getByRole('status').filter({hasText: 'Sign in for live updates'}).waitFor();
  await blank(roles.player.field);
  await refreshAs('host'); await navigate('host'); await showRole('host');
  await page.getByRole('button', {name: 'Challenge bank', exact: true}).click();
  await blank('Challenge prompt'); pass();

  check('stale-full-read-after-logout');
  mock.holdNextRead = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await until(() => mock.pendingRead !== null, 'The stale fixture read did not begin.');
  await logout('host');
  mock.pendingRead();
  await until(() => mock.staleReleased === 1, 'The stale fixture read did not finish.');
  await frames(); await navigate('host'); await blank(roles.host.field);
  assert(await page.locator('.host-content').count() === 0, 'The stale read restored a signed-out host.'); pass();

  check('setup-generated-code-lifetime');
  await refreshAs('public', false); await navigate('host');
  await (await field('Private setup code')).fill(dummy.setup);
  await (await field('Committee members')).fill('Dummy Alpha\nDummy Beta');
  await page.getByRole('button', {name: 'Create event', exact: true}).click();
  await showRole('host');
  assert(await page.locator('.host-key code').textContent() === dummy.generated, 'Setup did not show its generated dummy host code.');
  await navigate('host');
  assert(await page.locator('.host-key code').textContent() === dummy.generated, 'Navigation cleared the generated host code too early.');
  await refreshAs('host');
  assert(await page.locator('.host-key code').textContent() === dummy.generated, 'A same-host refresh cleared the generated host code too early.');
  await logout('host'); await login('host');
  assert(await page.locator('.host-key').count() === 0, 'The previous generated host code was retained into another host session.');
  await logout('host'); await refreshAs('public', false); await navigate('host');
  await blank('Private setup code'); pass();

  check('fixture-boundaries');
  assert(mock.unexpected === 0 && fixture.rejectedApiRequests() === 0 && scriptErrors === 0, 'A fixture boundary or browser script failed.');
  pass(); result.status = 'passed';
}

const watchdog = setTimeout(() => {
  // Bounded, redacted diagnostics only: never emit codes, cookies, or state.
  console.log(JSON.stringify({status: 'failed', check: currentCheck, stage: currentStage, reason: 'global-timeout', browserError: firstBrowserError, checks: result.checks, requests: mock.requests, authExchanges: mock.authExchanges}));
  void browser?.close(); void fixture?.stop();
  setTimeout(() => process.exit(1), 1_000);
}, 90_000);
try {
  await run();
} catch (error) {
  result.status = 'failed'; result.check = currentCheck; result.stage = currentStage;
  result.error = redactedFailure(error); result.browserError = firstBrowserError; process.exitCode = 1;
} finally {
  mock.pendingRead?.();
  await Promise.allSettled([browser?.close(), fixture?.stop()]);
  clearTimeout(watchdog);
  result.requests = mock.requests; result.authExchanges = mock.authExchanges;
  console.log(JSON.stringify(result));
}
