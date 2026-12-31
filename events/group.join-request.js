// Event Handler: group.join-request
// Description: Logs pending group join requests.

module.exports = {
  eventName: "group.join-request",
  /**
   * Handles the group.join-request event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger) => async ({ id, author, participant, action, method } = {}) => {
    logger.info("Group join request", { group: id, author, participant, action, method });
  },
};
