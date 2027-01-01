/**
 * Creates a poll in the chat.
 * Usage: >poll Question? Option1; Option2; Option3 [--select N]
 */
const { parseCommandArgs } = require("../utils");
const config = require("../utils");
const { buildPoll, sendContent } = require("../messages");

const prefix = config.bot?.prefix || "!";

module.exports = {
  name: "poll",
  description: "Create a poll. Usage: poll Question? Option1; Option2; Option3",
  usage: "poll Question? Option1; Option2; Option3 [--select N]",
  /**
   * Sends a poll message to the chat.
   * @param {object} sock - WhatsApp socket instance
   * @param {string} from - Sender JID
   * @param {Array} args - Command arguments
   * @param {object} context - Command context (prefix, store, ...)
   */
  async execute(sock, from, args = [], context = {}) {
    const { positional, options } = parseCommandArgs(args);
    if (!positional.length) {
      await sock.sendMessage(from, { text: `Usage: ${prefix}poll Question? Option1; Option2; Option3 [--select N]` });
      return;
    }
    const input = positional.join(" ").split("?");
    if (input.length < 2) {
      await sock.sendMessage(from, { text: "Please provide a question and at least two options." });
      return;
    }
    const question = `${input[0].trim()}?`;
    const values = input.slice(1).join(" ").split(";").map((opt) => opt.trim()).filter(Boolean);
    if (values.length < 2) {
      await sock.sendMessage(from, { text: "Please provide at least two options separated by ';'." });
      return;
    }

    const selectableCount = Number(options.select) || 0;
    if (selectableCount < 0 || selectableCount > values.length) {
      await sock.sendMessage(from, { text: `--select must be between 0 and ${values.length}.` });
      return;
    }

    try {
      await sendContent(sock, from, buildPoll({ name: question, values, selectableCount }), {
        store: context.store,
      });
    } catch (err) {
      await sock.sendMessage(from, { text: err.message });
    }
  },
};
