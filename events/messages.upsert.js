// Event Handler: messages.upsert
// Description: Handles incoming messages (real-time and offline sync), parses commands, and executes them if matched.
// Triggers when a new message is received in the chat.

const { normalizeMessageContent, jidDecode, jidNormalizedUser } = require("@whiskeysockets/baileys");
const config = require("./../utils");
const prefix = config.bot?.prefix || "!";

// Ignore appended/offline messages older than this to avoid replaying old commands.
const MAX_APPEND_AGE_MS = 60 * 1000;

/**
 * Resolves the JID replies should be sent to, preferring LID for self-chat.
 * @param {string} remoteJid - Chat JID where the command arrived.
 * @param {object|string} user - sock.user ({ id, lid }).
 * @returns {string}
 */
function resolveReplyJid(remoteJid, user) {
  const userObj = typeof user === "string" ? { id: user } : (user || {});
  const remoteUser = jidDecode(remoteJid)?.user;
  const myPnUser = jidDecode(userObj.id)?.user;
  const myLidUser = jidDecode(userObj.lid)?.user;
  const isSelfChat = remoteJid === userObj.id || remoteJid === userObj.lid ||
    Boolean(remoteUser && (remoteUser === myPnUser || remoteUser === myLidUser));

  if (isSelfChat) {
    return jidNormalizedUser(userObj.lid || userObj.id);
  }
  return jidNormalizedUser(remoteJid) || remoteJid;
}

module.exports = {
  eventName: "messages.upsert",
  /**
   * Handles new incoming messages and executes commands.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @param {Map} commands - Map of available commands.
   * @returns {Function}
   */
  handler: (sock, logger, commands) => async ({ messages, type }) => {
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
        if (!from) continue;

        const text =
          content.conversation ||
          content.extendedTextMessage?.text ||
          content.imageMessage?.caption ||
          content.videoMessage?.caption ||
          content.documentMessage?.caption;

        if (!text || !text.startsWith(prefix)) continue;

        const [cmdName, ...args] = text.slice(prefix.length).trim().split(/\s+/);
        if (!cmdName) continue;

        logger.info("Received command", { from, cmdName });
        const command = commands.get(cmdName.toLowerCase());
        const replyTo = resolveReplyJid(from, sock.user);

        if (!command) {
          await sock.sendMessage(replyTo, {
            text: `Unknown command. Type ${prefix}help to see available commands.`,
          });
          logger.warn("Unknown command received", { from, cmdName });
          continue;
        }

        await command.execute(sock, replyTo, args);
        logger.info("Command executed", { cmdName, from });
      } catch (err) {
        logger.error("Command handling failed", err);
      }
    }
  }
};
