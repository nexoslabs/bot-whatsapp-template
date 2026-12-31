/**
 * Sends a WhatsApp list message.
 * Usage: >list
 */
const { sendList } = require("../messages");

module.exports = {
  name: "list",
  description: "Send a selectable list message.",
  usage: "list",
  /**
   * Sends a selectable list message.
   * @param {object} sock - WhatsApp socket instance
   * @param {string} from - Sender JID
   * @param {Array} args - Command arguments
   */
  execute: async (sock, from, args = [], context = {}) => {
    await sendList(sock, from, {
      title: "Main Menu",
      description: "Pick an item from the list",
      buttonText: "Open menu",
      footer: "Nexos Bot",
      sections: [
        {
          title: "Messages",
          rows: [
            { id: "send_image", title: "Image", description: "Send a sample image" },
            { id: "send_pdf", title: "PDF", description: "Send a PDF document" },
          ],
        },
        {
          title: "Interactive",
          rows: [
            { id: "send_poll", title: "Poll", description: "Create a poll" },
            { id: "send_event", title: "Event", description: "Schedule an event" },
          ],
        },
      ],
    }, { store: context.store });
  },
};
