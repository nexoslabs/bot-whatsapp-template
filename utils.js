/**
 * Utility functions for WhatsApp bot:
 * config loading, logging, retries, parsing and message helpers.
 */
const fs = require("fs");
const path = require("path");
const yaml = require("js-yaml");
const { Boom } = require("@hapi/boom");

const DEFAULT_CONFIG_PATH = path.join(__dirname, "bot.yml");

/**
 * Loads bot.yml (relative to the project root, not the current working directory)
 * and applies environment variable overrides for deployment platforms.
 * @param {string} [configPath]
 * @returns {object}
 */
function loadConfig(configPath = DEFAULT_CONFIG_PATH) {
  let config = {};
  try {
    config = yaml.load(fs.readFileSync(configPath, "utf8")) || {};
  } catch (e) {
    console.error("⚠️ Failed to load bot.yml:", e.message);
  }

  config.bot = config.bot || {};
  config.bot.auth = config.bot.auth || {};
  config.bot.reconnect = config.bot.reconnect || {};
  config.bot.socket = config.bot.socket || {};
  config.logging = config.logging || {};

  if (process.env.AUTH_MODE) config.bot.auth.mode = process.env.AUTH_MODE;
  if (process.env.PHONE_NUMBER) config.bot.auth.phoneNumber = process.env.PHONE_NUMBER;
  if (process.env.AUTH_DIR) config.bot.auth.dir = process.env.AUTH_DIR;
  if (process.env.BOT_PREFIX) config.bot.prefix = process.env.BOT_PREFIX;
  if (process.env.LOG_LEVEL) config.logging.level = process.env.LOG_LEVEL;
  if (process.env.LOG_COLORIZE) config.logging.colorize = process.env.LOG_COLORIZE;

  return config;
}

const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
  gray: "\x1b[90m",
};

const LEVEL_SYMBOLS = { error: "✖", warn: "▲", info: "●", debug: "›" };
const LEVEL_LABELS = { error: "ERROR", warn: "WARN", info: "INFO", debug: "DEBUG" };
const LEVEL_VALUES = { debug: 10, info: 20, warn: 30, error: 40 };
const LEVEL_COLORS = {
  error: ANSI.red,
  warn: ANSI.yellow,
  info: ANSI.green,
  debug: ANSI.gray,
};

