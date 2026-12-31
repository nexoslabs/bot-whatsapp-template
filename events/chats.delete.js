// Event Handler: chats.delete
// Description: Triggered when chats are deleted.

module.exports = {
  eventName: "chats.delete",
  /**
   * Handles the chats.delete event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger) => async (deleted = []) => {
    logger.info("Chats deleted", { count: Array.isArray(deleted) ? deleted.length : 0 });
  },
};
