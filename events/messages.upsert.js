// Event Handler: messages.upsert
// Description: Handles incoming messages, poll updates, interactive replies,
// and dispatches commands to the command registry.

const { normalizeMessageContent, jidDecode, jidNormalizedUser, delay } = require("@whiskeysockets/baileys");
const config = require("../utils");
const { isSessionNotReadyError } = require("../utils");

/** Ignore appended/offline messages older than this to avoid replaying old commands. */
const MAX_APPEND_AGE_MS = 60 * 1000;
/** Backoff pauses while Baileys establishes LID/PN E2E sessions after login. */
const SESSION_RETRY_DELAYS_MS = [300, 800, 1600, 3000];

/** Recently handled command message IDs so emitOwnEvents/retries don't double-fire. */
const processedIds = new Set();
const MAX_PROCESSED_IDS = 1000;

/**
 * Resolves the JID replies should be sent to, preferring LID for self-chat.
 * On LID-migrated accounts, Baileys rejects phone-number session fetches with
 * `bad-request` (400), so replies must use the account's normalized LID.
 * @param {string} remoteJid - Chat JID where the command arrived.
 * @param {object|string} user - sock.user ({ id, lid }).
 * @returns {string}
 */
function resolveReplyJid(remoteJid, user, fromMe = false) {
  const userObj = typeof user === "string" ? { id: user } : (user || {});
  const remoteUser = jidDecode(remoteJid)?.user;
  const myPnUser = jidDecode(userObj.id)?.user;
  const myLidUser = jidDecode(userObj.lid)?.user;
  const isMyLid = remoteJid === userObj.lid ||
    Boolean(remoteUser && remoteUser === myLidUser);
  // A self-chat command sent from the owner's phone arrives with fromMe: true.
  const isSelfChat = isMyLid || Boolean(fromMe && (remoteJid === userObj.id ||
    (remoteUser && remoteUser === myPnUser)));

  if (isSelfChat) {
    return jidNormalizedUser(userObj.lid || userObj.id) || remoteJid;
  }
  return jidNormalizedUser(remoteJid) || remoteJid;
}

/**
 * Runs a send operation against candidate JIDs in short backoff rounds while
 * Baileys establishes LID/PN E2E sessions (`bad-request` / `No sessions`).
 * Candidates are recomputed each round so a freshly arrived `creds.me.lid` is used.
 */
async function callWithSessionFallback(invoke, getCandidates, logger, from) {
  let lastError;
  for (let round = 0; round < SESSION_RETRY_DELAYS_MS.length; round++) {
    const candidates = getCandidates();
    for (const target of candidates) {
      try {
        return await invoke(target);
      } catch (err) {
        lastError = err;
        if (!isSessionNotReadyError(err)) throw err;
        logger.debug("Retrying reply while E2E session is not ready", {
          from,
          to: target,
          error: err.message,
        });
      }
    }
    if (round < SESSION_RETRY_DELAYS_MS.length - 1) {
      await delay(SESSION_RETRY_DELAYS_MS[round]);
    }
  }
  throw lastError;
}

/** Builds deduplicated candidate JIDs, re-reading sock.user (a live creds getter). */
function replyCandidates(jid, alternates = [], sock) {
  const raw = [
    jid,
    ...alternates,
    sock?.user?.lid,
    sock?.user?.id,
    sock?.user?.jid,
  ];
  return [...new Set(raw.map((value) => (value ? jidNormalizedUser(value) || value : undefined)).filter(Boolean))];
}

/**
 * Sends a message, retrying with alternate JIDs when Baileys rejects the
 * session with `bad-request` (400) or `No sessions` due to a LID/PN mismatch.
 */
async function sendWithFallback(sock, jid, content, alternates = [], logger) {
  return callWithSessionFallback(
    (target) => sock.sendMessage(target, content),
    () => replyCandidates(jid, alternates, sock),
    logger,
    jid,
  );
}

/** Same fallback for commands sending raw proto content via relayMessage. */
async function relayWithFallback(sock, jid, content, opts, alternates = [], logger) {
  return callWithSessionFallback(
    (target) => sock.relayMessage(target, content, opts),
    () => replyCandidates(jid, alternates, sock),
    logger,
    jid,
  );
}

/**
 * Collects alternate reply JIDs exposed by Baileys message keys (LID/PN pairs).
 * @param {object} msg
 * @param {object|string} user - sock.user
 */
