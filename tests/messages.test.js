const test = require('node:test');
const assert = require('node:assert/strict');
const messages = require('../messages');
const { createStore } = require('../store');

const sampleMedia = { url: 'https://example.com/file' };

test('media builders produce correct Baileys high-level content', () => {
  assert.equal(messages.buildImage(sampleMedia, { caption: 'hi' }).caption, 'hi');
  assert.equal(messages.buildVideo(sampleMedia).mimetype, 'video/mp4');
  assert.equal(messages.buildGif(sampleMedia).gifPlayback, true);
  assert.equal(messages.buildGif(sampleMedia).mimetype, 'video/mp4');
  assert.equal(messages.buildVideoNote(sampleMedia).ptv, true);
  assert.deepEqual(messages.buildViewOnce('image', sampleMedia), { image: sampleMedia, viewOnce: true });
  assert.throws(() => messages.buildViewOnce('audio', sampleMedia), /image.*video/);
  assert.equal(messages.buildPdf(sampleMedia).mimetype, 'application/pdf');
  assert.equal(messages.buildPdf(sampleMedia).fileName, 'document.pdf');
  assert.equal(messages.buildVoiceNote(sampleMedia).ptt, true);
  assert.equal(messages.buildSticker(sampleMedia, { isAnimated: true }).isAnimated, true);
});

test('buildPoll validates options and generates a 32-byte secret', () => {
  const poll = messages.buildPoll({ name: 'Lunch?', values: ['Pizza', 'Sushi'], selectableCount: 1 });
  assert.equal(poll.poll.name, 'Lunch?');
  assert.equal(poll.poll.selectableCount, 1);
  assert.equal(poll.poll.messageSecret.length, 32);
  assert.throws(() => messages.buildPoll({ name: 'Q', values: ['Only one'] }), /2 and 12/);
  assert.throws(() => messages.buildPoll({ name: 'Q', values: ['A', 'A'] }), /unique/);
  assert.throws(() => messages.buildPoll({ name: 'Q', values: ['A', 'B'], selectableCount: 3 }), /selectableCount/);
});

test('buildEvent converts dates to Unix seconds and validates order', () => {
  const event = messages.buildEvent({
    name: 'Standup',
    startTime: new Date('2026-01-01T10:00:00Z'),
    endTime: new Date('2026-01-01T11:00:00Z'),
  });
  assert.equal(event.eventMessage.startTime, Math.floor(Date.parse('2026-01-01T10:00:00Z') / 1000));
  assert.equal(event.eventMessage.endTime, event.eventMessage.startTime + 3600);
  assert.throws(() => messages.buildEvent({
    name: 'Bad',
    startTime: '2026-01-01T12:00:00Z',
    endTime: '2026-01-01T11:00:00Z',
  }), /after startTime/);
});

test('interactive, buttons, list and form builders produce raw proto content', () => {
  const interactive = messages.buildInteractive({ title: 'Menu', body: 'Pick', buttons: [{ name: 'quick_reply', buttonParamsJson: '{}' }] });
  assert.ok(messages.isRawProtoContent(interactive));
  assert.equal(interactive.interactiveMessage.header.title, 'Menu');
  assert.equal(interactive.interactiveMessage.body.text, 'Pick');
  assert.equal(interactive.interactiveMessage.nativeFlowMessage.buttons.length, 1);

  const buttons = messages.buildButtons({ text: 'Choose', buttons: [{ id: 'yes', displayText: 'Yes' }] });
  const button = JSON.parse(buttons.interactiveMessage.nativeFlowMessage.buttons[0].buttonParamsJson);
  assert.equal(buttons.interactiveMessage.nativeFlowMessage.buttons[0].name, 'quick_reply');
  assert.equal(button.id, 'yes');
  assert.equal(button.display_text, 'Yes');

  const list = messages.buildList({ title: 'Menu', sections: [{ title: 'A', rows: [{ title: 'Row 1' }] }] });
  assert.equal(list.listMessage.listType, 1);
  assert.equal(list.listMessage.sections[0].rows[0].rowId, 'row_1');

  const form = messages.buildForm({ title: 'Signup', fields: [{ name: 'email', label: 'Email' }] });
  assert.ok(form.interactiveMessage.body.text.includes('1. Email'));

  const flowForm = messages.buildForm({
    title: 'Signup',
    fields: [{ name: 'email', label: 'Email' }],
    flowId: 'flow-123',
  });
  const params = JSON.parse(flowForm.interactiveMessage.nativeFlowMessage.buttons[0].buttonParamsJson);
  assert.equal(params.flow_id, 'flow-123');
});

