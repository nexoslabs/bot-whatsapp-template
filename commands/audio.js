/**
 * Sends an audio file or a voice note (PTT).
 * Usage: >audio [url] [--ptt]
 */
const { parseCommandArgs } = require("../utils");
const { sendAudio, sendVoiceNote } = require("../messages");

const DEFAULT_AUDIO = "https://interactive-examples.mdn.mozilla.net/media/cc0-audio/t-rex-roar.mp3";

module.exports = {
  name: "audio",
  description: "Send an audio file or voice note.",
  usage: "audio [url] [--ptt]",
  /**
   * Sends an audio file or voice note.
   * @param {object} sock - WhatsApp socket instance
   * @param {string} from - Sender JID
   * @param {Array} args - Command arguments
   */
  execute: async (sock, from, args = [], context = {}) => {
    const { positional, options } = parseCommandArgs(args);
    const url = positional[0] && /^https?:\/\//i.test(positional[0]) ? positional[0] : DEFAULT_AUDIO;
    const send = options.ptt ? sendVoiceNote : sendAudio;
    await send(sock, from, { url }, { store: context.store });
  },
};
