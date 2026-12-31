/**
 * WhatsApp Bot Entry Point
 * Loads config, commands, events, manages the socket lifecycle, and starts the bot.
 */
const {
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
} = require("@whiskeysockets/baileys");
const fs = require("fs");
const path = require("path");
const pino = require("pino");

const {
  loadConfig,
  createLogger,
  withRetry,
  computeReconnectDelay,
  installUnhandledRejectionGuard,
  installLibsignalLogFilter,
} = require("./utils");
const { createStore } = require("./store");
const { createSocket, sanitizeIncompleteAuth, isAuthenticated } = require("./socket");

const config = loadConfig();

function createBaseLogger(cfg) {
  const level = cfg.logging?.level || "info";
  if (process.env.NODE_ENV === "test") return pino({ level: "silent" });
  try {
    // Only the message is emitted here; createLogger supplies the timestamp,
    // colored level badge and compact metadata, so no JSON `meta` blocks appear.
    return pino(
      { level, base: null },
      pino.transport({
        target: require.resolve("pino-pretty"),
        options: {
          colorize: false,
          hideObject: true,
          ignore: "pid,hostname,time,level",
        },
      }),
    );
  } catch {
    return pino({ level });
  }
}

const logger = createLogger(createBaseLogger(config), {
  minLevel: config.logging?.level || "info",
  colorize: config.logging?.colorize,
  logFile:
    process.env.NODE_ENV !== "test" && config.logging?.logToFile
      ? path.join(__dirname, "logs", "bot.log")
      : undefined,
});
const store = createStore({ cacheSize: config.bot?.socket?.cacheSize });

/** Loads all command modules from the commands directory. */
function loadCommands() {
  const commands = new Map();
  for (const file of fs.readdirSync(path.join(__dirname, "commands")).filter((f) => f.endsWith(".js"))) {
    const cmd = require(`./commands/${file}`);
    if (cmd.name && typeof cmd.execute === "function") {
      commands.set(cmd.name, cmd);
      for (const alias of cmd.aliases || []) commands.set(alias, cmd);
    }
  }
  return commands;
}

/** Loads all event handler modules from the events directory. */
function loadEventHandlers() {
  const handlers = [];
  for (const file of fs.readdirSync(path.join(__dirname, "events")).filter((f) => f.endsWith(".js"))) {
    const eventModule = require(`./events/${file}`);
    if (eventModule.eventName && typeof eventModule.handler === "function") {
      handlers.push(eventModule);
    }
  }
  return handlers;
}

const commands = loadCommands();
const eventHandlers = loadEventHandlers();

let sock = null;
let generation = 0;
let startPromise = null;
let stopped = false;
let reconnectAttempts = 0;
let badSessionStreak = 0;
let welcomeSent = false;
let freshLoginThisRun = false;

function scheduleReconnect(myGeneration) {
  if (stopped || myGeneration !== generation) return;
  const reconnectCfg = config.bot?.reconnect || {};
  const maxAttempts = reconnectCfg.maxAttempts ?? 10;
  reconnectAttempts += 1;

  if (maxAttempts > 0 && reconnectAttempts > maxAttempts) {
    logger.error("Max reconnect attempts reached. Stopping bot.", { attempts: reconnectAttempts });
    shutdown("MaxReconnectAttempts");
    return;
  }

  const delayMs = computeReconnectDelay(reconnectAttempts, reconnectCfg);
  logger.warn("Scheduling reconnect", { attempt: reconnectAttempts, delayMs });
  const timer = setTimeout(() => {
    if (!stopped && myGeneration === generation) startBot({ isReconnect: true });
  }, delayMs);
  timer.unref?.();
}

async function startBot(options = {}) {
  if (stopped) return;
  if (startPromise) return startPromise;

  startPromise = (async () => {
    const myGeneration = ++generation;
    const isCurrent = () => !stopped && myGeneration === generation;
    const authDir = path.resolve(__dirname, config.bot?.auth?.dir || "auth_info");
    const authMode = (config.bot?.auth?.mode || "qr").toLowerCase();

    try {
      freshLoginThisRun = false;
      // Close any previous socket before starting a new one; keep creds.update
      // listeners attached until end() settles so no pending creds write is lost.
      if (sock) {
        const previous = sock;
        sock = null;
        try {
          await previous.end();
        } catch (err) {
          logger.debug("Failed to close previous socket cleanly", { error: err.message });
        } finally {
          previous.ev.removeAllListeners();
        }
      }

      const { state, saveCreds } = await withRetry(() => useMultiFileAuthState(authDir), {
        retries: 3,
        delayMs: 1000,
      });
      if (await sanitizeIncompleteAuth(state, saveCreds)) {
        logger.warn("Cleared unfinished pairing credentials; starting fresh login");
      }
      if (!isAuthenticated(state)) freshLoginThisRun = true;
      const { version } = await withRetry(() => fetchLatestBaileysVersion(), {
        retries: 3,
        delayMs: 1000,
      });
      logger.info("Starting WhatsApp bot", {
        version: version.join("."),
        authMode,
        prefix: config.bot?.prefix || "!",
        attempts: reconnectAttempts,
      });

      const current = createSocket({ state, saveCreds, store, config, logger, version });
      sock = current;

      const context = {
        config,
        store,
        logger,
        commands,
        authDir,
        isReconnect: !!options.isReconnect,
        getReconnectAttempts: () => reconnectAttempts,
        setReconnectAttempts: (n) => { reconnectAttempts = n; },
        resetReconnectAttempts: () => { reconnectAttempts = 0; },
        getBadSessionStreak: () => badSessionStreak,
        setBadSessionStreak: (n) => { badSessionStreak = n; },
        consumeWelcome: () => {
          if (welcomeSent) return false;
          welcomeSent = true;
          return true;
        },
        restoreWelcome: () => { welcomeSent = false; },
        isFreshLogin: freshLoginThisRun,
        requestRestart: () => {
          if (isCurrent()) startBot({ isReconnect: true });
        },
        scheduleReconnect: () => scheduleReconnect(myGeneration),
        stop: () => { stopped = true; },
        exit: (reason) => shutdown(reason || "LifecycleEnded"),
        isCurrent,
      };

      for (const { eventName, handler } of eventHandlers) {
        if (eventName === "connection.update") {
          current.ev.on(eventName, handler(current, logger, saveCreds, context.requestRestart, context));
        } else if (eventName === "messages.upsert") {
          current.ev.on(eventName, handler(current, logger, commands, context));
        } else {
          current.ev.on(eventName, handler(current, logger, context));
        }
      }
    } catch (error) {
      logger.error("Failed to start bot", { error: error.message, stack: error.stack });
      scheduleReconnect(myGeneration);
    }
  })().finally(() => {
    startPromise = null;
  });

  return startPromise;
}

async function shutdown(signal = "SIGTERM") {
  if (stopped) return;
  stopped = true;
  logger.info("Shutting down WhatsApp bot", { signal });
  const current = sock;
  sock = null;
  if (current) {
    current.ev.removeAllListeners();
    try {
      await current.end();
    } catch (err) {
      logger.debug("Socket close error during shutdown", { error: err.message });
    }
  }
  if (require.main === module) {
    setTimeout(() => process.exit(0), 100).unref?.();
  }
}

if (require.main === module) {
  installUnhandledRejectionGuard(logger);
  installLibsignalLogFilter(logger);
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  startBot();
}

module.exports = {
  startBot,
  shutdown,
  loadCommands,
  loadEventHandlers,
  commands,
  eventHandlers,
  store,
  logger,
};
