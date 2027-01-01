// Event Handler: groups.upsert
// Description: Triggered when groups are added/upserted.

module.exports = {
  eventName: "groups.upsert",
  /**
   * Handles the groups.upsert event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger) => async (groups = []) => {
    logger.debug("Groups upserted", { count: Array.isArray(groups) ? groups.length : 0 });
  },
};
