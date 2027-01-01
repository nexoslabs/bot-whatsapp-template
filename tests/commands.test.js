const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCommands } = require('../index');
const { createStore } = require('../store');

function makeSock() {
  const sent = [];
  const relayed = [];
  const relayOptions = [];
  return {
    sent,
    relayed,
    relayOptions,
    user: { id: 'bot@s.whatsapp.net' },
    sendMessage: async (_jid, content) => {
      sent.push(content);
      return { key: { id: `m${sent.length}`, remoteJid: _jid }, message: content };
    },
    relayMessage: async (_jid, content, opts) => {
      relayed.push(content);
      relayOptions.push(opts);
    },
  };
}

const commands = loadCommands();

test('all commands are loaded with name, description and execute', () => {
  for (const [name, cmd] of commands) {
    assert.equal(typeof cmd.execute, 'function', `${name}.execute`);
    assert.ok(cmd.description, `${name}.description`);
  }
  for (const expected of ['poll', 'video', 'audio', 'gif', 'ptv', 'viewonce', 'pdf', 'list', 'help']) {
    assert.ok(commands.has(expected), `missing command: ${expected}`);
  }
  for (const removed of ['form', 'payment', 'pollresults', 'buttons', 'event']) {
    assert.equal(commands.has(removed), false, `removed command still registered: ${removed}`);
  }
});

test('help lists available commands and supports details for one command', async () => {
  const sock = makeSock();
  await commands.get('help').execute(sock, 'u@s.whatsapp.net', [], { prefix: '>', commands });
  assert.ok(sock.sent[0].text.includes('>poll'));
  assert.ok(sock.sent[0].text.includes('>list'));
  assert.ok(!sock.sent[0].text.includes('>payment'));
  assert.ok(!sock.sent[0].text.includes('>form'));
  assert.ok(!sock.sent[0].text.includes('>buttons'));
  assert.ok(!sock.sent[0].text.includes('>event'));

  await commands.get('help').execute(sock, 'u@s.whatsapp.net', ['poll'], { prefix: '>', commands });
  assert.ok(sock.sent[1].text.includes('>poll'));
});

test('poll command parses multi-select options and rejects invalid polls', async () => {
  const sock = makeSock();
  const store = createStore();
  const ctx = { prefix: '>', store };
  await commands.get('poll').execute(sock, 'u@s.whatsapp.net', ['Lunch?', 'Pizza;', 'Sushi', '--select', '1'], ctx);
  assert.equal(sock.sent.length, 1);
  assert.equal(sock.sent[0].poll.selectableCount, 1);
  assert.equal(store.messages.size, 1);
  assert.ok(store.messages.findLatestPoll());

  await commands.get('poll').execute(sock, 'u@s.whatsapp.net', ['Bad?', 'OnlyOne;'], ctx);
  assert.ok(sock.sent[1].text.includes('at least two options'));
});

test('pdf command generates a valid offline PDF buffer', async () => {
  const sock = makeSock();
  const store = createStore();
  const pdfCmd = commands.get('pdf');
  const buf = pdfCmd.createSamplePdf('Hello PDF');
  assert.equal(buf.subarray(0, 8).toString(), '%PDF-1.4');
  assert.ok(buf.includes(Buffer.from('Hello PDF')));
  assert.ok(buf.includes(Buffer.from('%%EOF')));

  await pdfCmd.execute(sock, 'u@s.whatsapp.net', [], { store });
  assert.equal(store.messages.size, 1);
});

test('list command produces a list message with rowId fields and biz node', async () => {
  const sock = makeSock();
  await commands.get('list').execute(sock, 'u@s.whatsapp.net', [], { store: createStore() });
  assert.equal(sock.relayed.length, 1);
  const list = sock.relayed[0].listMessage;
  assert.equal(list.listType, 1);
  assert.equal(list.sections[0].rows[0].rowId, 'send_image');
  assert.equal(sock.relayOptions[0].additionalNodes[0].tag, 'biz');
});
