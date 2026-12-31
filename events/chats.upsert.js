// Event Handler: chats.upsert
// Description: Triggered when chats are added/upserted.

module.exports = {
  eventName: "chats.upsert",
  /**
   * Handles the chats.upsert event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger) => async (chats = []) => {
    logger.debug("Chats upserted", { count: Array.isArray(chats) ? chats.length : 0 });
  },
};
