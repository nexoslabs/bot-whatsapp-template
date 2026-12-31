const test = require('node:test');
const assert = require('node:assert/strict');

const messageHandler = require('../events/messages.upsert');
const hiCommand = require('../commands/hi');

function createMocks(commands = new Map()) {
  const sent = [];
  const sock = {
    user: { id: 'user@s.whatsapp.net', lid: '129592383774782user@lids.whatsapp.net' },
    sendMessage: async (jid, message) => {
      sent.push({ jid, message });
    },
  };
  const logger = {
    info() {},
    warn() {},
    error() {},
  };
  return { sock, logger, commands, sent };
}

test('unknown commands respond with a helpful message', async () => {
  const { sock, logger, commands, sent } = createMocks();

  const handle = messageHandler.handler(sock, logger, commands);

  await handle({
    type: 'notify',
    messages: [
      {
        key: { remoteJid: 'user@s.whatsapp.net', fromMe: false },
        message: { conversation: '>unknown' },
      },
    ],
  });

  assert.equal(sent.length, 1);
  assert.equal(sent[0].jid, 'user@s.whatsapp.net');
  assert.equal(sent[0].message.text, 'Unknown command. Type >help to see available commands.');
});

test('owner commands work in self-chat and reply to normalized LID JID', async () => {
  const commands = new Map([['hi', hiCommand]]);
  const { sock, logger, sent } = createMocks(commands);
  const handle = messageHandler.handler(sock, logger, commands);

  await handle({
    type: 'notify',
    messages: [
      {
        key: { remoteJid: 'user@s.whatsapp.net', fromMe: true },
        message: { conversation: '>hi' },
      },
      {
        key: { remoteJid: '129592383774782user@lids.whatsapp.net', fromMe: true },
        message: { extendedTextMessage: { text: '>hi' } },
      },
    ],
  });

  assert.equal(sent.length, 2);
  assert.equal(sent[0].jid, '129592383774782user@lids.whatsapp.net');
  assert.equal(sent[1].jid, '129592383774782user@lids.whatsapp.net');
});

test('commands work in groups and DMs sent by the owner (fromMe) and others', async () => {
  const commands = new Map([['hi', hiCommand]]);
  const { sock, logger, sent } = createMocks(commands);
  const handle = messageHandler.handler(sock, logger, commands);

  await handle({
    type: 'notify',
    messages: [
      {
        key: { remoteJid: '12345-67890@g.us', participant: 'user@s.whatsapp.net', fromMe: true },
        message: { conversation: '>hi' },
      },
      {
        key: { remoteJid: '15551234567@s.whatsapp.net', fromMe: false },
        message: { conversation: '>hi' },
      },
      {
        key: { remoteJid: '15551234567@s.whatsapp.net', fromMe: true },
        message: { conversation: '>hi' },
      },
    ],
  });

  assert.deepEqual(sent.map((s) => s.jid), [
    '12345-67890@g.us',
    '15551234567@s.whatsapp.net',
    '15551234567@s.whatsapp.net',
  ]);
});

test('unwraps ephemeral messages and ignores old appended messages', async () => {
  const commands = new Map([['hi', hiCommand]]);
  const { sock, logger, sent } = createMocks(commands);
  const handle = messageHandler.handler(sock, logger, commands);

  const nowSec = Math.floor(Date.now() / 1000);
  await handle({
    type: 'append',
    messages: [
      {
        key: { remoteJid: '15551234567@s.whatsapp.net', fromMe: false },
        messageTimestamp: nowSec - 3600,
        message: { conversation: '>hi' },
      },
      {
        key: { remoteJid: '15551234567@s.whatsapp.net', fromMe: false },
        messageTimestamp: nowSec,
        message: { ephemeralMessage: { message: { conversation: '>hi' } } },
      },
    ],
  });

  assert.equal(sent.length, 1);
  assert.equal(sent[0].jid, '15551234567@s.whatsapp.net');
});

test('resolveReplyJid normalizes LID-migrated self-chat and peer JIDs', () => {
  const user = { id: 'user:7@s.whatsapp.net', lid: '129592383774782:7@lid' };
  assert.equal(
    messageHandler.resolveReplyJid('user@s.whatsapp.net', user, true),
    '129592383774782@lid',
  );
  assert.equal(
    messageHandler.resolveReplyJid('user@s.whatsapp.net', user, false),
    'user@s.whatsapp.net',
  );
  assert.equal(
    messageHandler.resolveReplyJid('129592383774782:7@lid', user, true),
    '129592383774782@lid',
  );
  assert.equal(
    messageHandler.resolveReplyJid('15551234567:3@s.whatsapp.net', user),
    '15551234567@s.whatsapp.net',
  );
  assert.equal(
    messageHandler.resolveReplyJid('120363414057575939@g.us', user),
    '120363414057575939@g.us',
  );
});

