// Event Handler: messages.update
// Description: Tracks message edits, status/ack updates and poll vote updates.

module.exports = {
  eventName: "messages.update",
  /**
   * Handles the messages.update event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger, context = {}) => async (updates = []) => {
    for (const { key, update } of updates) {
      context.store?.messages?.updateMessage({ key, update });

      if (update?.pollUpdates?.length) {
        logger.info("Poll votes updated", {
          pollId: key?.id,
          votes: update.pollUpdates.length,
        });
      } else if (update?.message) {
        logger.info("Message edited/updated", { id: key?.id, from: key?.remoteJid });
      } else if (typeof update?.status === "number") {
        logger.debug("Message status changed", { id: key?.id, status: update.status });
      }
    }
  },
};
