/**
 * Sends an image with an optional caption to the chat.
 * Usage: >image [url] [caption]
 */
const { sendImage } = require("../messages");

const DEFAULT_IMAGE = "https://www.nexoslabs.site/logo.png";

module.exports = {
  name: "image",
  description: "Send an image (optionally from a URL).",
  usage: "image [url] [caption]",
  /**
   * Sends an image to the user.
   * @param {object} sock - WhatsApp socket instance
   * @param {string} from - Sender JID
   * @param {Array} args - Command arguments
   */
  execute: async (sock, from, args = [], context = {}) => {
    const media = args[0] && /^https?:\/\//i.test(args[0]) ? { url: args[0] } : { url: DEFAULT_IMAGE };
    const caption = args[0] && /^https?:\/\//i.test(args[0])
      ? args.slice(1).join(" ") || "Here is an image!"
      : args.join(" ") || "Here is an image!";

    await sendImage(sock, from, media, { caption, store: context.store });
  },
};