test('does not re-run the same command when a message is delivered twice', async () => {
  const commands = new Map([['hi', hiCommand]]);
  const { sock, sent } = createMocks(commands);
  const handle = messageHandler.handler(sock, noopLogger(), commands);
  const event = {
    type: 'notify',
    messages: [
      { key: { id: 'msg-1', remoteJid: '15551234567@s.whatsapp.net', fromMe: true }, message: { conversation: '>hi' } },
    ],
  };

  await handle(event);
  await handle(event);

  assert.equal(sent.length, 1);
});

test('records poll updates and saves messages into the store', async () => {
  const { sock, logger, sent } = createMocks();
  const saved = [];
  const recorded = [];
  const context = {
    store: {
      messages: {
        saveMessage: (m) => saved.push(m),
        recordPollUpdate: (u) => recorded.push(u),
      },
    },
  };
  const handle = messageHandler.handler(sock, logger, new Map(), context);
  const pollUpdate = { pollUpdateMessageKey: { id: 'poll-1' } };

  await handle({
    type: 'notify',
    messages: [
      {
        key: { id: 'poll-update-1', remoteJid: '15551234567@s.whatsapp.net', fromMe: false },
        message: { pollUpdateMessage: pollUpdate },
      },
    ],
  });

  assert.equal(saved.length, 1);
  assert.deepEqual(recorded, [pollUpdate]);
  assert.equal(sent.length, 0);
});

test('passes the full command registry to help via execute context', async () => {
  const helpCommand = require('../commands/help');
  const commands = new Map([
    ['help', helpCommand],
    ['hi', hiCommand],
    ['audio', require('../commands/audio')],
  ]);
  const { sock, logger, sent } = createMocks(commands);
  const handle = messageHandler.handler(sock, logger, commands);

  await handle({
    type: 'notify',
    messages: [
      { key: { id: 'help-1', remoteJid: '15551234567@s.whatsapp.net', fromMe: false }, message: { conversation: '>help' } },
    ],
  });

  assert.equal(sent.length, 1);
  assert.ok(sent[0].message.text.includes('>audio'));
  assert.ok(sent[0].message.text.includes('>help'));
});

test('retries a bad-request reply with an alternate JID from the message key', async () => {
  const { Boom } = require('@hapi/boom');
  const commands = new Map([['hi', hiCommand]]);
  const attempts = [];
  const sock = {
    user: { id: 'user:7@s.whatsapp.net', lid: '129592383774782:7@lid' },
    sendMessage: async (jid, content) => {
      attempts.push(jid);
      if (jid === '15551234567@s.whatsapp.net') throw new Boom('bad-request', { data: 400 });
    },
  };
  const debug = [];
  const logger = { ...noopLogger(), debug: (msg, meta) => debug.push({ msg, meta }) };
  const handle = messageHandler.handler(sock, logger, commands);

  await handle({
    type: 'notify',
    messages: [{
      key: { id: 'alt-1', remoteJid: '15551234567@s.whatsapp.net', senderLid: '999888777:3@lid', fromMe: false },
      message: { conversation: '>hi' },
    }],
  });

  assert.deepEqual(attempts, ['15551234567@s.whatsapp.net', '999888777@lid']);
  assert.equal(debug[0].msg, 'Retrying reply while E2E session is not ready');
});

test('retries replies on libsignal No sessions using live sock.user LID', async () => {
  const commands = new Map([['hi', hiCommand]]);
  const attempts = [];
  const errors = [];
  const sock = {
    user: { id: 'user:13@s.whatsapp.net' },
    sendMessage: async (jid, content) => {
      attempts.push(jid);
      if (attempts.length === 1) {
        // Fresh login: creds.update delivers me.lid while E2E sessions settle.
        sock.user.lid = '129592383774782:13@lid';
        throw new Error('No sessions');
      }
      return { key: { id: 'ok' } };
    },
  };
  const logger = { ...noopLogger(), error: (msg, meta) => errors.push({ msg, meta }) };
  const handle = messageHandler.handler(sock, logger, commands);

  await handle({
    type: 'notify',
    messages: [{
      key: { id: 'no-sessions-1', remoteJid: '129592383774782@lid', fromMe: false },
      message: { conversation: '>hi' },
    }],
  });

  assert.equal(attempts[0], '129592383774782@lid');
  assert.ok(attempts.length > 1);
  assert.ok(attempts.includes('user@s.whatsapp.net'));
  assert.equal(errors.length, 0);
});

test('logs a debug hint for messages with an unexpected prefix', async () => {
  const debug = [];
  const logger = { ...noopLogger(), debug: (msg, meta) => debug.push({ msg, meta }) };
  const handle = messageHandler.handler(createMocks().sock, logger, new Map());

  await handle({
    type: 'notify',
    messages: [{
      key: { id: 'wrong-prefix-1', remoteJid: '15551234567@s.whatsapp.net', fromMe: false },
      message: { conversation: '!hi' },
    }],
  });

  assert.equal(debug[0].msg, 'Ignored message with unexpected prefix');
  assert.equal(debug[0].meta.prefix, '>');
});

function noopLogger() {
  return { info() {}, warn() {}, error() {}, debug() {} };
}
