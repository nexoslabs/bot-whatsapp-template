/**
 * Sends a video with an optional caption.
 * Usage: >video [url] [caption]
 */
const { sendVideo } = require("../messages");

const DEFAULT_VIDEO = "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4";

module.exports = {
  name: "video",
  description: "Send a video.",
  usage: "video [url] [caption]",
  /**
   * Sends a video to the user.
   * @param {object} sock - WhatsApp socket instance
   * @param {string} from - Sender JID
   * @param {Array} args - Command arguments
   */
  execute: async (sock, from, args = [], context = {}) => {
    const url = args[0] && /^https?:\/\//i.test(args[0]) ? args[0] : DEFAULT_VIDEO;
    const caption = args[0] && /^https?:\/\//i.test(args[0])
      ? args.slice(1).join(" ") || "Here is a video!"
      : args.join(" ") || "Here is a video!";

    await sendVideo(sock, from, { url }, { caption, store: context.store });
  },
};
