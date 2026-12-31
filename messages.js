/**
 * WhatsApp message builders and senders.
 *
 * High-level content (text, media, polls, reactions, ...) is sent via sock.sendMessage.
 * Raw protobuf content (interactive messages, buttons, lists, events, payment requests)
 * is sent via generateWAMessageFromContent + sock.relayMessage, because Baileys'
 * generateWAMessageContent only accepts high-level content keys.
 */
const crypto = require("crypto");
const { generateWAMessageFromContent } = require("@whiskeysockets/baileys");

const RAW_PROTO_KEYS = [
  "interactiveMessage",
  "buttonsMessage",
  "listMessage",
  "eventMessage",
  "requestPaymentMessage",
  "paymentInviteMessage",
  "templateMessage",
  "productMessage",
  "sendPaymentMessage",
];

function isRawProtoContent(content) {
  return !!content && RAW_PROTO_KEYS.some((key) => key in content);
}

/** Removes internal options that must never be embedded in the protobuf content. */
function cleanContentOptions(options = {}) {
  const { store, quoted, ...rest } = options;
  return rest;
}

/**
 * Binary wrapper nodes WhatsApp requires for interactive buttons and lists.
 * A bare relayMessage without these nodes is silently dropped by the client.
 */
function rawMessageNodes(jid, content) {
  if (content.interactiveMessage) {
    const nodes = [
      {
        tag: "biz",
        attrs: {},
        content: [
          {
            tag: "interactive",
            attrs: { type: "native_flow", v: "1" },
            content: [{ tag: "native_flow", attrs: { v: "9", name: "mixed" } }],
          },
        ],
      },
    ];
    if (!String(jid).endsWith("@g.us")) {
      nodes.push({ tag: "bot", attrs: { biz_bot: "1" } });
    }
    return nodes;
  }
  if (content.listMessage) {
    return [
      {
        tag: "biz",
        attrs: {},
        content: [{ tag: "list", attrs: { type: "product_list", v: "2" } }],
      },
    ];
  }
  return [];
}

/**
 * Sends raw protobuf content (interactive/event/list/payment messages).
 * Interactive messages are wrapped in viewOnceMessage with messageContextInfo
 * inside the wrapper so WhatsApp renders tappable (not grayed-out) buttons.
 * @param {object} sock
 * @param {string} jid
 * @param {object} content - proto.Message compatible object
 * @param {object} [options] - generateWAMessageFromContent / relayMessage options
 */
async function sendRawMessage(sock, jid, content, options = {}) {
  const { store, quoted, messageId, timestamp, ephemeralExpiration, statusJidList, backgroundColor, font } = options;
  const envelope = content.interactiveMessage
    ? {
      viewOnceMessage: {
        message: {
          messageContextInfo: {
            deviceListMetadata: {},
            deviceListMetadataVersion: 2,
          },
          interactiveMessage: content.interactiveMessage,
        },
      },
    }
    : content;
  const full = generateWAMessageFromContent(jid, envelope, {
    userJid: sock.user?.id || sock.user?.jid,
    quoted,
    messageId,
    timestamp,
    ephemeralExpiration,
    statusJidList,
    backgroundColor,
    font,
  });

  await sock.relayMessage(jid, full.message, {
    messageId: full.key.id,
    statusJidList,
    additionalNodes: rawMessageNodes(jid, content),
  });
  store?.messages?.saveMessage(full);
  return full;
}

/**
 * Sends either high-level or raw protobuf content through the socket.
 */
async function sendContent(sock, jid, content, options = {}) {
  if (isRawProtoContent(content)) {
    return sendRawMessage(sock, jid, content, options);
  }
  const cleanContent = { ...content };
  delete cleanContent.store;
  const sent = await sock.sendMessage(jid, cleanContent, options);
  options.store?.messages?.saveMessage(sent);
  return sent;
}

/* -------------------------------------------------------------------------- */
/* Basic & media builders                                                     */
/* -------------------------------------------------------------------------- */

function buildText(text, options = {}) {
  return { text, ...cleanContentOptions(options) };
}

function buildImage(media, options = {}) {
  return { image: media, ...cleanContentOptions(options) };
}

function buildVideo(media, options = {}) {
  return { video: media, mimetype: "video/mp4", ...cleanContentOptions(options) };
}

function buildGif(media, options = {}) {
  return { video: media, gifPlayback: true, mimetype: "video/mp4", ...cleanContentOptions(options) };
}

function buildVideoNote(media, options = {}) {
  return { video: media, ptv: true, mimetype: "video/mp4", ...cleanContentOptions(options) };
}

