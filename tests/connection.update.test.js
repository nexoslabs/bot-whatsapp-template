const test = require('node:test');
const assert = require('node:assert/strict');
const { Boom } = require('@hapi/boom');
const { DisconnectReason } = require('@whiskeysockets/baileys');

const connectionUpdate = require('../events/connection.update');

function capturingLogger() {
  const lines = { info: [], warn: [], error: [], debug: [] };
  return {
    lines,
    ...Object.fromEntries(Object.keys(lines).map((k) => [k, (msg, meta) => lines[k].push({ msg, meta })])),
  };
}

function makeContext(overrides = {}) {
  let welcome = true;
  let stopped = false;
  let attempts = 0;
  let badSessionStreak = 0;
  return {
    config: {
      bot: {
        name: 'TestBot',
        welcomeMessage: true,
        auth: { badSessionResetAfter: 3, clearOnLogout: false },
        reconnect: { maxAttempts: 10, baseDelayMs: 10, maxDelayMs: 20 },
      },
    },
    consumeWelcome: () => { if (!welcome) return false; welcome = false; return true; },
    restoreWelcome: () => { welcome = true; },
    stop: () => { stopped = true; },
    isStopped: () => stopped,
    getReconnectAttempts: () => attempts,
    setReconnectAttempts: (n) => { attempts = n; },
    resetReconnectAttempts: () => { attempts = 0; },
    getBadSessionStreak: () => badSessionStreak,
    setBadSessionStreak: (n) => { badSessionStreak = n; },
    ...overrides,
  };
}

const noopLogger = { info() {}, warn() {}, error() {}, debug() {} };

// --- PR #11 regression tests (legacy 4-argument handler signature) ---

test('self-DM prefers normalized LID JID and disables link preview', async () => {
  const sent = [];
  const sock = {
    user: { id: '15557972738@s.whatsapp.net', lid: '129592383774782user@lids.whatsapp.net' },
    sendMessage: async (jid, content) => { sent.push({ jid, content }); },
  };
  const logger = capturingLogger();

  const handle = connectionUpdate.handler(sock, logger, () => {}, () => {});
  await handle({ connection: 'open' });
  await handle({ connection: 'open' });

  assert.equal(sent.length, 1);
  assert.equal(sent[0].jid, '129592383774782user@lids.whatsapp.net');
  assert.equal(sent[0].content.linkPreview, null);
  assert.match(sent[0].content.text, /Thank you for Using Nexos Bot/);
  assert.equal(logger.lines.error.length, 0);
});

test('self-DM falls back to normalized phone JID when LID is absent', async () => {
  const sent = [];
  const sock = {
    user: { id: '15557972738@s.whatsapp.net' },
    sendMessage: async (jid, content) => { sent.push({ jid, content }); },
  };
  const logger = capturingLogger();

  const handle = connectionUpdate.handler(sock, logger, () => {}, () => {});
  await handle({ connection: 'open' });

  assert.equal(sent.length, 1);
  assert.equal(sent[0].jid, '15557972738@s.whatsapp.net');
  assert.equal(sent[0].content.linkPreview, null);
  assert.equal(logger.lines.error.length, 0);
});

test('self-DM retries transient 400 failures right after connecting', async () => {
  let attempts = 0;
  const sock = {
    user: { id: 'user@s.whatsapp.net', lid: '129592383774782user@lids.whatsapp.net' },
    sendMessage: async () => {
      attempts += 1;
      if (attempts === 1) {
        // Mirrors Baileys assertNodeErrorFree Boom: statusCode 500 with data 400
        throw new Boom('Unknown error', { data: 400 });
      }
    },
  };
  const logger = capturingLogger();

  const handle = connectionUpdate.handler(sock, logger, () => {}, () => {});
  await handle({ connection: 'open' });

  assert.equal(attempts, 2);
  assert.equal(logger.lines.error.length, 0);
});

test('self-DM warns when own WhatsApp ID is unavailable', async () => {
  const sock = {
    user: undefined,
    sendMessage: async () => { throw new Error('should not be called'); },
  };
  const logger = capturingLogger();

  const handle = connectionUpdate.handler(sock, logger, () => {}, () => {});
  await handle({ connection: 'open' });

  assert.equal(logger.lines.warn.length, 1);
  assert.equal(logger.lines.error.length, 0);
});

// --- Enhanced lifecycle tests ---

test('classifyDisconnect maps Baileys reasons to recovery actions', () => {
  assert.deepEqual(connectionUpdate.classifyDisconnect(DisconnectReason.loggedOut), {
    action: 'stop', reason: 'Logged out by phone',
  });
  assert.deepEqual(connectionUpdate.classifyDisconnect(DisconnectReason.badSession), {
    action: 'reconnect', reason: 'Bad session / invalid auth state',
  });
  assert.deepEqual(connectionUpdate.classifyDisconnect(DisconnectReason.restartRequired), {
    action: 'reconnect', reason: 'Server requested restart',
  });
  assert.deepEqual(connectionUpdate.classifyDisconnect(DisconnectReason.multideviceMismatch), {
    action: 'reset', reason: 'Multi-device mismatch',
  });
});

