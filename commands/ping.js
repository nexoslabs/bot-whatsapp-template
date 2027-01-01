/**
 * Responds with "Pong!" and measures the bot's response time.
 * Usage: >ping
 */
module.exports = {
  name: "ping",
  description: "Check if the bot is alive and measure response time.",
  usage: "ping",
  /**
   * Sends a ping message and response time.
   * @param {object} sock - WhatsApp socket instance
   * @param {string} from - Sender JID
   * @param {Array} args - Command arguments
   */
  async execute(sock, from) {
    const start = Date.now();
    const sent = await sock.sendMessage(from, { text: "Pong! 🏓" });
    const latency = Date.now() - start;
    const text = `Pong! 🏓\nResponse time: ${latency}ms`;

    if (sent?.key?.id) {
      try {
        await sock.sendMessage(from, { text, edit: sent.key });
        return;
      } catch {
        // Fallback: send as a new message if editing is not supported
      }
    }
    await sock.sendMessage(from, { text });
  },
};
