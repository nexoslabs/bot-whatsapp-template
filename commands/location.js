/**
 * Sends a location message.
 * Usage: >location <latitude> <longitude> [name] [address]
 */
const { sendContent, buildLocation } = require("../messages");

module.exports = {
  name: "location",
  description: "Send a location pin.",
  usage: "location <latitude> <longitude> [name] [address]",
  /**
   * Sends a location message.
   * @param {object} sock - WhatsApp socket instance
   * @param {string} from - Sender JID
   * @param {Array} args - Command arguments
   */
  execute: async (sock, from, args = [], context = {}) => {
    const lat = Number(args[0]);
    const lng = Number(args[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      await sock.sendMessage(from, { text: "Usage: >location -23.5505 -46.6333 [name] [address]" });
      return;
    }
    await sendContent(sock, from, buildLocation({
      degreesLatitude: lat,
      degreesLongitude: lng,
      name: args[2],
      address: args.slice(3).join(" "),
    }), { store: context.store });
  },
};
