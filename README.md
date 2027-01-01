[![Node.js](https://img.shields.io/badge/node-%3E%3D18.0.0-brightgreen?style=flat-square&color=cyan)](https://nodejs.org/)
[![GitHub code](https://img.shields.io/github/languages/code-size/nexoslabs/bot-whatsapp-template.svg?logo=github&style=flat-square&color=cyan)](https://github.com/nexoslabs/bot-whatsapp-template)
[![GitHub stars](https://img.shields.io/github/stars/nexoslabs/bot-whatsapp-template.svg?logo=github&style=flat-square&color=cyan)](https://github.com/nexoslabs/bot-whatsapp-template)
[![GitHub issues](https://img.shields.io/github/issues/nexoslabs/bot-whatsapp-template?logo=github&style=flat-square&color=cyan)](https://github.com/nexoslabs/bot-whatsapp-template)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?logo=github&style=flat-square&color=cyan)](./LICENSE)

# WhatsApp Bot (Baileys) 🤖

This is a simple and powerful WhatsApp bot template built using the [Baileys](https://github.com/WhiskeySockets/Baileys) library, an unofficial WhatsApp Web API for Node.js. It allows you to automate replies, handle user messages, and create intelligent bot logic.

> ⚠️ **Disclaimer:** This bot uses an **unofficial API**. It may violate WhatsApp’s Terms of Service and is not recommended for production or commercial use. Use at your own risk.

---

## ✨ Features

- 🔐 **Two login methods**: QR code or pairing code (phone-number based, `XXXX-XXXX`)
- 🔄 **Robust connection lifecycle**: disconnect-reason classification, exponential backoff with jitter, session-reset recovery, single-instance guard and graceful shutdown
- ⚙️ **Improved socket**: persistent caches (media, retry counters, devices, group metadata, calls), in-memory message store for retries and poll updates, history-sync callback fix
- 📤 **Rich and Interactive list messages**: image, video, GIF, video note (PTV), view-once image/video, PDF & documents, audio & voice notes, stickers, locations, contacts, reactions, replies/quotes, forwards, edits and deletes
- 🗳️ **Enhanced polls**: multi-select, announcement-group polls and 32-byte secret
- 📡 **Structured event handlers** for reactions, poll votes, receipts, calls, presence, history sync and group requests
- 🧩 **File-based plugins**: drop a `.js` file in `commands/` or `events/` and it loads automatically

---

## 📦 Requirements

- Node.js v18 or later (Node 20+ recommended)
- WhatsApp account (not banned)
- Terminal/Command prompt

---

## 📥 Installation

### 1. Clone the repository

```bash
git clone https://github.com/nexoslabs/bot-whatsapp-template.git
cd bot-whatsapp-template
```

### 2. Install dependencies

```bash
npm install
```

### 3. Start the bot

```bash
npm start
```

### Login with QR code (default)

Open WhatsApp on your phone → **Linked Devices** → **Link a device** → scan the QR printed in the terminal.

### Login with a pairing code

Set `bot.auth.mode: pairing` and `bot.auth.phoneNumber` in `bot.yml` (digits only, with country code), or use environment variables:

```bash
AUTH_MODE=pairing 
PHONE_NUMBER=5511999999999
```

The bot prints a formatted code like `ABCD-EFGH`. In WhatsApp go to **Linked Devices → Link a device → Pair with phone number** and enter it. Once authenticated, credentials are stored in `auth_info/` and reused on subsequent starts.

---

## ⚙️ Configuration (`bot.yml`)

| Section | Key | Description |
| --- | --- | --- |
| `bot` | `prefix` | Command prefix (default `>`) |
| `bot` | `online`, `history`, `welcomeMessage` | Presence, history sync, one-time self-DM on connect |
| `bot.auth` | `mode` | `qr` or `pairing` |
| `bot.auth` | `phoneNumber` | Phone with country code for pairing mode |
| `bot.auth` | `dir`, `clearOnLogout`, `badSessionResetAfter` | Credentials directory; auto-clear on logout; consecutive code-500 closes before clearing auth (`0` = never) |
| `bot.reconnect` | `maxAttempts`, `baseDelayMs`, `maxDelayMs` | Exponential backoff settings (`0` = unlimited) |
| `bot.calls` | `reject` | Automatically reject incoming calls |
| `bot.socket` | `connectTimeoutMs`, `keepAliveIntervalMs`, `defaultQueryTimeoutMs`, `retryRequestDelayMs`, `maxMsgRetryCount`, `cacheSize` | Socket tuning |
| `logging` | `level`, `logToFile`, `colorize` | Log level, plain-text file output (`logs/bot.log`) and ANSI colors |

Environment overrides: `AUTH_MODE`, `PHONE_NUMBER`, `AUTH_DIR`, `BOT_PREFIX`, `LOG_LEVEL`.

---

## 💬 Commands

Prefix is `>` by default (configurable). Run `>help` for the live list, or `>help <command>` for usage.

| Command | Description |
| --- | --- |
| `>hi`, `>time`, `>ping`, `>help` | Basics & diagnostics |
| `>image [url] [caption]` | Image message |
| `>video [url] [caption]` | Video message |
| `>gif [url]` | Animated GIF (MP4 with `gifPlayback`) |
| `>ptv [url]` | Video note (PTV) |
| `>viewonce image\|video [url] [caption]` | View-once media |
| `>pdf [url] [fileName]` | PDF document (generates a valid sample PDF offline when no URL is given) |
| `>audio [url] [--ptt]` | Audio or voice note |
| `>sticker [url] [--animated]` | Sticker |
| `>location <lat> <lng> [name] [address]` | Location pin |
| `>contact <name> <phone>` | Contact vCard |
| `>react <emoji>` | React to a quoted message |
| `>list` | Selectable list message |
| `>poll Question? A; B [--select N] [--announcement]` | Poll creation |

### Reusing message builders in your own commands

`messages.js` exports pure builders and matching senders:

```js
const {
  sendVideoNote, sendViewOnce, sendPdf, sendPoll, sendList,
} = require("./messages");

await sendViewOnce(sock, jid, "image", { url: "https://example.com/pic.jpg" }, { caption: "Only once!" });
await sendPoll(sock, jid, { name: "Lunch?", values: ["Pizza", "Sushi"], selectableCount: 1 });
await sendList(sock, jid, { title: "Menu", buttonText: "Open", sections: [{ title: "A", rows: [{ id: "one", title: "One" }] }] });
```

High-level content (media, polls, reactions, text) goes through `sock.sendMessage`; raw protobuf messages (`interactiveMessage`, `listMessage`, `eventMessage`, `requestPaymentMessage`, `paymentInviteMessage`) go through `generateWAMessageFromContent` + `sock.relayMessage` via `sendContent`/`sendRawMessage`. Interactive and list messages include the binary `biz` (and `bot`) wrapper nodes WhatsApp requires to render them.

---

## 🧪 Tests

```bash
npm test
```

Runs unit tests for config/utils, caches & socket options, message builders, connection lifecycle, command handlers and poll aggregation — no WhatsApp connection required.

---

## ☁️ Deployment

You can deploy your bot on platforms like:

* [Railway](https://railway.app)
* [Render](https://render.com)
* \[VPS (DigitalOcean, AWS, etc.)]

Use `AUTH_MODE=pairing PHONE_NUMBER=...` when a terminal QR scan isn't practical.

---

## ⚠️ Disclaimer

This bot uses an unofficial WhatsApp API via Web scraping (like WhatsApp Web). Your number may be banned if used incorrectly. Do **NOT** use this bot for:

* Bulk messaging
* Spamming
* Commercial purposes

---

## 🤝 Contributing

We ❤️ contributions! Follow these steps to contribute:

1. 🍴 **Fork** the repository
2. 🌿 **Create** a new branch (`git checkout -b feature/AmazingFeature`)
3. 💾 **Commit** your changes (`git commit -m 'Add some AmazingFeature'`)
4. 🚀 **Push** to the branch (`git push origin feature/AmazingFeature`)
5. 🔃 **Open a Pull Request**

📖 _See our [Contribution Guidelines](CONTRIBUTING.md) for more details._

---

## 📄 License

This project is licensed under the **MIT License**. See the [LICENSE](LICENSE) file for details.

---

## 📬 Contact & Community

💬 Join us on **Discord**: [Click Here](https://discord.gg/H7pVc9aUK2)  
🐦 **Follow on Twitter**: [@nexoslabs](https://twitter.com/nexoslabs)  
📧 **Email**: [contact@nexoscreation.tech](mailto:contact@nexoscreation.tech)

If you find this project helpful, please consider **starring ⭐ the repository** or **sponsoring 💖 on GitHub**!

<p align="center">
  Created with ❤️ by <a href="https://github.com/nexoslabs">@nexoslabs</a>
</p>
