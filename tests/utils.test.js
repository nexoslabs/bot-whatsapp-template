const test = require('node:test');
const assert = require('node:assert/strict');
const { Boom } = require('@hapi/boom');
const {
  sanitizePhoneNumber,
  formatPairingCode,
  parseCommandArgs,
  getErrorCode,
  computeReconnectDelay,
  extractMessageText,
  loadConfig,
  formatLogMessage,
  resolveColorize,
  stripAnsi,
  createLogger,
  classifyUnhandledRejection,
  handleUnhandledRejection,
  installUnhandledRejectionGuard,
  installLibsignalLogFilter,
} = require('../utils');

test('sanitizePhoneNumber strips formatting and international 00 prefix', () => {
  assert.equal(sanitizePhoneNumber('+55 (11) 99999-9999'), '5511999999999');
  assert.equal(sanitizePhoneNumber('005511999999999'), '5511999999999');
  assert.equal(sanitizePhoneNumber(''), '');
});

test('formatPairingCode groups characters in blocks of 4', () => {
  assert.equal(formatPairingCode('abcd1234'), 'ABCD-1234');
  assert.equal(formatPairingCode('ABCD-EFGH'), 'ABCD-EFGH');
});

test('parseCommandArgs extracts flags and positional values', () => {
  const { positional, options } = parseCommandArgs(['Hello?', 'A;', 'B', '--select', '2', '--announcement', '--amount=49.90']);
  assert.deepEqual(positional, ['Hello?', 'A;', 'B']);
  assert.equal(options.select, '2');
  assert.equal(options.announcement, true);
  assert.equal(options.amount, '49.90');
});

test('getErrorCode resolves Boom-style errors', () => {
  assert.equal(getErrorCode({ output: { statusCode: 401 } }), 401);
  assert.equal(getErrorCode({ statusCode: 515 }), 515);
  assert.equal(getErrorCode(440), 440);
  assert.equal(getErrorCode(undefined), undefined);
});

test('computeReconnectDelay honors base/max bounds', () => {
  const delay = computeReconnectDelay(20, { baseDelayMs: 1000, maxDelayMs: 5000 });
  assert.ok(delay >= 4000 && delay <= 6000);
});

test('extractMessageText supports captions and interactive replies', () => {
  assert.equal(extractMessageText({ message: { conversation: 'hello' } }), 'hello');
  assert.equal(extractMessageText({ message: { imageMessage: { caption: '>image' } } }), '>image');
  assert.equal(extractMessageText({ message: { interactiveMessage: { body: { text: '>hi' } } } }), '>hi');
  assert.equal(extractMessageText({ message: { viewOnceMessage: { message: { videoMessage: { caption: '>ptv' } } } } }), '>ptv');
});

test('loadConfig applies environment overrides', () => {
  const previous = process.env.AUTH_MODE;
  process.env.AUTH_MODE = 'pairing';
  try {
    const cfg = loadConfig();
    assert.equal(cfg.bot.auth.mode, 'pairing');
    assert.equal(cfg.bot.prefix, '>');
  } finally {
    if (previous === undefined) delete process.env.AUTH_MODE;
    else process.env.AUTH_MODE = previous;
  }
});

test('formatLogMessage produces compact single-line logs without JSON meta', () => {
  const line = formatLogMessage('[500] Bad session / invalid auth state - (reconnect)', undefined, {
    level: 'warn',
    colorize: false,
  });
  assert.match(line, /^\[\d{2}:\d{2}:\d{2}\] ▲ WARN  \[500\] Bad session \/ invalid auth state - \(reconnect\)$/);
  assert.ok(!line.includes('meta'));

  const withMeta = formatLogMessage('Connected to WhatsApp', { user: 'bot@s.whatsapp.net' }, {
    level: 'info',
    colorize: false,
  });
  assert.match(withMeta, /Connected to WhatsApp · user=bot@s\.whatsapp\.net$/);

  const structured = formatLogMessage('Connection closed', { code: 515, reason: 'Restart required', action: 'reconnect' }, {
    level: 'warn',
    colorize: false,
  });
  assert.match(structured, /\[515\] Restart required - \(reconnect\)$/);
});

