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
