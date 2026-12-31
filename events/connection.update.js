// Event Handler: connection.update
// Description: Handles QR / pairing-code login, connection lifecycle, disconnect
// classification, exponential-backoff reconnects and graceful stopping.

const fs = require("fs");
const QRCode = require("qrcode");
const { DisconnectReason, delay, jidNormalizedUser } = require("@whiskeysockets/baileys");
const defaultConfig = require("../utils");
const { getErrorCode, computeReconnectDelay, withRetry, isSessionNotReadyError } = require("../utils");

/** Fresh QR logins receive creds.me.lid via creds.update shortly after open. */
const LID_WAIT_MS = 3000;
const WELCOME_RETRY_AFTER_MS = 5000;

/**
 * Resolves the JID used for the welcome self-DM. On LID-migrated accounts
 * (Baileys 6.7.24), creds.me.lid is the active address; using the
 * device-qualified phone JID (creds.me.id) makes assertSessions request a
 * phone-number session and fail with `bad-request` (400).
 * @param {object|string|undefined} user - sock.user (creds.me)
 */
function resolveSelfJid(user) {
  const raw = user?.lid || user?.id || user?.jid || (typeof user === "string" ? user : undefined);
  if (!raw) return undefined;
  return jidNormalizedUser(raw) || undefined;
}

/**
 * Maps a Baileys disconnect code to the appropriate recovery action.
 * @param {number|undefined} code
 * @returns {{ action: 'stop'|'reset'|'reconnect', reason: string }}
 */
function classifyDisconnect(code) {
  switch (code) {
    case DisconnectReason.loggedOut:
      return { action: "stop", reason: "Logged out by phone" };
    case DisconnectReason.connectionReplaced:
      return { action: "stop", reason: "Connection replaced by another session" };
    // Baileys uses 500 as the fallback for stream errors without an explicit
    // code (and for CB:failure without a reason), including server-requested
    // restarts right after login. Never wipe valid auth on the first 500.
    case DisconnectReason.badSession:
      return { action: "reconnect", reason: "Bad session / invalid auth state" };
    case DisconnectReason.multideviceMismatch:
      return { action: "reset", reason: "Multi-device mismatch" };
    case DisconnectReason.restartRequired:
      return { action: "reconnect", reason: "Server requested restart" };
    case DisconnectReason.connectionLost:
      return { action: "reconnect", reason: "Connection lost" };
    case DisconnectReason.connectionClosed:
      return { action: "reconnect", reason: "Connection closed" };
    case DisconnectReason.timedOut:
      return { action: "reconnect", reason: "Connection timed out" };
    case DisconnectReason.unavailableService:
      return { action: "reconnect", reason: "Service temporarily unavailable" };
    case DisconnectReason.forbidden:
      return { action: "reconnect", reason: "Forbidden by server" };
    default:
      return { action: "reconnect", reason: "Unknown disconnect" };
  }
}

function clearAuthDir(authDir, logger) {
  if (!authDir || !fs.existsSync(authDir)) return;
  try {
    fs.rmSync(authDir, { recursive: true, force: true });
    logger.warn("Cleared authentication data", { authDir });
  } catch (err) {
    logger.error("Failed to clear authentication data", { authDir, error: err.message });
  }
}

