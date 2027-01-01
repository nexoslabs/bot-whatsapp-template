// Event Handler: contacts.update
// Description: Triggered when contact details change.

module.exports = {
  eventName: "contacts.update",
  /**
   * Handles the contacts.update event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger) => async (contacts = []) => {
    logger.debug("Contacts updated", { count: Array.isArray(contacts) ? contacts.length : 0 });
  },
};