function getAlternateJids(msg, user) {
  const key = msg?.key || {};
  const userObj = typeof user === "string" ? { id: user } : (user || {});
  const alternates = [
    key.senderLid,
    key.participantLid,
    key.senderPn,
    key.participantPn,
    userObj.lid,
    userObj.id,
  ];
  return [...new Set(alternates.map((jid) => (jid ? jidNormalizedUser(jid) || jid : undefined)).filter(Boolean))];
}

function markProcessed(id) {
  if (!id) return false;
  if (processedIds.has(id)) return true;
  processedIds.add(id);
  if (processedIds.size > MAX_PROCESSED_IDS) {
    processedIds.delete(processedIds.values().next().value);
  }
  return false;
}

module.exports = {
  eventName: "messages.upsert",
  resolveReplyJid,
  MAX_APPEND_AGE_MS,
  /**
   * @param {object} sock - WhatsApp socket instance
   * @param {object} logger - Logger
   * @param {Map} commands - Map of available commands
   * @param {object} context - Optional context { config, store, prefix }
   */
  handler: (sock, logger, commands, context = {}) => async ({ messages, type }) => {
    for (const msg of messages || []) {
      try {
        if (!msg?.message || msg.messageStubType) continue;

        if (type === "append" && msg.messageTimestamp) {
          const ageMs = Date.now() - Number(msg.messageTimestamp) * 1000;
          if (ageMs > MAX_APPEND_AGE_MS) continue;
        }

        const content = normalizeMessageContent(msg.message);
        if (!content || content.protocolMessage) continue;

        const from = msg.key?.remoteJid;
        if (!from || from === "status@broadcast") continue;

        // Commands sent by the owner from their phone arrive with fromMe: true
        // on this linked device. Do not filter them out; only avoid re-processing
        // a message we have already handled (including our own emitted replies).
        if (markProcessed(msg.key?.id)) continue;

        const cfg = context.config || config;
        const prefix = cfg.bot?.prefix || config.bot?.prefix || "!";
        const replyTo = resolveReplyJid(from, sock.user, !!msg.key?.fromMe);
        const alternates = getAlternateJids(msg, sock.user);
        // Commands call sock.sendMessage directly; wrap the socket so a LID/PN
        // `bad-request` (400) can transparently retry with the alternate JID.
        const replySock = sock.sendMessage || sock.relayMessage
          ? new Proxy(sock, {
            get(target, prop) {
              if (prop === "sendMessage") {
                return (jid, content, opts) =>
                  sendWithFallback(target, jid, content, alternates, logger);
              }
              if (prop === "relayMessage") {
                return (jid, content, opts) =>
                  relayWithFallback(target, jid, content, opts, alternates, logger);
              }
              const value = target[prop];
              return typeof value === "function" ? value.bind(target) : value;
            },
          })
          : sock;

        context.store?.messages?.saveMessage(msg);

        const pollUpdate = content.pollUpdateMessage;
        if (pollUpdate) {
          context.store?.messages?.recordPollUpdate(pollUpdate);
          logger.debug("Recorded poll vote update", {
            from,
            pollId: pollUpdate.pollUpdateMessageKey?.id,
          });
        }

        const text = config.extractMessageText(msg);
        const buttonResponse =
          content.buttonsResponseMessage?.selectedButtonId ||
          content.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson;

        if (buttonResponse) {
          logger.info("Interactive response received", { from, response: buttonResponse });
        }

        if (!text || !text.startsWith(prefix)) {
          if (text) {
            logger.debug("Ignored message with unexpected prefix", { from, prefix });
          }
          continue;
        }

        const [cmdName, ...args] = text.slice(prefix.length).trim().split(/\s+/);
        if (!cmdName) continue;

        logger.info("Received command", { from, cmdName });
        const command = commands.get(cmdName.toLowerCase());

        if (!command) {
          await sendWithFallback(sock, replyTo, {
            text: `Unknown command. Type ${prefix}help to see available commands.`,
          }, alternates, logger);
          logger.warn("Unknown command received", { from, cmdName });
          continue;
        }

        await command.execute(replySock, replyTo, args, {
          msg,
          logger,
          commands,
          config: cfg,
          store: context.store,
          prefix,
          text,
        });
        logger.info("Command executed", { cmdName, from });
      } catch (err) {
        logger.error("Command handling failed", { error: err.message, stack: err.stack });
      }
    }
  },
};
