// Event Handler: call
// Description: Logs call events and optionally auto-rejects incoming calls.

module.exports = {
  eventName: "call",
  /**
   * Handles the call event.
   * @param {object} sock - The WhatsApp socket instance.
   * @param {object} logger - Logger for logging info and errors.
   * @returns {Function}
   */
  handler: (sock, logger, context = {}) => async (calls = []) => {
    for (const call of calls) {
      logger.info("Call event", {
        id: call.id,
        from: call.from,
        status: call.status,
        isVideo: !!call.isVideo,
        isGroup: !!call.isGroup,
      });

      const shouldReject = context.config?.bot?.calls?.reject;
      if (shouldReject && call.status === "offer" && !call.isGroup && call.id && call.from) {
        try {
          await sock.rejectCall(call.id, call.from);
          logger.info("Rejected incoming call", { id: call.id, from: call.from });
        } catch (err) {
          logger.error("Failed to reject call", { error: err.message });
        }
      }
    }
  },
};
