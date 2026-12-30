// Kompletter Ablauf in echtem Chrome mit virtuellem Authenticator, ohne Zusatzpakete.
// Aufruf: `deploy/dev/flagme e2e` im Haupt-Repo.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const COOKIE = '__Host-flagme_session';
const CSRF_COOKIE = '__Host-flagme_csrf';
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

/** Code nach RFC 6238, wie ihn eine Authenticator-App zeigt, für diesen Zeitschritt. */
function totpCode(secret, timeStep) {
  const bits = [...secret]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(timeStep));
  const hash = createHmac('sha1', key).update(counter).digest();
  const number = hash.readUInt32BE(hash.at(-1) & 15) & 0x7fffffff;
  return String(number % 1_000_000).padStart(6, '0');
}
assert.equal(totpCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 1), '287082'); // Prüfwert aus RFC 6238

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
  // Alle Anfragen an die api, wie sie der Browser gesehen hat.
  const requests = [];
  socket.onmessage = ({ data }) => {
    const { id, result, error, method, params, sessionId } = JSON.parse(data);
    if (method === 'Network.requestWillBeSent') {
      const path = new URL(params.request.url).pathname;
      if (path.startsWith('/api/')) {
        requests.push({
          tab: sessionId,
          id: params.requestId,
          call: `${params.request.method} ${path}`,
        });
      }
      return;
    }
    if (method === 'Network.responseReceived') {
      const { headers } = params.response;
      const name = Object.keys(headers).find((h) => h.toLowerCase() === 'x-request-id');
      const request = requests.find((r) => r.tab === sessionId && r.id === params.requestId);
      if (request)
        Object.assign(request, { requestId: headers[name], status: params.response.status });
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

  /** Ein Tab mit eigenem virtuellem Authenticator, in einem eigenen Profil auch mit eigenen Cookies. */
  const openTab = async (browserContextId) => {
    const { targetId } = await send('Target.createTarget', {
      url: 'about:blank',
      browserContextId,
    });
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
        userGesture: true,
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
          .find((b) => (b.ariaLabel ?? b.innerText).trim() === ${JSON.stringify(text)} && !b.disabled);
        button?.click();
        return Boolean(button);
      })()`),
      );
    const enter = async (selector, value) =>
      assert.ok(
        await evaluate(`(() => {
        const field = document.querySelector(${JSON.stringify(selector)});
        if (!field) return false;
        field.value = ${JSON.stringify(value)};
        field.dispatchEvent(new Event(field.matches('select') ? 'change' : 'input', { bubbles: true }));
        return true;
      })()`),
        `Feld ${selector} fehlt`,
      );
    const open = async (url) => {
      // Erst weg, sonst wäre ein Wechsel nur des Fragments kein neues Laden.
      await page('Page.navigate', { url: 'about:blank' });
      await page('Page.navigate', { url: String(url) });
    };
    const cookie = async (name) =>
      (await page('Network.getCookies', { urls: [link.origin] })).cookies.find(
        (c) => c.name === name,
      );
    const sessionCookie = () => cookie(COOKIE);
    return {
      page,
      authenticatorId,
      evaluate,
      sees,
      click,
      enter,
      open,
      cookie,
      sessionCookie,
      sessionId,
    };
  };
  const { page, authenticatorId, evaluate, sees, click, enter, open, cookie, sessionCookie } =
    await openTab();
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
  await sees('Scanne den QR-Code');
  await click('Überspringen');
  await sees('Du bist angemeldet.');
  const first = await sessionCookie();
  const firstCsrf = await cookie(CSRF_COOKIE);
  for (const [name, set] of [
    [COOKIE, first],
    [CSRF_COOKIE, firstCsrf],
  ]) {
    assert.ok(set, `Cookie ${name} fehlt`);
    assert.deepEqual(
      [set.secure, set.httpOnly, set.sameSite, set.path, set.domain],
      [true, true, 'Strict', '/', link.hostname],
      name,
    );
  }
  assert.equal(await evaluate('document.cookie'), '');
  const before = await me(first.value);
  assert.equal(before.status, 200);
  assert.equal(before.body.data.hasTotp, false);
  const { credentials } = await page('WebAuthn.getCredentials', { authenticatorId });
  assert.equal(credentials.length, 1);
  assert.equal(credentials[0].isResidentCredential, true);
  const accountId = before.body.data.userId;
  const events = [{ kind: 'bootstrap', accountId, requestId: null }];
  /** Die letzte Anfrage dieses Aufrufs war erfolgreich und hat genau diese Einträge hinterlassen. */
  const happened = (call, ...entries) => {
    const requestId = requests.findLast((r) => r.call === call)?.requestId;
    assert.ok(requestId, `keine X-Request-ID von ${call}`);
    events.push(...entries.map((entry) => ({ accountId, requestId, ...entry })));
  };
  happened('POST /api/v1/setup/finish', { kind: 'passkey_registered' }, { kind: 'signed_in' });
  step('Passkey eingerichtet, TOTP übersprungen und angemeldet');

  // Mit gültiger Session, aber ohne Token: So weit käme eine fremde Seite höchstens.
  const withoutToken = await fetch(new URL('/api/v1/logout', link), {
    method: 'POST',
    headers: { cookie: `${COOKIE}=${first.value}; ${CSRF_COOKIE}=${firstCsrf.value}` },
  });
  assert.deepEqual(
    [withoutToken.status, (await withoutToken.json()).code],
    [403, 'CSRF_TOKEN_INVALID'],
  );
  assert.equal((await me(first.value)).status, 200);
  // Das Token der Seite ist danach veraltet; das Abmelden muss trotzdem gelingen.
  await page('Network.deleteCookies', { name: CSRF_COOKIE, url: link.origin });
  step('ohne CSRF-Token bleibt die Session bestehen');

  await click('Abmelden');
  await until('Anmeldeknopf', () =>
    evaluate(`document.body.innerText.includes('Mit Passkey anmelden')`),
  );
  assert.equal(await sessionCookie(), undefined);
  const after = await me(first.value);
  assert.deepEqual([after.status, after.body.code], [401, 'UNAUTHENTICATED']);
  happened('POST /api/v1/logout', { kind: 'signed_out' });
  const logouts = requests.filter((r) => r.call === 'POST /api/v1/logout').map((r) => r.status);
  assert.deepEqual(logouts, [403, 200]);
  const secondCsrf = await cookie(CSRF_COOKIE);
  assert.notEqual(secondCsrf.value, firstCsrf.value);
  step('abgemeldet mit erneuertem CSRF-Token, altes Cookie gilt nicht mehr');

  await click('Mit Passkey anmelden');
  await sees('Du bist angemeldet.');
  const second = await sessionCookie();
  assert.notEqual(second.value, first.value);
  assert.equal((await me(second.value)).body.data.userId, accountId);
  happened('POST /api/v1/login/finish', { kind: 'signed_in' });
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

  const tokenOf = (url) => new URLSearchParams(new URL(url).hash.slice(1)).get('token');
  const get = async (path) => {
    const response = await fetch(new URL(path, link), {
      headers: { cookie: `${COOKIE}=${second.value}` },
    });
    assert.equal(response.status, 200);
    return (await response.json()).data;
  };

  await open(link.origin);
  await until('Menüpunkt Konten', () =>
    evaluate(`(() => {
      const entry = document.querySelector('nav a[href="/admin/accounts"]');
      entry?.click();
      return Boolean(entry);
    })()`),
  );
  await sees('Alle Konten');
  await enter('#group-name', 'Familie');
  await click('Gruppe anlegen');
  await sees('Die Gruppe Familie ist angelegt.');
  const [group] = await get('/api/v1/groups');
  assert.equal(group.name, 'Familie');
  happened('POST /api/v1/groups', { kind: 'group_created', groupId: group.id });
  step('Admin legt eine Gruppe an');

  await enter('#user-name', 'eva');
  await enter('#display-name', 'Eva Muster');
  await enter('#new-role', 'viewer');
  await evaluate(`document.querySelector('app-group-picker input').click()`);
  await click('Konto anlegen');
  await sees('Einrichtungslink für Eva Muster');
  const memberLink = await evaluate(`document.querySelector('input[readonly]').value`);
  assert.equal(new URL(memberLink).origin, link.origin);
  const eva = (await get('/api/v1/accounts')).find((a) => a.userName === 'eva');
  assert.deepEqual(
    [eva.role, eva.status, eva.groupIds, eva.hasPasskey],
    ['viewer', 'active', [group.id], false],
  );
  happened(
    'POST /api/v1/accounts',
    { kind: 'account_created', targetAccountId: eva.id, newValue: 'viewer' },
    { kind: 'group_member_added', targetAccountId: eva.id, groupId: group.id },
  );
  await send('Browser.grantPermissions', {
    permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
    origin: link.origin,
  });
  await click('Link kopieren');
  await sees('Der Link ist kopiert.');
  await click('Schließen');
  assert.equal(await evaluate(`document.querySelector('input[readonly]')`), null);
  step('Admin legt ein Konto an, der Link erscheint einmal');

  const { browserContextId } = await send('Target.createBrowserContext');
  const member = await openTab(browserContextId);
  await member.open(memberLink);
  await member.click('Passkey einrichten');
  await member.sees('Scanne den QR-Code');
  const memberFirst = await member.sessionCookie();
  const byMember = { accountId: eva.id };
  happened(
    'POST /api/v1/setup/finish',
    { kind: 'passkey_registered', ...byMember },
    { kind: 'signed_in', ...byMember },
  );
  assert.ok(
    await member.evaluate(`document.querySelector('svg[role=img] path').getBBox().width > 20`),
  );
  const secret = await member.evaluate(
    `document.querySelector('[data-testid=secret]').textContent.trim()`,
  );
  assert.match(secret, /^[A-Z2-7]{32}$/);
  const timeStep = Math.floor(Date.now() / 30_000);
  const wrongCode = totpCode(secret, timeStep + 1000);
  await member.enter('#totp-setup-code', wrongCode);
  await member.click('Code bestätigen');
  await member.sees('Der Code stimmt nicht.');
  const setupCode = totpCode(secret, timeStep);
  await member.enter('#totp-setup-code', setupCode);
  await member.click('Code bestätigen');
  await member.sees('Du bist angemeldet.');
  assert.equal(await member.evaluate(`document.body.innerText.includes('einrichten')`), false);
  assert.equal((await me(memberFirst.value)).body.data.hasTotp, true);
  happened('POST /api/v1/totp/finish', { kind: 'totp_registered', ...byMember });
  await member.click('Abmelden');
  await member.sees('Mit Code anmelden');
  happened('POST /api/v1/logout', { kind: 'signed_out', ...byMember });
  step('Mitglied richtet Passkey und TOTP ein');

  // Der Code der Bestätigung ist verbraucht; der nächste gilt wegen der erlaubten Abweichung schon.
  const loginCode = totpCode(secret, timeStep + 1);
  const enterCode = async (code) => {
    await member.enter('#login-user-name', 'eva');
    await member.enter('#login-code', code);
    await member.click('Mit Code anmelden');
  };
  await enterCode(setupCode);
  await member.sees('hilft nur Warten');
  await enterCode(loginCode);
  await member.sees('Du bist angemeldet.');
  const memberTotp = await member.sessionCookie();
  assert.equal((await me(memberTotp.value)).body.data.userId, eva.id);
  happened('POST /api/v1/login/totp', { kind: 'signed_in', ...byMember });
  await member.click('Abmelden');
  await member.sees('Mit Code anmelden');
  happened('POST /api/v1/logout', { kind: 'signed_out', ...byMember });
  await enterCode(loginCode);
  await member.sees('hilft nur Warten');
  assert.equal(await member.sessionCookie(), undefined);
  step('Mitglied meldet sich mit Name und Code an, benutzte Codes werden abgewiesen');

  await member.click('Mit Passkey anmelden');
  await member.sees('Du bist angemeldet.');
  happened('POST /api/v1/login/finish', { kind: 'signed_in', ...byMember });
  const memberSecond = await member.sessionCookie();
  assert.equal((await me(memberSecond.value)).body.data.userId, eva.id);
  step('Mitglied meldet sich auch mit seinem Passkey an');

  assert.equal(await member.evaluate(`document.querySelector('nav a[href^="/admin"]')`), null);
  await member.open(new URL('/admin/accounts', link));
  await member.sees('Dafür fehlt dir die Berechtigung.');
  assert.equal(await member.evaluate(`document.querySelector('main li, main form')`), null);
  assert.ok(
    !requests.some((r) => r.tab === member.sessionId && /\/(accounts|groups)/.test(r.call)),
    'die Seite fragt trotz fehlender Berechtigung nach Konten',
  );
  step('Viewer sieht auf der Kontenseite keine Kontodaten');

  await open(new URL('/admin/accounts', link));
  await click('Eva Muster bearbeiten');
  await until('Formular zum Bearbeiten', () =>
    evaluate(`Boolean(document.querySelector('app-account-editor select'))`),
  );
  await enter('app-account-editor [formcontrolname=status]', 'locked');
  await click('Speichern');
  await sees('Eva Muster ist geändert.');
  happened(`PATCH /api/v1/accounts/${eva.id}`, {
    kind: 'status_changed',
    targetAccountId: eva.id,
    newValue: 'locked',
  });
  assert.equal((await me(memberSecond.value)).status, 401);
  assert.equal((await me(second.value)).status, 200);
  await member.open(link.origin);
  await member.click('Mit Passkey anmelden');
  await member.sees('Die Anmeldung hat nicht geklappt.');
  assert.equal((await me(memberSecond.value)).status, 401);
  await enterCode(totpCode(secret, Math.floor(Date.now() / 30_000) + 1));
  await member.sees('hilft nur Warten');
  // Im Browser liegt noch das alte Cookie; es kam kein neues, und das alte gilt nicht mehr.
  assert.equal((await member.sessionCookie()).value, memberSecond.value);
  assert.equal((await me(memberSecond.value)).status, 401);
  step('Admin sperrt das Mitglied: Session ungültig, neue Anmeldung abgewiesen');

  // Verlorene Faktoren: erst am gesperrten Konto ohne Link, dann am aktiven mit Link.
  const resetCall = `POST /api/v1/accounts/${eva.id}/reset-factors`;
  const setStatus = async (status) => {
    await click('Eva Muster bearbeiten');
    await until('Formular zum Bearbeiten', () =>
      evaluate(`Boolean(document.querySelector('app-account-editor select'))`),
    );
    await enter('app-account-editor [formcontrolname=status]', status);
    await click('Speichern');
    await sees('Eva Muster ist geändert.');
    happened(`PATCH /api/v1/accounts/${eva.id}`, {
      kind: 'status_changed',
      targetAccountId: eva.id,
      newValue: status,
    });
  };
  const shownLink = () => evaluate(`document.querySelector('input[readonly]')?.value ?? null`);
  const reset = async () => {
    await click('Faktoren zurücksetzen für Eva Muster');
    await sees('Faktoren von Eva Muster zurücksetzen?');
    await click('Ja, zurücksetzen');
  };
  const refusesOldFactors = async (code) => {
    await member.open(link.origin);
    await member.click('Mit Passkey anmelden');
    await member.sees('Die Anmeldung hat nicht geklappt.');
    await enterCode(code);
    await member.sees('hilft nur Warten');
  };
  /** Ein neuer Passkey und TOTP über den Link; den alten Passkey hat das Mitglied verloren. */
  const setUpAgain = async (url) => {
    await member.page('WebAuthn.clearCredentials', { authenticatorId: member.authenticatorId });
    await member.open(url);
    await member.click('Passkey einrichten');
    await member.sees('Scanne den QR-Code');
    happened(
      'POST /api/v1/setup/finish',
      { kind: 'passkey_registered', ...byMember },
      { kind: 'signed_in', ...byMember },
    );
    return member.sessionCookie();
  };

  await setStatus('active');
  await click('Faktoren zurücksetzen für Eva Muster');
  await sees('Faktoren von Eva Muster zurücksetzen?');
  await click('Abbrechen');
  assert.ok(!requests.some((r) => r.call === resetCall), 'Abbrechen sendet eine Anfrage');
  await reset();
  await sees('Einrichtungslink für Eva Muster');
  const resetLink = await shownLink();
  assert.notEqual(resetLink, memberLink);
  happened(
    resetCall,
    { kind: 'factors_reset', targetAccountId: eva.id },
    { kind: 'setup_link_issued', targetAccountId: eva.id },
  );
  const resetCode = totpCode(secret, Math.floor(Date.now() / 30_000) + 1);
  await refusesOldFactors(resetCode);
  await click('Schließen');
  assert.equal(await shownLink(), null);
  const memberThird = await setUpAgain(resetLink);
  assert.deepEqual(
    await me(memberThird.value).then(({ body }) => [body.data.userId, body.data.hasTotp]),
    [eva.id, false],
  );
  step('Admin setzt die Faktoren zurück, der neue Link richtet einen neuen Passkey ein');

  await open(new URL('/admin/accounts', link));
  await setStatus('locked');
  await reset();
  await sees('Die Faktoren von Eva Muster sind zurückgesetzt.');
  assert.equal(await shownLink(), null);
  happened(resetCall, { kind: 'factors_reset', targetAccountId: eva.id });
  await setStatus('active');
  await member.open(link.origin);
  await member.click('Mit Passkey anmelden');
  await member.sees('Die Anmeldung hat nicht geklappt.');
  assert.equal((await me(memberThird.value)).status, 401);
  await click('Neuer Link für Eva Muster');
  await sees('Einrichtungslink für Eva Muster');
  const renewedLink = await shownLink();
  happened(`POST /api/v1/accounts/${eva.id}/setup-link`, {
    kind: 'setup_link_issued',
    targetAccountId: eva.id,
  });
  step('gesperrtes Konto: kein Link beim Zurücksetzen, nach dem Aktivieren über „Neuer Link“');

  assert.deepEqual(
    requests.filter((r) => r.status === 429),
    [],
  );
  step('kein Rate Limit im ganzen Ablauf');

  const linkToken = tokenOf(link);
  const cookies = [
    firstCsrf,
    secondCsrf,
    first,
    second,
    memberFirst,
    memberTotp,
    memberSecond,
    memberThird,
  ];
  const links = [memberLink, resetLink, renewedLink].map(tokenOf);
  const tokens = [linkToken, ...links, secret, ...cookies.map((c) => c?.value)];
  assert.ok(tokens.every((token) => typeof token === 'string' && token) && logs.length > 0);
  for (const file of logs) {
    const text = await readFile(file, 'utf8');
    for (const token of tokens) {
      assert.ok(!text.includes(token), `Token im Log ${file}`);
    }
    // Nur als eigene Angabe: Sechs Ziffern kommen zufällig auch in Zeitstempeln vor.
    for (const code of [wrongCode, setupCode, loginCode, resetCode]) {
      assert.doesNotMatch(text, new RegExp(`(?<![\\w.-])${code}(?!\\w)`), `Code im Log ${file}`);
    }
  }
  step('kein Token, TOTP-Geheimnis oder Code in den Logs');
  // Was jetzt im Audit-Log stehen muss; verglichen wird nach diesem Ablauf.
  if (process.env.FLAGME_E2E_EVENTS) {
    await writeFile(process.env.FLAGME_E2E_EVENTS, JSON.stringify(events));
  }
  await send('Browser.close').catch(() => {});
} finally {
  chrome.kill();
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
