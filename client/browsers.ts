// Which browser tab shows which chat's board. Remembered per app (localStorage on desktop, memory
// elsewhere) with the board it was opened for, so a second tap on the pill brings back the same tab,
// and a new board never reuses the old one's. No runtime imports, so tests can load it.

declare const globalThis: { localStorage?: { getItem(key: string): string | null; setItem(key: string, value: string): void } };

interface Remembered {
  browserId: string;
  boardUrl: string;
}

const memory = new Map<string, Remembered>();
const KEY = "paseo-ink.browser-tabs";

function readAll(): Record<string, Remembered> {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "{}") as Record<string, unknown>;
    const entries = Object.entries(raw).filter(
      (entry): entry is [string, Remembered] =>
        typeof (entry[1] as Remembered)?.browserId === "string" && typeof (entry[1] as Remembered)?.boardUrl === "string",
    );
    return Object.fromEntries(entries);
  } catch {
    return {};
  }
}

/** Every browser tab opened for some chat's board. */
export function knownBrowsers(): Set<string> {
  return new Set([...Object.values(readAll()), ...memory.values()].map((entry) => entry.browserId));
}

/** The browser tab that showed this chat's board, if it was this board. */
export function rememberedBrowser(agentId: string, boardUrl: string): string | null {
  const entry = memory.get(agentId) ?? readAll()[agentId];
  return entry && entry.boardUrl === boardUrl ? entry.browserId : null;
}

export function rememberBrowser(agentId: string, browserId: string, boardUrl: string): void {
  const entry = { browserId, boardUrl };
  memory.set(agentId, entry);
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify({ ...readAll(), [agentId]: entry }));
  } catch {
    // Memory alone is enough for this run of the app.
  }
}
