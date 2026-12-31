// Event Handler: blocklist.set
// Description: Triggered when the full blocklist is replaced.

module.exports = {
  eventName: "blocklist.set",
  /**
   * Handles the blocklist.set event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger) => async ({ blocklist = [] } = {}) => {
    logger.info("Blocklist set", { count: blocklist.length });
  },
};
