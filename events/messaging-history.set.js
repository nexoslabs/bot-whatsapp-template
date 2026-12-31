// Event Handler: messaging-history.set
// Description: Logs history sync progress without dumping message contents.

module.exports = {
  eventName: "messaging-history.set",
  /**
   * Handles the messaging-history.set event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger) => async ({ chats = [], contacts = [], messages = [], isLatest, progress, syncType } = {}) => {
    logger.info("History sync", {
      chats: chats.length,
      contacts: contacts.length,
      messages: messages.length,
      isLatest,
      progress,
      syncType,
    });
  },
};