function buildViewOnce(type, media, options = {}) {
  if (type !== "image" && type !== "video") {
    throw new Error("View-once media must be 'image' or 'video'.");
  }
  return { [type]: media, viewOnce: true, ...cleanContentOptions(options) };
}

function buildDocument(media, fileName, mimetype, options = {}) {
  return { document: media, fileName, mimetype, ...cleanContentOptions(options) };
}

function buildPdf(media, options = {}) {
  return buildDocument(media, options.fileName || "document.pdf", "application/pdf", options);
}

function buildAudio(media, options = {}) {
  return { audio: media, mimetype: "audio/mpeg", ...cleanContentOptions(options) };
}

function buildVoiceNote(media, options = {}) {
  return { audio: media, ptt: true, mimetype: "audio/mpeg", ...cleanContentOptions(options) };
}

function buildSticker(media, options = {}) {
  return { sticker: media, ...cleanContentOptions(options) };
}

function buildLocation(location) {
  return { location };
}

function buildContact(contact) {
  return { contacts: { displayName: contact.displayName, contacts: [contact] } };
}

function buildReaction(key, text) {
  return { react: { key, text } };
}

function buildForward(message, force = false) {
  return { forward: message, force };
}

function buildDelete(key) {
  return { delete: key };
}

function buildEdit(key, text) {
  return { edit: key, text };
}

/* -------------------------------------------------------------------------- */
/* Polls                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Builds an enhanced poll (single/multi select, announcement group, 32-byte secret).
 * @param {object} params
 */
function buildPoll({ name, values, options, selectableCount = 0, messageSecret, toAnnouncementGroup = false }) {
  const choices = values || options || [];
  const cleaned = choices.map((o) => String(o).trim()).filter(Boolean);
  const question = String(name || "").trim();
  if (!question) throw new Error("Poll requires a question.");
  if (cleaned.length < 2 || cleaned.length > 12) {
    throw new Error("Poll requires between 2 and 12 options.");
  }
  if (new Set(cleaned).size !== cleaned.length) {
    throw new Error("Poll options must be unique.");
  }
  const count = Number(selectableCount) || 0;
  if (count < 0 || count > cleaned.length) {
    throw new Error("Poll selectableCount must be between 0 and the number of options.");
  }
  if (messageSecret && messageSecret.length !== 32) {
    throw new Error("Poll messageSecret must be 32 bytes.");
  }

  return {
    poll: {
      name: question,
      values: cleaned,
      selectableCount: count,
      toAnnouncementGroup: !!toAnnouncementGroup,
      messageSecret: messageSecret || crypto.randomBytes(32),
    },
  };
}

function formatPollResults(results = [], showVoters = false) {
  if (!results.length) return "No votes yet.";
  return results
    .map((r) => `• ${r.name}: ${r.voters.length}${showVoters && r.voters.length ? ` (${r.voters.join(", ")})` : ""}`)
    .join("\n");
}

/* -------------------------------------------------------------------------- */
/* Interactive messages: buttons, lists, forms                                */
/* -------------------------------------------------------------------------- */

/**
 * Creates a native-flow button payload.
 * @param {string} name - quick_reply | url | phone_number | copy | flow | payment | send_location | ...
 * @param {object} params - buttonParamsJson fields
 */
function buildFlowButton(name, params) {
  return {
    name,
    buttonParamsJson: JSON.stringify(params),
  };
}

/** Normalizes shorthand native-flow button names/params to current WhatsApp names. */
function normalizeNativeFlowButton(button) {
  const name = button.name;
  let params = {};
  try {
    params = typeof button.buttonParamsJson === "string"
      ? JSON.parse(button.buttonParamsJson)
      : (button.buttonParamsJson || {});
  } catch {
    params = {};
  }

  if (name === "url" || name === "cta_url") {
    return buildFlowButton("cta_url", {
      ...params,
      url: params.url || params.link,
    });
  }
  if (name === "copy" || name === "cta_copy") {
    return buildFlowButton("cta_copy", {
      ...params,
      copy_code: params.copy_code || params.copy_text,
    });
  }
  if (name === "phone_number" || name === "cta_call") {
    return buildFlowButton("cta_call", {
      ...params,
      phone_number: params.phone_number || params.phoneNumber,
    });
  }
  return button;
}

/**
 * Modern interactive message with native-flow buttons (max 3 per WhatsApp limits).
 */