test('payment builders cover Pix, Boleto, combined buttons and WhatsApp Pay', () => {
  const pix = messages.buildPixPayment({ pixKey: 'key@example.com', amount: 25.5 });
  const pixButtons = JSON.parse(pix.interactiveMessage.nativeFlowMessage.buttons[0].buttonParamsJson);
  assert.ok(pixButtons.copy_text);
  assert.ok(pix.interactiveMessage.body.text.includes('25.50'));

  const boleto = messages.buildBoletoPayment({ digitableLine: '12345', url: 'https://example.com/bol' });
  assert.equal(boleto.interactiveMessage.nativeFlowMessage.buttons.length, 2);

  const combined = messages.buildPaymentButtons({ pix: { pixKey: 'abc' }, boleto: { url: 'https://example.com/bol' }, paymentLink: 'https://example.com/pay' });
  assert.equal(combined.interactiveMessage.nativeFlowMessage.buttons.length, 3);

  const request = messages.buildPaymentRequest({ amount: 49.9, currency: 'BRL', note: 'Order #1' });
  assert.equal(request.requestPaymentMessage.amount1000, 49900);
  assert.equal(request.requestPaymentMessage.noteMessage.conversation, 'Order #1');
  assert.equal(messages.buildPaymentInvite({ serviceType: 1 }).paymentInviteMessage.serviceType, 1);
});

test('sendContent routes high-level and raw proto content correctly', async () => {
  const calls = { sendMessage: [], relayMessage: [] };
  const sock = {
    user: { id: 'bot@s.whatsapp.net' },
    sendMessage: async (jid, content) => {
      calls.sendMessage.push({ jid, content });
      return { key: { id: 'msg1', remoteJid: jid } };
    },
    relayMessage: async (jid, content) => {
      calls.relayMessage.push({ jid, content });
    },
  };
  const store = createStore();

  await messages.sendContent(sock, 'u@s.whatsapp.net', messages.buildImage(sampleMedia), { store });
  assert.equal(calls.sendMessage.length, 1);
  assert.equal(store.messages.size, 1);

  const event = messages.buildEvent({ name: 'Party', startTime: '2026-01-01T10:00:00Z' });
  await messages.sendContent(sock, 'u@s.whatsapp.net', event, { store });
  assert.equal(calls.relayMessage.length, 1);
  assert.ok(calls.relayMessage[0].content.eventMessage);
  assert.equal(store.messages.size, 2);
});

test('sendRawMessage wraps interactive messages and sends binary biz/bot nodes', async () => {
  const relayCalls = [];
  const sock = {
    user: { id: 'bot@s.whatsapp.net' },
    relayMessage: async (jid, content, opts) => relayCalls.push({ jid, content, opts }),
  };
  const interactive = messages.buildInteractive({
    title: 'Menu',
    body: 'Pick',
    buttons: [{ name: 'url', buttonParamsJson: JSON.stringify({ display_text: 'Docs', link: 'https://example.com' }) }],
  });
  const full = await messages.sendRawMessage(sock, 'u@s.whatsapp.net', interactive);
  assert.ok(full.message.viewOnceMessage.message.interactiveMessage);
  assert.ok(full.message.viewOnceMessage.message.messageContextInfo.deviceListMetadata);
  const button = full.message.viewOnceMessage.message.interactiveMessage.nativeFlowMessage.buttons[0];
  assert.equal(button.name, 'cta_url');
  assert.equal(JSON.parse(button.buttonParamsJson).url, 'https://example.com');
  assert.deepEqual(relayCalls[0].opts.additionalNodes.map((n) => n.tag), ['biz', 'bot']);

  const list = messages.buildList({ title: 'Menu', sections: [{ title: 'A', rows: [{ title: 'Row' }] }] });
  await messages.sendRawMessage(sock, 'group@g.us', list);
  assert.deepEqual(relayCalls[1].opts.additionalNodes.map((n) => n.tag), ['biz']);
});

test('formatPollResults renders vote counts and optional voters', () => {
  const results = [
    { name: 'Pizza', voters: ['a@s.whatsapp.net'] },
    { name: 'Sushi', voters: [] },
  ];
  assert.equal(messages.formatPollResults(results), '• Pizza: 1\n• Sushi: 0');
  assert.ok(messages.formatPollResults(results, true).includes('a@s.whatsapp.net'));
});
