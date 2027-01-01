/**
 * Sends a video note (PTV / round video message).
 * Usage: >ptv [url]
 */
const { sendVideoNote } = require("../messages");

const DEFAULT_VIDEO = "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4";

module.exports = {
  name: "ptv",
  description: "Send a video note (PTV).",
  usage: "ptv [url]",
  /**
   * Sends a video note (PTV).
   * @param {object} sock - WhatsApp socket instance
   * @param {string} from - Sender JID
   * @param {Array} args - Command arguments
   */
  execute: async (sock, from, args = [], context = {}) => {
    const url = args[0] && /^https?:\/\//i.test(args[0]) ? args[0] : DEFAULT_VIDEO;
    await sendVideoNote(sock, from, { url }, { store: context.store });
  },
};
