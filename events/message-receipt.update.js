// Event Handler: message-receipt.update
// Description: Logs delivery/read receipts for sent messages.

module.exports = {
  eventName: "message-receipt.update",
  /**
   * Handles the message-receipt.update event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger) => async (receipts = []) => {
    for (const { key, userReceipt } of receipts) {
      logger.debug("Message receipt", {
        messageId: key?.id,
        from: key?.remoteJid,
        receipts: (userReceipt || []).map((r) => ({ user: r.user, read: !!r.readTimestamp })),
      });
    }
  },
};
