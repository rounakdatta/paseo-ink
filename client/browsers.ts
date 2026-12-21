// What this app remembers about each chat's canvas: the browser tab showing its board, with the
// board it was opened for, so a second tap on the pill brings back the same tab and a new board never
// reuses the old one's; whether this app has shown the canvas at all; and whether the plugin put it
// away itself, because you went to a chat without one. A canvas put away that way comes back with its
// chat, and so does one never shown here yet; one you closed stays closed.
//
// Kept in localStorage on desktop, one change at a time so two windows do not undo each other, and in
// memory where there is no localStorage or it refuses a write. No runtime imports, so tests can load it.

declare const globalThis: { localStorage?: { getItem(key: string): string | null; setItem(key: string, value: string): void } };

interface Entry {
  browserId?: string;
  boardUrl?: string;
  /** This app has shown the chat's canvas. */
  seen?: true;
  /** The plugin put this chat's canvas away itself. */
  restore?: true;
}

const CHATS = "paseo-ink.browser-tabs";
/** Tabs of boards a chat no longer uses, still known as canvases so they go with the pane. */
const RETIRED = "paseo-ink.retired-tabs";
const MAX_RETIRED = 50;

/** Changes the store could not keep, over what it holds; null is a deletion. */
const overlay = new Map<string, Entry | null>();
let retiredOverlay: string[] | null = null;

function store() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function parseChats(raw: string | null | undefined): Record<string, Entry> {
  try {
    const parsed = JSON.parse(raw ?? "{}") as Record<string, unknown>;
    const chats: Record<string, Entry> = {};
    for (const [agentId, value] of Object.entries(parsed)) {
      if (!value || typeof value !== "object") continue;
      const { browserId, boardUrl, seen, restore } = value as Record<string, unknown>;
      const entry: Entry = {};
      // Entries from before 0.1.2 hold only the tab: its board was shown.
      if (typeof browserId === "string" && typeof boardUrl === "string") Object.assign(entry, { browserId, boardUrl, seen: true });
      if (seen === true) entry.seen = true;
      if (restore === true) entry.restore = true;
      if (entry.browserId || entry.seen || entry.restore) chats[agentId] = entry;
    }
    return chats;
  } catch {
    return {};
  }
}

function parseRetired(raw: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(raw ?? "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function readChats(): Record<string, Entry> {
  let chats: Record<string, Entry> = {};
  try {
    chats = parseChats(store()?.getItem(CHATS));
  } catch {
    // Nothing stored that can be read: what this run of the app knows is all there is.
  }
  for (const [agentId, entry] of overlay) {
    if (entry) chats[agentId] = entry;
    else delete chats[agentId];
  }
  return chats;
}

function readRetired(): string[] {
  if (retiredOverlay) return retiredOverlay;
  try {
    return parseRetired(store()?.getItem(RETIRED));
  } catch {
    return [];
  }
}

function writeChat(agentId: string, entry: Entry | null): void {
  const local = store();
  if (local) {
    try {
      // Read afresh: another window may have changed another chat since.
      const chats = parseChats(local.getItem(CHATS));
      if (entry) chats[agentId] = entry;
      else delete chats[agentId];
      local.setItem(CHATS, JSON.stringify(chats));
      overlay.delete(agentId);
      return;
    } catch {
      // Kept in memory below.
    }
  }
  overlay.set(agentId, entry);
}

function retire(browserId: string): void {
  const retired = [...readRetired().filter((id) => id !== browserId), browserId].slice(-MAX_RETIRED);
  const local = store();
  if (local) {
    try {
      local.setItem(RETIRED, JSON.stringify(retired));
      retiredOverlay = null;
      return;
    } catch {
      // Kept in memory below.
    }
  }
  retiredOverlay = retired;
}

/** Every browser tab opened for some chat's board, the boards they no longer use included. */
export function knownBrowsers(): Set<string> {
  const current = Object.values(readChats()).flatMap((entry) => (entry.browserId ? [entry.browserId] : []));
  return new Set([...current, ...readRetired()]);
}

/** Which chat each browser tab shows the current board of. */
export function boardOwners(): Map<string, string> {
  const owners = new Map<string, string>();
  for (const [agentId, entry] of Object.entries(readChats())) if (entry.browserId) owners.set(entry.browserId, agentId);
  return owners;
}

/** The browser tab that showed this chat's board, if it was this board. */
export function rememberedBrowser(agentId: string, boardUrl: string): string | null {
  const entry = readChats()[agentId];
  return entry?.browserId && entry.boardUrl === boardUrl ? entry.browserId : null;
}

/** The chat's board is in this tab now. */
export function rememberBrowser(agentId: string, browserId: string, boardUrl: string): void {
  const previous = readChats()[agentId];
  if (previous?.browserId && previous.browserId !== browserId) retire(previous.browserId);
  writeChat(agentId, { browserId, boardUrl, seen: true });
}

/** Shown here, and nothing to bring back: the chat's canvas is on show, or the user put it away. */
export function markSeen(agentId: string): void {
  const entry = readChats()[agentId];
  if (entry?.seen && !entry.restore) return;
  const { restore: _restore, ...rest } = entry ?? {};
  writeChat(agentId, { ...rest, seen: true });
}

/** The plugin put these chats' canvases away itself: they come back with their chats. */
export function markRestore(agentIds: Iterable<string>): void {
  const chats = readChats();
  for (const agentId of agentIds) {
    if (chats[agentId]?.restore) continue;
    writeChat(agentId, { ...chats[agentId], restore: true });
  }
}

/** Whether the chat's canvas comes back when it takes focus: put away by the plugin, or never shown here. */
export function bringsBack(agentId: string): boolean {
  const entry = readChats()[agentId];
  return !entry?.seen || entry.restore === true;
}

/** The chat's canvas is off: all of this starts over. Its tab stays known, so it goes with the pane. */
export function forgetChat(agentId: string): void {
  const entry = readChats()[agentId];
  if (!entry) return;
  if (entry.browserId) retire(entry.browserId);
  writeChat(agentId, null);
}
