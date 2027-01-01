/**
 * In-memory caches and message store for the Baileys socket.
 * Implements the CacheStore interface expected by Baileys (get/set/del/flushAll)
 * and keeps recent messages so failed sends and poll vote updates can be resolved.
 */
const { updateMessageWithPollUpdate, getAggregateVotesInPollMessage } = require("@whiskeysockets/baileys");

/**
 * @param {number} [maxEntries]
 * @param {number} [ttlMs] - optional entry lifetime in milliseconds
 */
function createCacheStore(maxEntries = 1000, ttlMs = 0) {
  const map = new Map();

  return {
    get(key) {
      const entry = map.get(key);
      if (!entry) return undefined;
      if (entry.expiresAt && Date.now() > entry.expiresAt) {
        map.delete(key);
        return undefined;
      }
      // Refresh recency for LRU eviction
      map.delete(key);
      map.set(key, entry);
      return entry.value;
    },
    set(key, value) {
      if (map.has(key)) map.delete(key);
      map.set(key, {
        value,
        expiresAt: ttlMs > 0 ? Date.now() + ttlMs : 0,
      });
      while (map.size > maxEntries) {
        const oldest = map.keys().next().value;
        map.delete(oldest);
      }
    },
    del(key) {
      map.delete(key);
    },
    flushAll() {
      map.clear();
    },
    get size() {
      return map.size;
    },
  };
}

function createMessageStore(maxMessages = 1000) {
  const messages = new Map();
  const pollUpdates = new Map();

  function saveMessage(msg) {
    const id = msg?.key?.id;
    if (!id) return;
    if (messages.has(id)) messages.delete(id);
    messages.set(id, msg);
    while (messages.size > maxMessages) {
      const oldest = messages.keys().next().value;
      messages.delete(oldest);
      pollUpdates.delete(oldest);
    }
  }

  function getMessage(key) {
    if (!key?.id) return undefined;
    const msg = messages.get(key.id);
    if (!msg) return undefined;
    if (key.remoteJid && msg.key?.remoteJid && msg.key.remoteJid !== key.remoteJid) return undefined;
    if (typeof key.fromMe === "boolean" && msg.key.fromMe !== key.fromMe) return undefined;
    return msg;
  }

  /** Baileys getMessage callback expects proto.IMessage, not a WAMessage */
  function loadMessage(key) {
    return getMessage(key)?.message;
  }

  function deleteMessage(key) {
    if (key?.id) {
      messages.delete(key.id);
      pollUpdates.delete(key.id);
    }
  }

  function updateMessage({ key, update }) {
    if (!key?.id) return;
    let msg = messages.get(key.id);
    if (update?.message) {
      if (!msg) {
        msg = { key, message: update.message };
      } else {
        msg.message = update.message;
      }
      saveMessage(msg);
    }
    if (Array.isArray(update?.pollUpdates) && update.pollUpdates.length) {
      for (const pollUpdate of update.pollUpdates) {
        recordPollUpdate(pollUpdate);
      }
    }
  }

  function recordPollUpdate(pollUpdate) {
    const pollId = pollUpdate?.pollUpdateMessageKey?.id;
    if (!pollId) return;
    if (!pollUpdates.has(pollId)) pollUpdates.set(pollId, []);
    const existing = pollUpdates.get(pollId) || [];
    const withoutAuthor = existing.filter(
      (u) => u.pollUpdateMessageKey?.participant !== pollUpdate.pollUpdateMessageKey?.participant &&
        u.pollUpdateMessageKey?.remoteJid !== pollUpdate.pollUpdateMessageKey?.remoteJid
    );
    if (pollUpdate.vote?.selectedOptions?.length) {
      withoutAuthor.push(pollUpdate);
    }
    pollUpdates.set(pollId, withoutAuthor);

    const pollMsg = messages.get(pollId);
    if (pollMsg) {
      updateMessageWithPollUpdate(pollMsg, pollUpdate);
    }
  }

  function getPollResults(pollId, meId) {
    const pollMsg = messages.get(pollId);
    if (!pollMsg) return undefined;
    const updates = pollUpdates.get(pollId) || pollMsg.pollUpdates || [];
    return getAggregateVotesInPollMessage({ ...pollMsg, pollUpdates: updates }, meId);
  }

  function findLatestPoll(chatId) {
    for (const msg of [...messages.values()].reverse()) {
      const m = msg.message || {};
      const isPoll = !!(m.poll || m.pollCreationMessage || m.pollCreationMessageV2 || m.pollCreationMessageV3);
      if (isPoll && (!chatId || msg.key?.remoteJid === chatId)) return msg;
    }
    return undefined;
  }

  return {
    saveMessage,
    getMessage,
    loadMessage,
    deleteMessage,
    updateMessage,
    recordPollUpdate,
    getPollResults,
    findLatestPoll,
    flush() {
      messages.clear();
      pollUpdates.clear();
    },
    get size() {
      return messages.size;
    },
  };
}

function createStore(options = {}) {
  const cacheSize = options.cacheSize || 1000;
  return {
    msgRetryCounterCache: createCacheStore(cacheSize),
    userDevicesCache: createCacheStore(cacheSize),
    callOfferCache: createCacheStore(cacheSize, 10 * 60 * 1000),
    placeholderResendCache: createCacheStore(cacheSize),
    groupMetadataCache: createCacheStore(cacheSize),
    mediaCache: createCacheStore(Math.min(cacheSize, 100)),
    messages: createMessageStore(cacheSize),
  };
}

module.exports = {
  createCacheStore,
  createMessageStore,
  createStore,
};
