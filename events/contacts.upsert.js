// Event Handler: contacts.upsert
// Description: Triggered when contacts are added/upserted.

module.exports = {
  eventName: "contacts.upsert",
  /**
   * Handles the contacts.upsert event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger) => async (contacts = []) => {
    logger.debug("Contacts upserted", { count: Array.isArray(contacts) ? contacts.length : 0 });
  },
};