test('createLogger colorizes output and strips ANSI for files', () => {
  const captured = [];
  const base = { info: (line) => captured.push(line) };
  const logger = createLogger(base, { colorize: true, logFile: undefined });
  logger.info('[500] Bad session - (reset)', { attempt: 3 });

  assert.equal(captured.length, 1);
  assert.match(captured[0], /\x1b\[/);
  const plain = stripAnsi(captured[0]);
  assert.match(plain, /● INFO  \[500\] Bad session - \(reset\) · attempt=3$/);
  assert.ok(!plain.includes('meta'));
  // Colors must not be nested/repeated around the same marker.
  assert.equal((captured[0].match(/\x1b\[1m/g) || []).length, 1);
  assert.equal((captured[0].match(/\x1b\[2m/g) || []).length, 2);
});

test('formatLogMessage formats [code] and dim details without double ANSI codes', () => {
  const line = formatLogMessage('Ignored Baileys background socket failure', { code: 400, error: 'bad-request' }, {
    level: 'warn',
    colorize: true,
  });
  assert.ok(line.includes('\x1b['));
  assert.equal((line.match(/\x1b\[1m\x1b\[33m/g) || []).length, 1);
  assert.equal((line.match(/\x1b\[2m/g) || []).length, 2);
  assert.match(stripAnsi(line), /▲ WARN  Ignored Baileys background socket failure \[400\] · bad-request$/);
});

test('auto color emits clean symbol logs without raw ANSI escapes when not a TTY', () => {
  const previous = {
    force: process.env.FORCE_COLOR,
    noColor: process.env.NO_COLOR,
    term: process.env.TERM,
    isTTY: process.stdout.isTTY,
  };
  try {
    delete process.env.FORCE_COLOR;
    delete process.env.NO_COLOR;
    delete process.env.TERM;
    process.stdout.isTTY = false;
    assert.equal(resolveColorize('auto'), false);

    const captured = [];
    const logger = createLogger(
      { info: (line) => captured.push(line), warn: (line) => captured.push(line) },
      { colorize: 'auto' }
    );
    logger.info('Received command', { from: '129592383774782@lid', cmdName: 'list' });
    logger.warn('[440] Connection replaced by another session', { action: 'stop' });

    assert.equal(captured.length, 2);
    assert.ok(!captured[0].includes('\x1b['));
    assert.ok(!captured[1].includes('\x1b['));
    assert.match(captured[0], /● INFO  Received command · from=129592383774782@lid cmdName=list$/);
    assert.match(captured[1], /▲ WARN  \[440\] Connection replaced by another session - \(stop\)$/);

    process.stdout.isTTY = true;
    assert.equal(resolveColorize('auto'), true);
    process.env.NO_COLOR = '1';
    assert.equal(resolveColorize('auto'), false);
    process.env.FORCE_COLOR = '1';
    assert.equal(resolveColorize('auto'), false);
    delete process.env.NO_COLOR;
    assert.equal(resolveColorize('auto'), true);
    assert.equal(resolveColorize(loadConfig().logging.colorize), false);
  } finally {
    if (previous.force === undefined) delete process.env.FORCE_COLOR;
    else process.env.FORCE_COLOR = previous.force;
    if (previous.noColor === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = previous.noColor;
    if (previous.term === undefined) delete process.env.TERM;
    else process.env.TERM = previous.term;
    process.stdout.isTTY = previous.isTTY;
  }
});

function capturingLogger() {
  const lines = { info: [], warn: [], error: [], debug: [] };
  return {
    lines,
    ...Object.fromEntries(Object.keys(lines).map((k) => [k, (msg, meta) => lines[k].push({ msg, meta })])),
  };
}

function makeRetryRequestError() {
  const error = new Boom('bad-request', { data: 400 });
  error.stack = [
    'Error: bad-request',
    '    at assertNodeErrorFree (node_modules/@whiskeysockets/baileys/lib/WABinary/generic-utils.js:46:15)',
    '    at query (node_modules/@whiskeysockets/baileys/lib/Socket/socket.js:140:13)',
    '    at async assertSessions (node_modules/@whiskeysockets/baileys/lib/Socket/messages-send.js:176:28)',
    '    at async sendPeerDataOperationMessage (node_modules/@whiskeysockets/baileys/lib/Socket/messages-send.js:211:23)',
    '    at async sendRetryRequest (node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js:100:27)',
    '    at async node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js:661:33',
  ].join('\n');
  return error;
}

test('classifyUnhandledRejection recognizes Baileys fire-and-forget retry failures', () => {
  assert.equal(classifyUnhandledRejection(makeRetryRequestError()), 'baileys-background');
  assert.equal(classifyUnhandledRejection(new Error('MessageCounterError: Key used already or never filled')), 'baileys-background');
  assert.equal(classifyUnhandledRejection(new Error('unrelated failure')), 'unknown');
});

test('handleUnhandledRejection logs Baileys background failures as warnings and keeps running', () => {
  const logger = capturingLogger();
  const kind = handleUnhandledRejection(makeRetryRequestError(), logger);

  assert.equal(kind, 'baileys-background');
  assert.equal(logger.lines.warn.length, 1);
  assert.equal(logger.lines.warn[0].msg, 'Ignored Baileys background socket failure');
  assert.equal(logger.lines.warn[0].meta.error, 'bad-request');
  assert.equal(logger.lines.warn[0].meta.code, 400);
  assert.equal(logger.lines.error.length, 0);
});

test('handleUnhandledRejection logs unexpected rejections as errors', () => {
  const logger = capturingLogger();
  const kind = handleUnhandledRejection(new Error('boom'), logger);

  assert.equal(kind, 'unknown');
  assert.equal(logger.lines.error.length, 1);
  assert.equal(logger.lines.error[0].msg, 'Unhandled promise rejection');
  assert.equal(logger.lines.warn.length, 0);
});

test('installUnhandledRejectionGuard registers one unhandledRejection and one rejectionHandled listener', () => {
  const beforeRejections = process.listenerCount('unhandledRejection');
  const beforeHandled = process.listenerCount('rejectionHandled');
  const logger = capturingLogger();
  installUnhandledRejectionGuard(logger);
  installUnhandledRejectionGuard(logger);

  assert.equal(process.listenerCount('unhandledRejection'), beforeRejections + 1);
  assert.equal(process.listenerCount('rejectionHandled'), beforeHandled + 1);
  process.off('unhandledRejection', process.listeners('unhandledRejection').at(-1));
  process.off('rejectionHandled', process.listeners('rejectionHandled').at(-1));
});

test('installLibsignalLogFilter routes raw decrypt diagnostics to debug only', () => {
  const debug = [];
  const passthrough = [];
  const target = {
    error: (msg) => passthrough.push(`error:${msg}`),
    info: (msg) => passthrough.push(`info:${msg}`),
  };
  const logger = {
    debug(msg) { debug.push(msg); },
    error() {},
    warn() {},
  };

  installLibsignalLogFilter(logger, target);
  installLibsignalLogFilter(logger, target);
  target.error('Failed to decrypt message with any known session...');
  target.error('Session error:MessageCounterError: Key used already or never filled');
  target.info('Closing session');
  target.info('Removing old closed session');
  target.error('real error');
  target.info('real info');

  assert.deepEqual(debug, [
    'Stale Signal session decrypt skipped',
    'Stale Signal session decrypt skipped',
    'Signal session closed',
    'Signal session closed',
  ]);
  assert.deepEqual(passthrough, ['error:real error', 'info:real info']);
});
