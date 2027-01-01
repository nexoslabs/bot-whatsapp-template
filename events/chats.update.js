// Event Handler: chats.update
// Description: Triggered when chat metadata (unread count, mute, etc.) changes.

module.exports = {
  eventName: "chats.update",
  /**
   * Handles the chats.update event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger) => async (updates = []) => {
    logger.debug("Chats updated", { count: Array.isArray(updates) ? updates.length : 0 });
  },
};