test('resolveSelfJid prefers the LID and normalizes device-qualified JIDs', () => {
  assert.equal(
    connectionUpdate.resolveSelfJid({ id: 'user:7@s.whatsapp.net', lid: '129592383774782:7@lid' }),
    '129592383774782@lid',
  );
  assert.equal(connectionUpdate.resolveSelfJid({ id: 'user:7@s.whatsapp.net' }), 'user@s.whatsapp.net');
  assert.equal(connectionUpdate.resolveSelfJid('bot@s.whatsapp.net'), 'bot@s.whatsapp.net');
  assert.equal(connectionUpdate.resolveSelfJid(undefined), undefined);
});

test('connection.update sends the welcome self-DM only once to the LID', async () => {
  const sent = [];
  const sock = {
    user: { id: 'user:7@s.whatsapp.net', lid: '129592383774782:7@lid' },
    sendMessage: async (jid, content) => sent.push({ jid, content }),
  };
  const context = makeContext();
  const handle = connectionUpdate.handler(sock, noopLogger, () => {}, () => {}, context);

  await handle({ connection: 'open' });
  await handle({ connection: 'open' });

  assert.equal(sent.length, 1);
  assert.equal(sent[0].jid, '129592383774782@lid');
  assert.equal(sent[0].content.linkPreview, null);
  assert.ok(sent[0].content.text.includes('TestBot'));
});

test('connection.update retries the welcome self-DM after a failed send', async () => {
  let attempts = 0;
  const sent = [];
  const sock = {
    user: { id: 'user:7@s.whatsapp.net', lid: '129592383774782:7@lid' },
    sendMessage: async (jid, content) => {
      attempts += 1;
      if (attempts <= 2) throw new Error('bad-request');
      sent.push({ jid, content });
    },
  };
  const context = makeContext();
  const logger = capturingLogger();
  const handle = connectionUpdate.handler(sock, logger, () => {}, () => {}, context);

  await handle({ connection: 'open' });
  assert.ok(attempts >= 3);
  assert.equal(sent.length, 1);
  assert.equal(logger.lines.error.length, 0);
});

test('fresh login waits for me.lid and sends the welcome self-DM to the LID', async () => {
  const sent = [];
  const sock = {
    user: { id: 'user:13@s.whatsapp.net' },
    sendMessage: async (jid, content) => sent.push({ jid, content }),
  };
  const context = makeContext({ isFreshLogin: true });
  const handle = connectionUpdate.handler(sock, noopLogger, () => {}, () => {}, context);

  const open = handle({ connection: 'open' });
  setTimeout(() => { sock.user.lid = '129592383774782:13@lid'; }, 250);
  await open;

  assert.equal(sent.length, 1);
  assert.equal(sent[0].jid, '129592383774782@lid');
});

test('welcome retries after creds.update delivers me.lid even on a 515-reconnect socket', async () => {
  const { EventEmitter } = require('node:events');
  const sent = [];
  const ev = new EventEmitter();
  let sessionsReady = false;
  const sock = {
    ev,
    user: { id: 'user:13@s.whatsapp.net' },
    sendMessage: async (jid, content) => {
      if (!sessionsReady) throw new Error('No sessions');
      sent.push({ jid, content });
    },
  };
  const context = makeContext({ isFreshLogin: false });
  const logger = capturingLogger();
  const handle = connectionUpdate.handler(sock, logger, () => {}, () => {}, context);

  await handle({ connection: 'open' });
  assert.equal(sent.length, 0);
  assert.equal(logger.lines.warn.length, 0);

  sessionsReady = true;
  sock.user.lid = '129592383774782:13@lid';
  ev.emit('creds.update', { me: { ...sock.user } });
  await new Promise((resolve) => setTimeout(resolve, 700));

  assert.equal(sent.length, 1);
  assert.equal(sent[0].jid, '129592383774782@lid');
  assert.equal(logger.lines.warn.length, 0);
});

test('connection.update reconnects with backoff on transient close', async () => {
  let restarts = 0;
  const context = makeContext();
  const handle = connectionUpdate.handler({}, noopLogger, () => {}, () => { restarts += 1; }, context);

  await handle({ connection: 'close', lastDisconnect: { error: new Boom('restart', { data: 515 }) } });

  assert.equal(restarts, 1);
  assert.equal(context.getReconnectAttempts(), 1);
  assert.equal(context.isStopped(), false);
});

test('connection.update stops on loggedOut and clears auth when configured', async () => {
  let restarts = 0;
  const context = makeContext();
  context.config.bot.auth.clearOnLogout = true;
  context.authDir = '/tmp/opencode/nonexistent-auth-dir';
  const handle = connectionUpdate.handler({}, noopLogger, () => {}, () => { restarts += 1; }, context);

  await handle({ connection: 'close', lastDisconnect: { error: new Boom('logout', { data: 401 }) } });

  assert.equal(restarts, 0);
  assert.equal(context.isStopped(), true);
});

test('connection.update preserves auth on a single bad-session close', async () => {
  let restarts = 0;
  const context = makeContext();
  context.authDir = '/tmp/opencode/nonexistent-auth-dir';
  const handle = connectionUpdate.handler({}, noopLogger, () => {}, () => { restarts += 1; }, context);

  await handle({ connection: 'close', lastDisconnect: { error: new Boom('bad session', { data: 500 }) } });

  assert.equal(restarts, 1);
  assert.equal(context.getBadSessionStreak(), 1);
  assert.equal(context.isStopped(), false);
});
