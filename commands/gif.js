/**
 * Sends an animated GIF (WhatsApp expects an MP4 with gifPlayback: true).
 * Usage: >gif [url]
 */
const { sendGif } = require("../messages");

const DEFAULT_GIF = "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4";

module.exports = {
  name: "gif",
  description: "Send a GIF (MP4 with gif playback).",
  usage: "gif [url]",
  /**
   * Sends a GIF (MP4 with gif playback).
   * @param {object} sock - WhatsApp socket instance
   * @param {string} from - Sender JID
   * @param {Array} args - Command arguments
   */
  execute: async (sock, from, args = [], context = {}) => {
    const url = args[0] && /^https?:\/\//i.test(args[0]) ? args[0] : DEFAULT_GIF;
    await sendGif(sock, from, { url }, { caption: "Here is a GIF!", store: context.store });
  },
};
