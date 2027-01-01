// Event Handler: groups.update
// Description: Triggered when group metadata changes.

module.exports = {
  eventName: "groups.update",
  /**
   * Handles the groups.update event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger) => async (updates = []) => {
    logger.debug("Groups updated", { count: Array.isArray(updates) ? updates.length : 0 });
  },
};
