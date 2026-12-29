const test = require('node:test');
const assert = require('node:assert/strict');
const { Boom } = require('@hapi/boom');

const connectionHandler = require('../events/connection.update');

function createLoggerMock() {
  return {
    infos: [],
    warns: [],
    errors: [],
    info(msg) { this.infos.push(msg); },
    warn(msg) { this.warns.push(msg); },
    error(msg, meta) { this.errors.push({ msg, meta }); },
  };
}

test('self-DM prefers normalized LID JID and disables link preview', async () => {
  const sent = [];
  const sock = {
    user: { id: '15557972738@s.whatsapp.net', lid: '129592383774782user@lids.whatsapp.net' },
    sendMessage: async (jid, content) => { sent.push({ jid, content }); },
  };
  const logger = createLoggerMock();

  const handle = connectionHandler.handler(sock, logger, () => {}, () => {});
  await handle({ connection: 'open' });
  // A second open on the same socket must not resend the greeting
  await handle({ connection: 'open' });

  assert.equal(sent.length, 1);
  assert.equal(sent[0].jid, '129592383774782user@lids.whatsapp.net');
  assert.equal(sent[0].content.linkPreview, null);
  assert.match(sent[0].content.text, /Thank you for Using Nexos Bot/);
  assert.equal(logger.errors.length, 0);
});

test('self-DM falls back to normalized phone JID when LID is absent', async () => {
  const sent = [];
  const sock = {
    user: { id: '15557972738@s.whatsapp.net' },
    sendMessage: async (jid, content) => { sent.push({ jid, content }); },
  };
  const logger = createLoggerMock();

  const handle = connectionHandler.handler(sock, logger, () => {}, () => {});
  await handle({ connection: 'open' });

  assert.equal(sent.length, 1);
  assert.equal(sent[0].jid, 'user@s.whatsapp.net');
  assert.equal(logger.errors.length, 0);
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
  const logger = createLoggerMock();

  const handle = connectionHandler.handler(sock, logger, () => {}, () => {});
  await handle({ connection: 'open' });

  assert.equal(attempts, 2);
  assert.equal(logger.errors.length, 0);
});

test('self-DM warns when own WhatsApp ID is unavailable', async () => {
  const sock = {
    user: undefined,
    sendMessage: async () => { throw new Error('should not be called'); },
  };
  const logger = createLoggerMock();

  const handle = connectionHandler.handler(sock, logger, () => {}, () => {});
  await handle({ connection: 'open' });

  assert.equal(logger.warns.length, 1);
  assert.equal(logger.errors.length, 0);
});
