/**
 * Lists all available commands and their descriptions.
 * Usage: >help [command]
 */
const config = require("../utils");

module.exports = {
  name: "help",
  description: "List available commands.",
  usage: "help [command]",
  /**
   * Sends a help message listing all commands.
   * @param {object} sock - WhatsApp socket instance
   * @param {string} from - Sender JID
   * @param {Array} args - Command arguments
   */
  execute: async (sock, from, args = [], context = {}) => {
    const prefix = context.prefix || config.bot?.prefix || "!";
    const commands = context.commands || new Map();

    if (args[0]) {
      const cmd = commands.get(args[0].toLowerCase());
      if (!cmd) {
        await sock.sendMessage(from, { text: `Unknown command: ${args[0]}` });
        return;
      }
      await sock.sendMessage(from, {
        text: `*${prefix}${cmd.name}*\n${cmd.description}\nUsage: ${prefix}${cmd.usage || cmd.name}`,
      });
      return;
    }

    const seen = new Set();
    const lines = [];
    for (const cmd of commands.values()) {
      if (seen.has(cmd.name)) continue;
      seen.add(cmd.name);
      lines.push(`${prefix}${cmd.name.padEnd(12)} - ${cmd.description}`);
    }

    await sock.sendMessage(from, {
      text: `Available commands:\n${lines.join("\n")}`,
    });
  },
};
