// Event Handler: connection.update
// Description: Handles WhatsApp connection updates, QR code display, and reconnection logic.
// Triggers on connection state changes (open, close, QR required).

const QRCode = require("qrcode");
const { Boom } = require("@hapi/boom");
const { DisconnectReason, delay, jidNormalizedUser } = require("@whiskeysockets/baileys");
const { withRetry } = require("../utils");

module.exports = {
  eventName: "connection.update",
  /**
   * Handles connection state changes, QR code display, and reconnection.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @param {Function} saveCreds - Function to save credentials.
   * @param {Function} startBot - Function to restart the bot if needed.
   * @returns {Function}
   */
  handler: (sock, logger, saveCreds, startBot) => {
    let selfDmSent = false;
    let isOpen = false;

    return async ({ connection, lastDisconnect, qr }) => {
      if (qr) {
        logger.info("Scan the QR below to login:");
        console.info(await QRCode.toString(qr, { type: "terminal", small: true }));
      }
      if (connection === "close") {
        isOpen = false;
        const reasonCode = new Boom(lastDisconnect?.error)?.output?.statusCode;
        const shouldReconnect = reasonCode !== DisconnectReason.loggedOut;
        logger.warn(`Connection closed. Code: ${reasonCode}. Reconnecting? ${shouldReconnect}`);
        if (shouldReconnect) {
          await delay(3000);
          startBot();
        } else {
          logger.error("Logged out. Please delete auth_info and re-authenticate.");
        }
      } else if (connection === "open") {
        isOpen = true;
        logger.info("Connected to WhatsApp");
        // Send a message to the bot's (self-DM)
        if (!selfDmSent) {
          try {
            // Prefer LID JID on LID-migrated accounts: Baileys mixes USync LID user IDs with
            // @s.whatsapp.net when given a PN JID, causing WhatsApp to reject session fetches (400).
            const rawSelfId = typeof sock.user === "string"
              ? sock.user
              : sock.user?.lid || sock.user?.id || sock.user?.jid;
            const selfId = typeof rawSelfId === "string" ? jidNormalizedUser(rawSelfId) : "";

            if (selfId) {
              const sent = await withRetry(async () => {
                if (!isOpen) return false;
                await sock.sendMessage(selfId, {
                  text: `*Thank you for Using Nexos Bot!* \n\n - *Official Discord Server:* https://discord.com/invite/A3euTAVqHv \n - *Server Time:* ${new Date().toLocaleString()} \n\n We ❤️ contributions!`,
                  linkPreview: null,
                });
                return true;
              }, { retries: 3, delayMs: 1500 });
              selfDmSent = Boolean(sent);
            } else {
              logger.warn("Could not determine bot's own WhatsApp ID for self-DM.");
            }
          } catch (err) {
            logger.error("Failed to send self-DM:", err);
          }
        }
      }
    };
  }
};
