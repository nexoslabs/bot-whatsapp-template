/**
 * Sends a contact (vCard) message.
 * Usage: >contact <Full Name> <phone with country code>
 */
const { sendContent, buildContact } = require("../messages");
const { sanitizePhoneNumber } = require("../utils");

module.exports = {
  name: "contact",
  description: "Send a contact card.",
  usage: "contact <Full Name> <phone with country code>",
  /**
   * Sends a contact (vCard) message.
   * @param {object} sock - WhatsApp socket instance
   * @param {string} from - Sender JID
   * @param {Array} args - Command arguments
   */
  execute: async (sock, from, args = [], context = {}) => {
    if (args.length < 2) {
      await sock.sendMessage(from, { text: "Usage: >contact \"Jane Doe\" 5511999999999" });
      return;
    }
    const phone = sanitizePhoneNumber(args[args.length - 1]);
    const displayName = args.slice(0, -1).join(" ");
    await sendContent(sock, from, buildContact({
      displayName,
      vcard: `BEGIN:VCARD\nVERSION:3.0\nFN:${displayName}\nTEL;type=CELL:+${phone}\nEND:VCARD`,
    }), { store: context.store });
  },
};
