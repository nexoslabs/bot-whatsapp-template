// Event Handler: group-participants.update
// Description: Triggered when group participants are added, removed or promoted.

module.exports = {
  eventName: "group-participants.update",
  /**
   * Handles the group-participants.update event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger) => async ({ id, author, participants = [], action } = {}) => {
    logger.info("Group participants updated", { group: id, author, action, count: participants.length });
  },
};
