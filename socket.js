/**
 * Socket factory and configuration builder for Baileys.
 */
const {
  default: makeWASocket,
  Browsers,
  delay,
} = require("@whiskeysockets/baileys");
const pino = require("pino");
const defaultConfig = require("./utils");
const {
  formatPairingCode,
  sanitizePhoneNumber,
  withRetry,
  resolveColorize,
  colors: ANSI,
} = require("./utils");

const DEFAULT_BROWSER = ["NexosBot", "Opera GX", "120.0.5543.204"];

/**
 * Baileys sets creds.me when requesting a pairing code, BEFORE the device is
 * actually registered. Checking only creds.me treats an unfinished pairing as
 * a valid login, causing a login handshake with an unregistered device (500).
 * A real session has either `account` (QR / pair-success) or `registered: true`
 * (pairing-code completion).
 */
function isAuthenticated(state) {
  const creds = state?.creds;
  return Boolean(creds?.me && (creds?.account || creds?.registered));
}

/**
 * Clears leftover pairing-code credentials from an incomplete login so Baileys
 * performs a fresh registration handshake (QR or pairing code) on the next start.
 * Keeps identity keys intact, avoiding unnecessary device re-registration.
 * @returns {Promise<boolean>} true when credentials were sanitized
 */
async function sanitizeIncompleteAuth(state, saveCreds) {
  const creds = state?.creds;
  if (!creds || isAuthenticated(state)) return false;
  if (!creds.me && !creds.pairingCode) return false;

  delete creds.me;
  delete creds.pairingCode;
  creds.registered = false;
  if (typeof saveCreds === "function") await saveCreds();
  return true;
}

/**
 * Builds the options passed to makeWASocket.
 * @param {object} params
 * @param {object} params.state - Baileys authentication state
 * @param {object} params.store - store created by createStore()
 * @param {object} params.config - parsed bot.yml config
 */
function buildSocketConfig({ state, store, config = {} }) {
  const bot = config.bot || {};
  const sockCfg = bot.socket || {};

  return {
    version: undefined, // Filled in by the caller with fetchLatestBaileysVersion()
    auth: state,
    logger: pino({ level: "silent" }),
    browser: Browsers?.windows("NexosBot") || DEFAULT_BROWSER,
    printQRInTerminal: false,
    emitOwnEvents: true,
    markOnlineOnConnect: bot.online !== false,
    syncFullHistory: !!bot.history,
    shouldSyncHistoryMessage: () => !!bot.history,
    generateHighQualityLinkPreview: sockCfg.generateHighQualityLinkPreview !== false,
    linkPreviewImageThumbnailWidth: 192,
    fireInitQueries: true,
    connectTimeoutMs: sockCfg.connectTimeoutMs ?? 60_000,
    defaultQueryTimeoutMs: sockCfg.defaultQueryTimeoutMs ?? 60_000,
    keepAliveIntervalMs: sockCfg.keepAliveIntervalMs ?? 30_000,
    retryRequestDelayMs: sockCfg.retryRequestDelayMs ?? 250,
    maxMsgRetryCount: sockCfg.maxMsgRetryCount ?? 5,
    msgRetryCounterCache: store.msgRetryCounterCache,
    userDevicesCache: store.userDevicesCache,
    callOfferCache: store.callOfferCache,
    placeholderResendCache: store.placeholderResendCache,
    mediaCache: store.mediaCache,
    cachedGroupMetadata: async (jid) => store.groupMetadataCache.get(jid),
    getMessage: async (key) => store.messages.loadMessage(key),
  };
}

/**
 * Requests a pairing code, printing a formatted XXXX-XXXX code to the terminal.
 * @param {object} sock
 * @param {string} phoneNumber
 * @param {object} logger
 */
async function requestPairingCode(sock, phoneNumber, logger) {
  const cleanNumber = sanitizePhoneNumber(phoneNumber);
  if (!cleanNumber) {
    throw new Error("Pairing mode requires bot.auth.phoneNumber with country code (digits only).");
  }

  const code = await withRetry(() => sock.requestPairingCode(cleanNumber), {
    retries: 3,
    delayMs: 1500,
  });
  const formatted = formatPairingCode(code);
  logger.info("Pairing code generated", { phoneNumber: cleanNumber, code: formatted });
  const paint = (color, text) => {
    const useColor = resolveColorize(defaultConfig.logging?.colorize ?? "auto");
    return useColor ? `${color}${text}${ANSI.reset}` : text;
  };
  console.info(
    `\n🔑 ${paint(ANSI.bold + ANSI.cyan, `Pairing code: ${formatted}`)}\n` +
      `${paint(ANSI.dim, "   In WhatsApp: Linked Devices → Link a device → Pair with phone number")}\n`,
  );
  return formatted;
}

/**
 * Creates a socket, saves credentials, and optionally initiates pairing-code auth.
 * @param {object} params
 */
function createSocket({ state, saveCreds, store, config = {}, logger, version }) {
  const options = buildSocketConfig({ state, store, config });
  options.version = version || options.version;

  const sock = makeWASocket(options);
  sock.ev.on("creds.update", saveCreds);

  const authMode = (config.bot?.auth?.mode || "qr").toLowerCase();
  const authenticated = isAuthenticated(state);

  if (authMode === "pairing" && !authenticated) {
    let pairingRequested = false;
    const tryPair = async () => {
      if (pairingRequested || isAuthenticated(state)) return;
      pairingRequested = true;
      try {
        await delay(500);
        await requestPairingCode(sock, config.bot?.auth?.phoneNumber, logger);
      } catch (error) {
        pairingRequested = false; // allow retry on next connection update
        logger.error("Failed to request pairing code", { error: error.message });
      }
    };

    sock.ev.on("connection.update", ({ connection }) => {
      if (connection === "connecting") tryPair();
    });
    // Also kick off immediately in case the "connecting" event was already emitted
    tryPair();
  }

  return sock;
}

module.exports = {
  buildSocketConfig,
  createSocket,
  requestPairingCode,
  isAuthenticated,
  sanitizeIncompleteAuth,
  DEFAULT_BROWSER,
};
