// Event Handler: blocklist.update
// Description: Triggered when users are added or removed from the blocklist.

module.exports = {
  eventName: "blocklist.update",
  /**
   * Handles the blocklist.update event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger) => async ({ blocklist = [], type } = {}) => {
    logger.info("Blocklist updated", { type, count: blocklist.length, users: blocklist });
  },
};
