// Event Handler: messages.delete
// Description: Triggered when messages are deleted.

module.exports = {
  eventName: "messages.delete",
  /**
   * Handles the messages.delete event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger, context = {}) => async (eventData) => {
    if (Array.isArray(eventData?.keys)) {
      for (const key of eventData.keys) {
        context.store?.messages?.deleteMessage?.(key);
      }
      logger.info("Messages deleted", { count: eventData.keys.length });
    } else if (eventData?.all) {
      logger.info("All messages deleted in chat", { chat: eventData.jid });
    }
  },
};
