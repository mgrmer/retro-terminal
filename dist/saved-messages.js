export const MESSAGE_STORAGE_PREFIX = "retro-terminal.saved-message.v1.";

const alignments = new Set(["left", "center", "right"]);

function isSavedMessage(record, id) {
  return record?.id === id &&
    typeof record.name === "string" && record.name.trim().length > 0 &&
    typeof record.message === "string" && record.message.trim().length > 0 &&
    typeof record.statusLine === "string" && typeof record.bottomLine === "string" &&
    alignments.has(record.statusAlign) && alignments.has(record.bottomAlign);
}

export function loadSavedMessages() {
  const storage = globalThis.localStorage;
  const messages = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(MESSAGE_STORAGE_PREFIX)) continue;

    const id = key.slice(MESSAGE_STORAGE_PREFIX.length);
    const saved = storage.getItem(key);
    if (!id || saved === null) continue;

    let record;
    try {
      record = JSON.parse(saved);
    } catch (error) {
      if (error instanceof SyntaxError) continue;
      throw error;
    }
    if (isSavedMessage(record, id)) messages.push(record);
  }
  return messages.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

export function saveSavedMessage({ name, message, statusLine, bottomLine, statusAlign, bottomAlign }) {
  const id = globalThis.crypto.randomUUID();
  const record = { id, name, message, statusLine, bottomLine, statusAlign, bottomAlign };
  globalThis.localStorage.setItem(MESSAGE_STORAGE_PREFIX + id, JSON.stringify(record));
  return record;
}