module.exports = {
  eventName: "connection.update",
  classifyDisconnect,
  resolveSelfJid,
  /**
   * @param {object} sock - WhatsApp socket instance
   * @param {object} logger - Logger
   * @param {Function} saveCreds - Credential saver (kept for signature compatibility)
   * @param {Function} requestRestart - Starts a fresh socket
   * @param {object} context - Optional lifecycle context (config, store, authDir, ...)
   */
  handler: (sock, logger, saveCreds, requestRestart, context = {}) => {
    // Legacy callers (without a lifecycle context) still get a one-time greeting.
    let legacyWelcomeSent = false;
    let welcomeRetryTimer = null;
    let welcomeRetries = 0;
    let welcomePending = false;
    const MAX_WELCOME_RETRIES = 6;
    const canSendWelcome = () => context.consumeWelcome
      ? Boolean(context.consumeWelcome())
      : !legacyWelcomeSent && (legacyWelcomeSent = true);

    const welcomeText = () =>
      `*Thank you for Using ${(context.config || defaultConfig).bot?.name || "Nexos Bot"}!* \n\n - *Official Discord Server:* https://discord.com/invite/A3euTAVqHv \n - *Server Time:* ${new Date().toLocaleString()} \n\n We ❤️ contributions!`;

    const scheduleWelcomeRetry = (delayMs, expedite = false) => {
      if (welcomeRetries >= MAX_WELCOME_RETRIES) return false;
      if (welcomeRetryTimer && !expedite) return false;
      if (welcomeRetryTimer) clearTimeout(welcomeRetryTimer);
      welcomeRetries += 1;
      welcomeRetryTimer = setTimeout(() => {
        welcomeRetryTimer = null;
        if (!context.consumeWelcome?.()) return;
        sendWelcome()
          .then(() => { welcomePending = false; })
          .catch((retryErr) => {
            context.restoreWelcome?.();
            welcomePending = true;
            if (!scheduleWelcomeRetry(WELCOME_RETRY_AFTER_MS)) {
              logger.warn("Failed to send self-DM", {
                error: retryErr.message,
                jid: resolveSelfJid(sock.user),
              });
            } else {
              logger.debug("Welcome self-DM pending until E2E session is ready", {
                error: retryErr.message,
              });
            }
          });
      }, delayMs);
      welcomeRetryTimer.unref?.();
      return true;
    };

    // creds.me.lid can arrive via creds.update shortly after `open` (or after a
    // 515 reconnect). Send the pending self-DM as soon as that LID is known.
    if (sock?.ev && typeof sock.ev.on === "function") {
      sock.ev.on("creds.update", (update) => {
        if (update?.me?.lid && welcomePending) scheduleWelcomeRetry(500, true);
      });
    }

    const sendWelcome = async () => {
      const primary = resolveSelfJid(sock.user);
      const phone = sock.user?.id ? jidNormalizedUser(sock.user.id) : undefined;
      const candidates = [...new Set([primary, phone].filter(Boolean))];
      if (!candidates.length) {
        const err = new Error("Could not determine bot's own WhatsApp ID for self-DM.");
        err.noSelfJid = true;
        throw err;
      }
      const content = { text: welcomeText(), linkPreview: null };
      let lastError;
      for (const candidate of candidates) {
        try {
          return await sock.sendMessage(candidate, content);
        } catch (err) {
          lastError = err;
          if (!isSessionNotReadyError(err)) throw err;
          await delay(300);
        }
      }
      throw lastError;
    };

    return async ({ connection, lastDisconnect, qr }) => {
      const config = context.config || defaultConfig;
      const reconnectCfg = config.bot?.reconnect || {};

      if (qr) {
        logger.info("Scan the QR code below to login (or set bot.auth.mode: pairing):");
        try {
          console.info(await QRCode.toString(qr, { type: "terminal", small: true }));
        } catch (err) {
          logger.error("Failed to render QR code", { error: err.message });
        }
      }

      if (connection === "connecting") {
        logger.debug("Connecting to WhatsApp...");
        return;
      }

      if (connection === "open") {
        context.resetReconnectAttempts?.();
        context.setBadSessionStreak?.(0);
        logger.info("Connected to WhatsApp", {
          user: sock.user?.id || sock.user?.jid,
          lid: sock.user?.lid,
        });

        if (config.bot?.welcomeMessage && canSendWelcome()) {
          // creds.me.lid and its E2E session can arrive shortly after `open`,
          // especially on a fresh QR login or the 515 reconnect right after it.
          if (sock.user && !sock.user.lid) {
            const deadline = Date.now() + LID_WAIT_MS;
            while (!sock.user?.lid && Date.now() < deadline) await delay(200);
          }
          try {
            // Transient 400 / "No sessions" errors are common right after login
            // while Baileys finishes fetching LID/PN sessions.
            await withRetry(sendWelcome, { retries: 3, delayMs: 1500 });
            welcomePending = false;
          } catch (err) {
            // Keep the welcome pending so it is retried once LID/sessions settle.
            context.restoreWelcome?.();
            welcomePending = !err.noSelfJid;
            if (err.noSelfJid) {
              logger.warn("Could not determine bot's own WhatsApp ID for self-DM.");
            } else if (!scheduleWelcomeRetry(WELCOME_RETRY_AFTER_MS)) {
              logger.warn("Failed to send self-DM", {
                error: err.message,
                jid: resolveSelfJid(sock.user),
              });
            } else {
              logger.debug("Welcome self-DM pending until E2E session is ready", {
                error: err.message,
              });
            }
          }
        }
        return;
      }

      if (connection === "close") {
        // Baileys wraps WhatsApp disconnect codes in Boom `data` while
        // `output.statusCode` is Boom's HTTP fallback (500).
        const code = typeof lastDisconnect?.error?.data === "number"
          ? lastDisconnect.error.data
          : getErrorCode(lastDisconnect?.error);
        const { action: baseAction, reason } = classifyDisconnect(code);
        let action = baseAction;
        let streakInfo = "";

        // A single 500 is usually transient; only clear auth after repeated
        // bad-session closes to avoid destroying a freshly paired session.
        if (code === DisconnectReason.badSession) {
          const streak = (context.getBadSessionStreak?.() || 0) + 1;
          context.setBadSessionStreak?.(streak);
          const threshold = config.bot?.auth?.badSessionResetAfter ?? 3;
          if (threshold > 0) streakInfo = ` · ${streak}/${threshold}`;
          if (threshold > 0 && streak >= threshold) action = "reset";
        }

        const line = `[${code ?? "?"}] ${reason} - (${action})`;

        const restart = () => {
          if (typeof requestRestart === "function") {
            requestRestart();
          } else {
            logger.error("No restart callback provided; cannot reconnect.");
          }
        };

        if (action === "stop") {
          logger.warn(line);
          if (code === DisconnectReason.loggedOut) {
            if (config.bot?.auth?.clearOnLogout) {
              clearAuthDir(context.authDir, logger);
            } else {
              logger.error("Logged out. Delete auth_info (or enable bot.auth.clearOnLogout) and re-authenticate.");
            }
          } else {
            logger.warn("Another WhatsApp session took over; not reconnecting.");
          }
          context.stop?.();
          context.exit?.(reason);
          return;
        }

        if (action === "reset") {
          logger.warn(`${line}${streakInfo}`);
          clearAuthDir(context.authDir, logger);
          context.setBadSessionStreak?.(0);
          context.setReconnectAttempts?.(0);
          await delay(1000);
          restart();
          return;
        }

        const attempts = (context.getReconnectAttempts?.() || 0) + 1;
        const maxAttempts = reconnectCfg.maxAttempts ?? 10;
        if (maxAttempts > 0 && attempts > maxAttempts) {
          logger.error(`${line} · max attempts (${attempts}) reached`);
          context.stop?.();
          context.exit?.("MaxReconnectAttempts");
          return;
        }
        context.setReconnectAttempts?.(attempts);
        const delayMs =
          code === DisconnectReason.restartRequired
            ? 1000
            : computeReconnectDelay(attempts, reconnectCfg);
        logger.warn(`${line}${streakInfo} · ${(delayMs / 1000).toFixed(1)}s`);
        await delay(delayMs);
        restart();
      }
    };
  },
};
