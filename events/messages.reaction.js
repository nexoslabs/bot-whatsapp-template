// Event Handler: messages.reaction
// Description: Logs reaction additions and removals on messages.

module.exports = {
  eventName: "messages.reaction",
  /**
   * Handles the messages.reaction event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger) => async (reactions = []) => {
    for (const { key, reaction } of reactions) {
      logger.info("Message reaction", {
        from: key?.participant || key?.remoteJid,
        messageId: key?.id,
        emoji: reaction?.text || "(removed)",
      });
    }
  },
};