function buildInteractive({ header, title, subtitle, body, footer, buttons = [], messageVersion = 3 }) {
  if (!body && !header && !buttons.length) {
    throw new Error("Interactive message requires a body, header or buttons.");
  }
  if (buttons.length > 3) {
    throw new Error("WhatsApp allows at most 3 buttons per interactive message.");
  }
  const message = {
    nativeFlowMessage: { buttons: buttons.map(normalizeNativeFlowButton), messageVersion },
  };
  if (body) {
    message.body = { text: body };
  }
  if (header || title || subtitle) {
    message.header = { title: header || title || "", subtitle };
  }
  if (footer) {
    message.footer = { text: footer };
  }
  return { interactiveMessage: message };
}

/**
 * Quick-reply buttons (up to 3) using the modern native-flow interactive format.
 * Legacy buttonsMessage is dropped by current WhatsApp clients.
 */
function buildButtons({ text, footer, title, buttons = [], headerType = 1 }) {
  if (!text) throw new Error("Buttons message requires text.");
  if (buttons.length > 3) throw new Error("WhatsApp allows at most 3 buttons.");
  return buildInteractive({
    title: title || undefined,
    body: text,
    footer,
    buttons: buttons.map((b) => buildFlowButton("quick_reply", {
      id: b.id || String(b.displayText || b.text).toLowerCase().replace(/\s+/g, "_"),
      display_text: b.displayText || b.text,
    })),
  });
}

function buildList({ title, description, buttonText = "Select", footer, sections = [] }) {
  if (!title || !sections.length) throw new Error("List message requires a title and sections.");
  return {
    listMessage: {
      title,
      description,
      buttonText,
      footerText: footer,
      listType: 1, // SINGLE_SELECT
      sections: sections.map((s) => ({
        title: s.title,
        rows: (s.rows || []).map((r) => ({
          rowId: r.id || r.rowId || String(r.title).toLowerCase().replace(/\s+/g, "_"),
          title: r.title,
          description: r.description,
        })),
      })),
    },
  };
}

/**
 * Form builder: uses a Meta Flow when flowId is configured, otherwise returns
 * interactive quick-reply buttons representing the form fields (in-chat form).
 */
function buildForm({ title = "Form", description = "", fields = [], flowId, flowToken, submitButtonText = "Submit" }) {
  if (!fields.length && !flowId) throw new Error("Form requires fields or a flowId.");

  if (flowId) {
    const button = buildFlowButton("flow", {
      display_text: submitButtonText,
      id: "form",
      flow_id: flowId,
      flow_token: flowToken || "",
      flow_action: "navigate",
      screen: "Form",
      layout: {
        type: "SingleColumnLayout",
        children: fields.map((f) => ({
          type: "TextInput",
          name: f.name,
          label: f.label || f.name,
          required: !!f.required,
          input_type: f.type === "number" ? "numeric" : "text",
        })),
      },
    });
    return buildInteractive({ title, body: description, buttons: [button] });
  }

  const fieldLines = fields.map((f, i) => `${i + 1}. ${f.label || f.name}${f.required ? " *" : ""}`).join("\n");
  const buttons = fields.slice(0, 3).map((f, i) => ({
    id: `field_${f.name}`,
    displayText: `${i + 1}. ${f.label || f.name}`,
  }));
  return buildButtons({
    text: `*${title}*\n\n${description ? description + "\n\n" : ""}${fieldLines}\n\nReply with the answers in order (separated by ";") or tap a field to start.`,
    footer: "Powered by Nexos Bot",
    buttons,
  });
}

/* -------------------------------------------------------------------------- */
/* Events                                                                     */
/* -------------------------------------------------------------------------- */

function toUnixSeconds(value) {
  const date = value instanceof Date ? value : new Date(value);
  const seconds = Math.floor(date.getTime() / 1000);
  if (!Number.isFinite(seconds)) throw new Error(`Invalid event date: ${value}`);
  return seconds;
}

/**
 * Builds a WhatsApp native EventMessage.
 * startTime / endTime accept Date, ISO string or Unix seconds.
 */
