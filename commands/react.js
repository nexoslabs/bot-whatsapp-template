/**
 * Reacts to a quoted message.
 * Usage: >react <emoji> (reply to a message)
 */
const { sendContent, buildReaction } = require("../messages");

module.exports = {
  name: "react",
  description: "React to a quoted message.",
  usage: "react <emoji>",
  /**
   * Sends a reaction to a quoted message.
   * @param {object} sock - WhatsApp socket instance
   * @param {string} from - Sender JID
   * @param {Array} args - Command arguments
   */
  execute: async (sock, from, args = [], context = {}) => {
    const quoted = context.msg?.message?.extendedTextMessage?.contextInfo;
    if (!args[0] || !quoted?.stanzaId) {
      await sock.sendMessage(from, { text: "Reply to a message with >react 👍" });
      return;
    }
    await sendContent(sock, from, buildReaction({
      remoteJid: quoted.remoteJid || from,
      id: quoted.stanzaId,
      fromMe: false,
      participant: quoted.participant,
    }, args[0]), { store: context.store });
  },
};
