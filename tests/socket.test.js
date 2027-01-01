const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSocketConfig, requestPairingCode, isAuthenticated, sanitizeIncompleteAuth } = require('../socket');
const { createStore, createCacheStore } = require('../store');
const { createLogger } = require('../utils');

const silentLogger = createLogger({ info() {}, warn() {}, error() {}, debug() {} });

test('buildSocketConfig wires caches, getMessage and history callback', async () => {
  const store = createStore();
  const config = { bot: { online: true, history: false } };
  const options = buildSocketConfig({ state: { creds: {} }, store, config });

  assert.equal(options.printQRInTerminal, false);
  assert.equal(options.markOnlineOnConnect, true);
  assert.equal(typeof options.shouldSyncHistoryMessage, 'function');
  assert.equal(options.shouldSyncHistoryMessage(), false);
  assert.equal(options.msgRetryCounterCache, store.msgRetryCounterCache);
  assert.equal(options.userDevicesCache, store.userDevicesCache);

  const msg = { key: { id: 'abc', remoteJid: 'u@s.whatsapp.net', fromMe: true }, message: { conversation: 'hi' } };
  store.messages.saveMessage(msg);
  assert.deepEqual(await options.getMessage({ id: 'abc' }), { conversation: 'hi' });
});

test('createCacheStore evicts least recently used entries', () => {
  const cache = createCacheStore(2);
  cache.set('a', 1);
  cache.set('b', 2);
  cache.get('a');
  cache.set('c', 3);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.get('c'), 3);
});

test('requestPairingCode calls socket and formats the code', async () => {
  let calledWith;
  const sock = {
    requestPairingCode: async (phone) => {
      calledWith = phone;
      return 'ABCD1234';
    },
  };
  const originalInfo = console.info;
  console.info = () => {};
  try {
    const code = await requestPairingCode(sock, '+55 11 99999-9999', silentLogger);
    assert.equal(calledWith, '5511999999999');
    assert.equal(code, 'ABCD-1234');
  } finally {
    console.info = originalInfo;
  }
});

test('requestPairingCode rejects an empty phone number', async () => {
  await assert.rejects(
    () => requestPairingCode({ requestPairingCode: async () => 'AAAA1111' }, '', silentLogger),
    /phoneNumber/
  );
});

test('isAuthenticated distinguishes a real session from an unfinished pairing', () => {
  assert.equal(isAuthenticated({ creds: {} }), false);
  assert.equal(
    isAuthenticated({ creds: { me: { id: '9199@s.whatsapp.net' }, registered: false } }),
    false
  );
  assert.equal(isAuthenticated({ creds: { me: { id: '9199@s.whatsapp.net' }, account: {} } }), true);
  assert.equal(isAuthenticated({ creds: { me: { id: '9199@s.whatsapp.net' }, registered: true } }), true);
});

test('sanitizeIncompleteAuth clears leftover pairing credentials and keeps keys', async () => {
  const state = {
    creds: {
      me: { id: '9199@s.whatsapp.net', name: '~' },
      pairingCode: 'ABCD1234',
      registered: false,
      noiseKey: { public: Buffer.from('key') },
    },
  };
  let saved = 0;
  const changed = await sanitizeIncompleteAuth(state, async () => { saved += 1; });
  assert.equal(changed, true);
  assert.equal(saved, 1);
  assert.equal(state.creds.me, undefined);
  assert.equal(state.creds.pairingCode, undefined);
  assert.equal(state.creds.registered, false);
  assert.ok(state.creds.noiseKey);

  const again = await sanitizeIncompleteAuth(state, async () => { saved += 1; });
  assert.equal(again, false);
  assert.equal(saved, 1);
});