function stripAnsi(value) {
  return String(value).replace(/\x1b\[[0-9;]*m/g, "");
}

function stringifyMetaValue(value) {
  if (Array.isArray(value)) {
    return value.length > 3 ? `[${value.length} items]` : value.map((v) => String(v)).join(",");
  }
  if (typeof value === "object") {
    if (Buffer.isBuffer(value)) return `<${value.length}B>`;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

/** Colorizes `[code]` and `- (action)` markers exactly once in a plain string. */
function colorizeMarkers(plain) {
  return plain.replace(/\[(\d{3}|\?)\]|- \((\w+)\)/g, (match, code) => {
    if (code !== undefined) {
      const color = code === "?" || Number(code) >= 500 ? ANSI.red : ANSI.yellow;
      return `${ANSI.bold}${color}${match}${ANSI.reset}`;
    }
    return `${ANSI.cyan}${match}${ANSI.reset}`;
  });
}

/**
 * Flattens a structured log payload into a compact single-line string,
 * with optional ANSI colors for [code], - (action), and trailing details.
 * Colors are applied in a single pass over plain text so ANSI codes never nest.
 */
function formatLogMessage(message, meta, { level = "info", colorize = false } = {}) {
  let text = message === undefined || message === null ? "" : String(message);
  const paint = (color, value) => (colorize && color ? `${color}${value}${ANSI.reset}` : value);
  const details = [];

  if (meta instanceof Error) {
    details.push(meta.message);
  } else if (meta && typeof meta === "object") {
    if (typeof meta.code === "number" || meta.reason || meta.action) {
      const prefix = [
        typeof meta.code === "number" && !text.includes(`[${meta.code}]`) ? `[${meta.code}]` : "",
        meta.reason ? String(meta.reason) : "",
        meta.action ? `- (${meta.action})` : "",
      ].filter(Boolean).join(" ");
      if (prefix) {
        text = text ? `${text} ${prefix}` : prefix;
      }
    }

    for (const [key, value] of Object.entries(meta)) {
      if (["code", "reason", "action", "stack", "meta"].includes(key)) continue;
      if (value === undefined || value === null) continue;
      if (key === "error") {
        details.push(value instanceof Error ? value.message : String(value));
      } else if (key === "in" || key === "after") {
        details.push(String(value));
      } else {
        details.push(`${key}=${stringifyMetaValue(value)}`);
      }
    }
  } else if (meta !== undefined && meta !== null && meta !== "") {
    details.push(String(meta));
  }

  const extra = details.join(" ");
  const body = extra
    ? text.includes(" · ") ? `${text} ${extra}` : `${text}${text ? " · " : ""}${extra}`
    : text;

  let rendered = body;
  if (colorize) {
    const sep = body.indexOf(" · ");
    if (sep === -1) {
      rendered = colorizeMarkers(body);
    } else {
      // Dim the entire trailing details section once, without nesting ANSI inside it.
      rendered = `${colorizeMarkers(body.slice(0, sep))}${ANSI.dim}${body.slice(sep)}${ANSI.reset}`;
    }
  }

  const time = new Date().toLocaleTimeString("en-GB", { hour12: false });
  const symbol = LEVEL_SYMBOLS[level] || "•";
  const label = (LEVEL_LABELS[level] || String(level).toUpperCase()).padEnd(5);
  const badge = paint(LEVEL_COLORS[level], `${symbol} ${label}`);
  const stamp = paint(ANSI.dim, `[${time}]`);
  return `${stamp} ${badge} ${rendered}`;
}

/** True only when stdout is a real ANSI-capable terminal and colors aren't disabled. */
function supportsAnsiColor() {
  if (process.env.NO_COLOR || process.env.TERM === "dumb") return false;
  const force = process.env.FORCE_COLOR;
  if (force !== undefined && force !== "" && force !== "0" && force !== "false") return true;
  return process.stdout.isTTY === true;
}

/**
 * Resolves `auto` / boolean color settings. Non-TTY output never receives raw
 * escape sequences under `auto`, so captured/piped logs stay clean and readable.
 */
function resolveColorize(setting) {
  if (setting === true || setting === "true") return true;
  if (setting === false || setting === "false") return false;
  return supportsAnsiColor();
}

/**
 * Creates a concise, colored logger wrapper compatible with pino-style base loggers.
 * Metadata is flattened into a single readable line instead of JSON `meta` blocks.
 * @param {{ info: Function, warn: Function, error: Function, debug: Function }} baseLogger
 * @param {{ colorize?: boolean|string, logFile?: string, minLevel?: string }} [options]
 */
function createLogger(baseLogger, options = {}) {
  const colorize = resolveColorize(options.colorize ?? "auto");
  const logFile = options.logFile;
  const minLevel = LEVEL_VALUES[options.minLevel || "info"] ?? 20;

  const write = (level, message, meta) => {
    if ((LEVEL_VALUES[level] ?? 20) < minLevel) return;
    const line = formatLogMessage(message, meta, { level, colorize });
    if (baseLogger && typeof baseLogger[level] === "function") {
      baseLogger[level](line);
    } else {
      const output = level === "error" ? console.error : level === "warn" ? console.warn : console.info;
      output(line);
    }
    if (logFile) {
      try {
        fs.appendFileSync(logFile, `${stripAnsi(line)}\n`);
      } catch {
        // Ignore file logging failures; console output remains available.
      }
    }
  };

  return {
    error: (message, meta) => write("error", message, meta),
    warn: (message, meta) => write("warn", message, meta),
    info: (message, meta) => write("info", message, meta),
    debug: (message, meta) => write("debug", message, meta),
  };
}

async function withRetry(operation, options = {}) {
  const retries = options.retries ?? 3;
  const delayMs = options.delayMs ?? 500;
  let lastError;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt >= retries) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw lastError;
}

/**
 * Extracts a numeric disconnect/status code from a Baileys/Boom error.
 * @param {*} error
 * @returns {number|undefined}
 */
function getErrorCode(error) {
  if (!error) return undefined;
  if (typeof error === "number") return error;
  if (typeof error.output?.statusCode === "number") return error.output.statusCode;
  if (typeof error.statusCode === "number") return error.statusCode;
  if (typeof error.code === "number") return error.code;
  try {
    return new Boom(error)?.output?.statusCode;
  } catch {
    return undefined;
  }
}

/**
 * Strips formatting characters from a phone number for requestPairingCode.
 * @param {string} phoneNumber
 * @returns {string}
 */
function sanitizePhoneNumber(phoneNumber) {
  if (!phoneNumber) return "";
  return String(phoneNumber).replace(/[^\d]/g, "").replace(/^00/, "");
}

/**
 * Formats a pairing code as XXXX-XXXX (or groups of 4 for longer codes).
 * @param {string} code
 * @returns {string}
 */
function formatPairingCode(code) {
  const clean = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return clean.replace(/(.{4})/g, "$1-").replace(/-$/, "");
}

/**
 * Parses command arguments into positional values and --flags.
 * Supports "--name value", "--name=value" and boolean "--flag".
 * @param {string[]} args
 */
function parseCommandArgs(args = []) {
  const positional = [];
  const options = {};

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg.startsWith("--")) {
      const [rawKey, inlineValue] = arg.slice(2).split(/=(.*)/s);
      const key = rawKey.trim();
      if (!key) continue;
      if (inlineValue !== undefined) {
        options[key] = inlineValue;
      } else if (args[i + 1] && !args[i + 1].startsWith("--")) {
        options[key] = args[++i];
      } else {
        options[key] = true;
      }
    } else {
      positional.push(arg);
    }
  }

  return { positional, options };
}

