// Event Handler: presence.update
// Description: Logs contact presence updates (online/typing/recording).

module.exports = {
  eventName: "presence.update",
  /**
   * Handles the presence.update event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger) => async ({ id, presences = {} } = {}) => {
    logger.debug("Presence update", { chat: id, participants: Object.keys(presences).length });
  },
};
