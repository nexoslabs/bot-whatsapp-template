/**
 * Sends a static or animated sticker.
 * Usage: >sticker [url] [--animated]
 */
const { parseCommandArgs } = require("../utils");
const { sendSticker } = require("../messages");

const DEFAULT_STICKER = "https://www.nexoslabs.site/logo.png";

module.exports = {
  name: "sticker",
  description: "Send a static or animated sticker.",
  usage: "sticker [url] [--animated]",
  /**
   * Sends a sticker to the user.
   * @param {object} sock - WhatsApp socket instance
   * @param {string} from - Sender JID
   * @param {Array} args - Command arguments
   */
  execute: async (sock, from, args = [], context = {}) => {
    const { positional, options } = parseCommandArgs(args);
    const url = positional[0] && /^https?:\/\//i.test(positional[0]) ? positional[0] : DEFAULT_STICKER;
    await sendSticker(sock, from, { url }, { isAnimated: !!options.animated, store: context.store });
  },
};
