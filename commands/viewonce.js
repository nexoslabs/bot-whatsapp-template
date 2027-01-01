/**
 * Sends a view-once image or video.
 * Usage: >viewonce image|video [url] [caption]
 */
const { sendViewOnce } = require("../messages");

const DEFAULT_IMAGE = "https://www.nexoslabs.site/logo.png";
const DEFAULT_VIDEO = "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4";

module.exports = {
  name: "viewonce",
  aliases: ["view-once"],
  description: "Send a view-once image or video.",
  usage: "viewonce image|video [url] [caption]",
  /**
   * Sends a view-once image or video.
   * @param {object} sock - WhatsApp socket instance
   * @param {string} from - Sender JID
   * @param {Array} args - Command arguments
   */
  execute: async (sock, from, args = [], context = {}) => {
    const type = (args[0] || "image").toLowerCase() === "video" ? "video" : "image";
    const rest = (args[0] || "image").toLowerCase() === "video" || (args[0] || "image").toLowerCase() === "image"
      ? args.slice(1)
      : args;
    const url = rest[0] && /^https?:\/\//i.test(rest[0]) ? rest[0] : (type === "video" ? DEFAULT_VIDEO : DEFAULT_IMAGE);
    const caption = rest[0] && /^https?:\/\//i.test(rest[0]) ? rest.slice(1).join(" ") : rest.join(" ");

    await sendViewOnce(sock, from, type, { url }, {
      caption: caption || `View-once ${type}!`,
      store: context.store,
    });
  },
};
