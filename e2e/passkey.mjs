// Kompletter Ablauf in echtem Chrome mit virtuellem Authenticator, ohne Zusatzpakete.
// Aufruf: `deploy/dev/flagme e2e` im Haupt-Repo.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const COOKIE = '__Host-flagme_session';
const link = new URL(process.env.FLAGME_SETUP_LINK);
const logs = (process.env.FLAGME_E2E_LOGS ?? '').split(':').filter(Boolean);
const chromePath =
  process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

async function until(what, probe, seconds = 15) {
  const end = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < end) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    await sleep(100);
  }
  throw new Error(`Zeit abgelaufen: ${what}`, { cause: last });
}

function step(text) {
  console.log(`ok  ${text}`);
}

await until(
  'alle Teile gesund',
  async () => (await fetch(new URL('/health', link), { signal: AbortSignal.timeout(3000) })).ok,
  90,
);
step('alle Teile gesund');

const profile = await mkdtemp(join(tmpdir(), 'flagme-e2e-'));
const chrome = spawn(
  chromePath,
  [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

try {
  const [port, path] = await until('Chrome bereit', async () =>
    (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n'),
  );
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let nextId = 0;
  const pending = new Map();
  // Letzte X-Request-ID je Pfad, wie sie der Browser gesehen hat.
  const requestIds = new Map();
  socket.onmessage = ({ data }) => {
    const { id, result, error, method, params } = JSON.parse(data);
    if (method === 'Network.responseReceived') {
      const { url, headers } = params.response;
      const name = Object.keys(headers).find((h) => h.toLowerCase() === 'x-request-id');
      requestIds.set(new URL(url).pathname, headers[name]);
      return;
    }
    if (!pending.has(id)) return;
    const { resolve, reject } = pending.get(id);
    pending.delete(id);
    if (error) reject(new Error(error.message));
    else resolve(result);
  };
  const send = (method, params = {}, sessionId = undefined) =>
    new Promise((resolve, reject) => {
      nextId += 1;
      pending.set(nextId, { resolve, reject });
      socket.send(JSON.stringify({ id: nextId, method, params, sessionId }));
    });

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  await page('Page.enable');
  await page('Network.enable');
  await page('WebAuthn.enable');
  const { authenticatorId } = await page('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'usb',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await page('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.text);
    return result.value;
  };
  const sees = (text) =>
    until(`Text „${text}“`, () =>
      evaluate(`document.body.innerText.includes(${JSON.stringify(text)})`),
    );
  const click = (text) =>
    until(`Knopf „${text}“`, () =>
      evaluate(`(() => {
        const button = [...document.querySelectorAll('button')]
          .find((b) => b.innerText.trim() === ${JSON.stringify(text)} && !b.disabled);
        button?.click();
        return Boolean(button);
      })()`),
    );
  const open = async (url) => {
    // Erst weg, sonst wäre ein Wechsel nur des Fragments kein neues Laden.
    await page('Page.navigate', { url: 'about:blank' });
    await page('Page.navigate', { url: String(url) });
  };
  const sessionCookie = async () =>
    (await page('Network.getCookies', { urls: [link.origin] })).cookies.find(
      (c) => c.name === COOKIE,
    );
  const me = async (token) => {
    const response = await fetch(new URL('/api/v1/me', link), {
      headers: { cookie: `${COOKIE}=${token}` },
    });
    return { status: response.status, body: await response.json() };
  };

  await open(link);
  await until('Knopf zum Einrichten', () =>
    evaluate(
      `[...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Passkey einrichten')`,
    ),
  );
  assert.equal(await evaluate('location.hash'), '');
  step('Link geöffnet, Token ist aus der Adresszeile entfernt');

  await click('Passkey einrichten');
  await sees('Du bist angemeldet.');
  const first = await sessionCookie();
  assert.ok(first, 'Session-Cookie fehlt');
  assert.deepEqual(
    [first.secure, first.httpOnly, first.sameSite, first.path, first.domain],
    [true, true, 'Strict', '/', link.hostname],
  );
  assert.equal(await evaluate('document.cookie'), '');
  const before = await me(first.value);
  assert.equal(before.status, 200);
  const { credentials } = await page('WebAuthn.getCredentials', { authenticatorId });
  assert.equal(credentials.length, 1);
  assert.equal(credentials[0].isResidentCredential, true);
  const accountId = before.body.data.userId;
  const events = [{ kind: 'bootstrap', accountId, requestId: null }];
  const happened = (path, ...kinds) => {
    const requestId = requestIds.get(path);
    assert.ok(requestId, `keine X-Request-ID von ${path}`);
    events.push(...kinds.map((kind) => ({ kind, accountId, requestId })));
  };
  happened('/api/v1/setup/finish', 'passkey_registered', 'signed_in');
  step('Passkey eingerichtet und angemeldet');

  await click('Abmelden');
  await until('Anmeldeknopf', () =>
    evaluate(`document.body.innerText.includes('Mit Passkey anmelden')`),
  );
  assert.equal(await sessionCookie(), undefined);
  const after = await me(first.value);
  assert.deepEqual([after.status, after.body.code], [401, 'UNAUTHENTICATED']);
  happened('/api/v1/logout', 'signed_out');
  step('abgemeldet, altes Cookie gilt nicht mehr');

  await click('Mit Passkey anmelden');
  await sees('Du bist angemeldet.');
  const second = await sessionCookie();
  assert.notEqual(second.value, first.value);
  assert.equal((await me(second.value)).body.data.userId, accountId);
  happened('/api/v1/login/finish', 'signed_in');
  step('mit demselben Passkey wieder angemeldet');

  await open(link);
  await click('Passkey einrichten');
  await sees('Dieser Link gilt nicht oder nicht mehr.');
  step('benutzter Link wird abgewiesen');

  // Neuer Link im selben Tab: Nur das Fragment ändert sich.
  await page('Page.navigate', { url: String(link) });
  await until('Knopf nach neuem Link', () =>
    evaluate(
      `[...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Passkey einrichten')`,
    ),
  );
  await until('Token entfernt', () => evaluate(`location.hash === ''`));
  await sleep(300);
  assert.equal(await evaluate('location.hash'), '');
  step('neuer Link im selben Tab wird angenommen, Token verschwindet wieder');

  const linkToken = new URLSearchParams(link.hash.slice(1)).get('token');
  assert.ok(linkToken && logs.length > 0);
  for (const file of logs) {
    const text = await readFile(file, 'utf8');
    for (const token of [linkToken, first.value, second.value]) {
      assert.ok(!text.includes(token), `Token im Log ${file}`);
    }
  }
  step('kein Token in den Logs');
  // Was jetzt im Audit-Log stehen muss; verglichen wird nach diesem Ablauf.
  if (process.env.FLAGME_E2E_EVENTS) {
    await writeFile(process.env.FLAGME_E2E_EVENTS, JSON.stringify(events));
  }
  await send('Browser.close').catch(() => {});
} finally {
  chrome.kill();
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