function buildEvent({ name, description, startTime, endTime, location, joinLink, isCanceled = false, extraGuestsAllowed = false }) {
  if (!name) throw new Error("Event requires a name.");
  if (!startTime) throw new Error("Event requires a startTime.");
  const start = typeof startTime === "number" && startTime < 1e11 ? startTime : toUnixSeconds(startTime);
  const end = endTime ? (typeof endTime === "number" && endTime < 1e11 ? endTime : toUnixSeconds(endTime)) : start + 3600;
  if (end <= start) throw new Error("Event endTime must be after startTime.");

  return {
    eventMessage: {
      name,
      description,
      startTime: start,
      endTime: end,
      location,
      joinLink,
      isCanceled: !!isCanceled,
      extraGuestsAllowed: !!extraGuestsAllowed,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Payments: Pix, Boleto, payment links, WhatsApp Pay requests                */
/* -------------------------------------------------------------------------- */

function buildPixPayment({ pixKey, pixKeyType = "random", amount = 0, merchantName = "Merchant", merchantCity = "City", description = "", currency = "BRL", displayText = "Pagar com Pix" }) {
  if (!pixKey && !amount) throw new Error("Pix payment requires a pixKey or an amount.");
  const buttons = [];
  if (pixKey) {
    buttons.push(buildFlowButton("copy", { display_text: `Copiar chave Pix (${pixKey})`, copy_text: pixKey }));
    buttons.push(buildFlowButton("payment", {
      display_text: displayText,
      currency,
      amount,
      pix: {
        key: pixKey,
        key_type: pixKeyType,
        merchant_name: merchantName,
        merchant_city: merchantCity,
        transaction_description: description,
      },
    }));
  } else {
    buttons.push(buildFlowButton("payment", { display_text: displayText, currency, amount }));
  }
  return buildInteractive({
    title: "Pagamento via Pix",
    body: buildPixDetailsText({ pixKey, pixKeyType, amount, merchantName, merchantCity, description, currency }),
    buttons,
  });
}

function buildPixDetailsText({ pixKey, pixKeyType, amount, merchantName, merchantCity, description, currency = "BRL" }) {
  const lines = ["💠 *Pix*"];
  if (merchantName) lines.push(`• Recebedor: ${merchantName}${merchantCity ? ` (${merchantCity})` : ""}`);
  if (pixKey) lines.push(`• Chave (${pixKeyType}): ${pixKey}`);
  if (description) lines.push(`• Descrição: ${description}`);
  if (amount) lines.push(`• Valor: ${currency} ${Number(amount).toFixed(2)}`);
  return lines.join("\n");
}

function buildBoletoPayment({ digitableLine, url, amount = 0, dueDate, currency = "BRL", displayText = "Abrir boleto" }) {
  if (!digitableLine && !url) throw new Error("Boleto requires a digitableLine or url.");
  const buttons = [];
  if (digitableLine) {
    buttons.push(buildFlowButton("copy", { display_text: "Copiar linha digitável", copy_text: digitableLine }));
  }
  if (url) {
    buttons.push(buildFlowButton("url", { display_text: displayText, link: url }));
  }
  const lines = ["🧾 *Boleto*"];
  if (digitableLine) lines.push(`• Linha digitável: ${digitableLine}`);
  if (dueDate) lines.push(`• Vencimento: ${dueDate}`);
  if (amount) lines.push(`• Valor: ${currency} ${Number(amount).toFixed(2)}`);
  if (url) lines.push(`• Link: ${url}`);
  return buildInteractive({ title: "Pagamento via Boleto", body: lines.join("\n"), buttons });
}

/**
 * Combined payment options: Pix, Boleto, payment link and "other methods".
 * Native flow buttons are limited to 3; extra options are included in body text.
 */
function buildPaymentButtons({ pix, boleto, paymentLink, currency = "BRL", amount = 0 }) {
  const buttons = [];
  const lines = ["💳 *Opções de pagamento*"];

  if (pix?.pixKey || amount) {
    buttons.push(buildFlowButton("payment", {
      display_text: "Pagar com Pix",
      currency: pix?.currency || currency,
      amount: pix?.amount ?? amount,
      pix: {
        key: pix?.pixKey,
        key_type: pix?.pixKeyType || "random",
        merchant_name: pix?.merchantName,
        merchant_city: pix?.merchantCity,
      },
    }));
    if (pix?.pixKey) lines.push(`• Pix: ${pix.pixKey}`);
  }

  if (boleto?.url) {
    buttons.push(buildFlowButton("url", { display_text: "Pagar boleto", link: boleto.url }));
  } else if (boleto?.digitableLine) {
    buttons.push(buildFlowButton("copy", { display_text: "Copiar boleto", copy_text: boleto.digitableLine }));
  }
  if (boleto?.digitableLine) lines.push(`• Boleto: ${boleto.digitableLine}`);

  if (paymentLink) {
    buttons.push(buildFlowButton("url", { display_text: "Outro método / Link de pagamento", link: paymentLink }));
    lines.push(`• Link: ${paymentLink}`);
  } else if (buttons.length < 3) {
    buttons.push(buildFlowButton("quick_reply", {
      display_text: "Outras formas de pagamento",
      id: "other_payment",
    }));
  }

  if (amount) lines.push(`• Valor: ${currency} ${Number(amount).toFixed(2)}`);
  return buildInteractive({ title: "Pagamento", body: lines.join("\n"), footer: "Escolha uma opção abaixo", buttons });
}

/** WhatsApp Pay native payment request (proto.requestPaymentMessage). */
function buildPaymentRequest({ amount, currency = "BRL", note = "", requestFrom, expiryTimestamp }) {
  const numeric = Number(amount);
  if (!Number.isFinite(numeric) || numeric <= 0) throw new Error("Payment request requires a positive amount.");
  return {
    requestPaymentMessage: {
      amount1000: Math.round(numeric * 1000),
      currencyCodeIso4217: currency,
      requestFrom,
      amount: { currencyCode: currency, value: String(numeric) },
      noteMessage: note ? { conversation: note } : undefined,
      expiryTimestamp,
    },
  };
}

/** WhatsApp Pay native payment invite (proto.paymentInviteMessage). */
function buildPaymentInvite({ serviceType = 1, expiryTimestamp } = {}) {
  return {
    paymentInviteMessage: {
      serviceType,
      expiryTimestamp,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Convenience senders                                                        */
/* -------------------------------------------------------------------------- */

const sendText = (sock, jid, text, options) => sendContent(sock, jid, buildText(text, options), options);
const sendImage = (sock, jid, media, options) => sendContent(sock, jid, buildImage(media, options), options);
const sendVideo = (sock, jid, media, options) => sendContent(sock, jid, buildVideo(media, options), options);
const sendGif = (sock, jid, media, options) => sendContent(sock, jid, buildGif(media, options), options);
const sendVideoNote = (sock, jid, media, options) => sendContent(sock, jid, buildVideoNote(media, options), options);
const sendViewOnce = (sock, jid, type, media, options) => sendContent(sock, jid, buildViewOnce(type, media, options), options);
const sendDocument = (sock, jid, media, fileName, mimetype, options) => sendContent(sock, jid, buildDocument(media, fileName, mimetype, options), options);
const sendPdf = (sock, jid, media, options) => sendContent(sock, jid, buildPdf(media, options), options);
const sendAudio = (sock, jid, media, options) => sendContent(sock, jid, buildAudio(media, options), options);
const sendVoiceNote = (sock, jid, media, options) => sendContent(sock, jid, buildVoiceNote(media, options), options);
const sendSticker = (sock, jid, media, options) => sendContent(sock, jid, buildSticker(media, options), options);
const sendPoll = (sock, jid, params, options) => sendContent(sock, jid, buildPoll(params), options);
const sendEvent = (sock, jid, params, options) => sendContent(sock, jid, buildEvent(params), options);
const sendButtons = (sock, jid, params, options) => sendContent(sock, jid, buildButtons(params), options);
const sendList = (sock, jid, params, options) => sendContent(sock, jid, buildList(params), options);
const sendInteractive = (sock, jid, params, options) => sendContent(sock, jid, buildInteractive(params), options);
const sendForm = (sock, jid, params, options) => sendContent(sock, jid, buildForm(params), options);
const sendPaymentButtons = (sock, jid, params, options) => sendContent(sock, jid, buildPaymentButtons(params), options);
const sendPix = (sock, jid, params, options) => sendContent(sock, jid, buildPixPayment(params), options);
const sendBoleto = (sock, jid, params, options) => sendContent(sock, jid, buildBoletoPayment(params), options);
const sendPaymentRequest = (sock, jid, params, options) => sendContent(sock, jid, buildPaymentRequest(params), options);

module.exports = {
  RAW_PROTO_KEYS,
  isRawProtoContent,
  sendRawMessage,
  sendContent,
  buildText,
  buildImage,
  buildVideo,
  buildGif,
  buildVideoNote,
  buildViewOnce,
  buildDocument,
  buildPdf,
  buildAudio,
  buildVoiceNote,
  buildSticker,
  buildLocation,
  buildContact,
  buildReaction,
  buildForward,
  buildDelete,
  buildEdit,
  buildPoll,
  formatPollResults,
  buildFlowButton,
  buildInteractive,
  buildButtons,
  buildList,
  buildForm,
  buildEvent,
  buildPixPayment,
  buildPixDetailsText,
  buildBoletoPayment,
  buildPaymentButtons,
  buildPaymentRequest,
  buildPaymentInvite,
  sendText,
  sendImage,
  sendVideo,
  sendGif,
  sendVideoNote,
  sendViewOnce,
  sendDocument,
  sendPdf,
  sendAudio,
  sendVoiceNote,
  sendSticker,
  sendPoll,
  sendEvent,
  sendButtons,
  sendList,
  sendInteractive,
  sendForm,
  sendPaymentButtons,
  sendPix,
  sendBoleto,
  sendPaymentRequest,
};