/**
 * Extracts text/caption or interactive reply text from a WhatsApp message.
 * @param {object} msg - WAMessage
 * @returns {string|undefined}
 */
function extractMessageText(msg) {
  const m = msg?.message;
  if (!m) return undefined;
  const content = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message || m;

  return (
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    content.documentMessage?.caption ||
    content.buttonsMessage?.contentText ||
    content.buttonsMessage?.text ||
    content.listMessage?.description ||
    content.interactiveMessage?.body?.text ||
    content.templateMessage?.hydratedTemplate?.hydratedContentText ||
    content.buttonReply?.displayText ||
    undefined
  );
}

/**
 * Exponential backoff with ±20% jitter for reconnection delays.
 * @param {number} attempt - 1-based consecutive failure count
 */
function computeReconnectDelay(attempt, options = {}) {
  const base = options.baseDelayMs ?? 2000;
  const max = options.maxDelayMs ?? 60000;
  const exp = Math.min(max, base * 2 ** Math.max(0, attempt - 1));
  return Math.round(exp * (0.8 + Math.random() * 0.4));
}

/* -------------------------------------------------------------------------- */
/* Process-level guards for Baileys/libsignal background failures              */
/* -------------------------------------------------------------------------- */

const BAILEYS_BACKGROUND_PATTERN =
  /sendRetryRequest|assertSessions|messages-recv\.js|MessageCounterError|No matching sessions found for message/;
const LIBSIGNAL_DECRYPT_NOISE =
  /^Failed to decrypt message with any known session\.\.\.|^Session error:MessageCounterError:/;
const LIBSIGNAL_SESSION_NOISE = /^(Closing session|Removing old closed session)$/;

/**
 * Detects Baileys/libsignal errors caused by LID/PN session addresses that are
 * not established yet (common right after a fresh QR login).
 * @param {*} err
 */
function isSessionNotReadyError(err) {
  const code = typeof err?.data === "number" ? err.data : getErrorCode(err);
  const message = String(err?.message || err || "");
  return code === 400 ||
    /\bbad-request\b|\bno sessions?\b|session.*(not found|unavailable|missing)|not registered|unpaired/i.test(message);
}

/** @param {*} reason @returns {'baileys-background'|'unknown'} */
function classifyUnhandledRejection(reason) {
  const message = reason?.message || String(reason ?? "");
  const stack = reason?.stack || "";
  return BAILEYS_BACKGROUND_PATTERN.test(`${message}\n${stack}`)
    ? "baileys-background"
    : "unknown";
}

/** Logs an unhandled rejection without terminating the process. */
function handleUnhandledRejection(reason, logger) {
  const kind = classifyUnhandledRejection(reason);
  const error = reason instanceof Error ? reason : new Error(String(reason));
  // Baileys stores the WhatsApp error code (e.g. 400) in Boom `data`, while
  // `output.statusCode` is Boom's HTTP fallback (500).
  const code = typeof reason?.data === "number" ? reason.data : getErrorCode(reason);
  const meta = code === undefined ? { error: error.message } : { error: error.message, code };

  if (kind === "baileys-background") {
    logger.warn("Ignored Baileys background socket failure", meta);
  } else {
    logger.error("Unhandled promise rejection", { ...meta, stack: error.stack });
  }
  return kind;
}

let rejectionGuardInstalled = false;
const filteredTargets = new WeakSet();

/** Registers a single unhandledRejection guard and suppresses late-handling warnings. */
function installUnhandledRejectionGuard(logger) {
  if (rejectionGuardInstalled) return;
  rejectionGuardInstalled = true;
  process.on("unhandledRejection", (reason) => handleUnhandledRejection(reason, logger));
  process.on("rejectionHandled", () => {});
}

/** Routes libsignal's raw console diagnostics to debug logging. */
function installLibsignalLogFilter(logger, target = console) {
  if (filteredTargets.has(target)) return;
  filteredTargets.add(target);

  const originalError = target.error.bind(target);
  target.error = (...args) => {
    if (LIBSIGNAL_DECRYPT_NOISE.test(String(args[0] ?? ""))) {
      logger.debug?.("Stale Signal session decrypt skipped");
      return;
    }
    return originalError(...args);
  };

  const originalInfo = target.info.bind(target);
  target.info = (...args) => {
    if (LIBSIGNAL_SESSION_NOISE.test(String(args[0] ?? ""))) {
      logger.debug?.("Signal session closed");
      return;
    }
    return originalInfo(...args);
  };
}

const config = loadConfig();

module.exports = {
  ...config,
  loadConfig,
  createLogger,
  formatLogMessage,
  stripAnsi,
  supportsAnsiColor,
  resolveColorize,
  colors: ANSI,
  withRetry,
  getErrorCode,
  isSessionNotReadyError,
  classifyUnhandledRejection,
  handleUnhandledRejection,
  installUnhandledRejectionGuard,
  installLibsignalLogFilter,
  sanitizePhoneNumber,
  formatPairingCode,
  parseCommandArgs,
  extractMessageText,
  computeReconnectDelay,
};
