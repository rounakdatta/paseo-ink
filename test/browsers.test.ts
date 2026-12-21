import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A localStorage that can refuse writes, shared like a real one between windows of one app. */
class FakeStorage {
  readonly items = new Map<string, string>();
  refuse = false;
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.refuse) throw new Error("QuotaExceededError");
    this.items.set(key, value);
  }
}

const globals = globalThis as unknown as { localStorage?: FakeStorage };
let storage: FakeStorage;

/** A fresh copy of the module: one app window. */
async function window() {
  vi.resetModules();
  return import("../client/browsers");
}

beforeEach(() => {
  storage = new FakeStorage();
  globals.localStorage = storage;
});
afterEach(() => {
  delete globals.localStorage;
});

describe("what the app remembers about each chat's canvas", () => {
  it("remembers a chat's board tab for that board only, and keeps it across a restart", async () => {
    const first = await window();
    first.rememberBrowser("a", "br-1", "https://ink/a");
    const again = await window();
    expect(again.rememberedBrowser("a", "https://ink/a")).toBe("br-1");
    expect(again.rememberedBrowser("a", "https://ink/other")).toBeNull();
    expect(again.boardOwners().get("br-1")).toBe("a");
  });

  it("keeps the tab of a board a chat no longer uses known, so it goes with the pane", async () => {
    const app = await window();
    app.rememberBrowser("a", "br-1", "https://ink/a");
    app.rememberBrowser("a", "br-2", "https://ink/a2");
    expect([...app.knownBrowsers()].sort()).toEqual(["br-1", "br-2"]);
    expect(app.boardOwners().has("br-1")).toBe(false);
    app.forgetChat("a");
    expect([...app.knownBrowsers()].sort()).toEqual(["br-1", "br-2"]);
    expect(app.rememberedBrowser("a", "https://ink/a2")).toBeNull();
  });

  it("brings back a canvas never shown here, or put away by the plugin, and not one the user closed", async () => {
    const app = await window();
    expect(app.bringsBack("a")).toBe(true);
    app.markSeen("a");
    expect(app.bringsBack("a")).toBe(false);
    app.markRestore(["a"]);
    expect(app.bringsBack("a")).toBe(true);
    app.markSeen("a");
    expect(app.bringsBack("a")).toBe(false);
    // Turned off: it starts over.
    app.forgetChat("a");
    expect(app.bringsBack("a")).toBe(true);
  });

  it("reads what 0.1.1 stored as boards already shown", async () => {
    storage.items.set("paseo-ink.browser-tabs", JSON.stringify({ a: { browserId: "br-old", boardUrl: "https://ink/a" }, junk: 3 }));
    const app = await window();
    expect(app.rememberedBrowser("a", "https://ink/a")).toBe("br-old");
    expect(app.bringsBack("a")).toBe(false);
    expect(app.boardOwners().size).toBe(1);
  });

  it("does not undo what another window wrote", async () => {
    const one = await window();
    one.markSeen("x");
    const two = await window();
    two.rememberBrowser("a", "br-two", "https://ink/a");
    one.rememberBrowser("b", "br-one", "https://ink/b");
    const fresh = await window();
    expect(fresh.rememberedBrowser("a", "https://ink/a")).toBe("br-two");
    expect(fresh.rememberedBrowser("b", "https://ink/b")).toBe("br-one");
  });

  it("keeps changes in memory, deletions included, when the store refuses writes", async () => {
    const app = await window();
    app.rememberBrowser("a", "br-1", "https://ink/a");
    storage.refuse = true;
    app.markRestore(["a"]);
    expect(app.bringsBack("a")).toBe(true);
    app.forgetChat("a");
    expect(app.rememberedBrowser("a", "https://ink/a")).toBeNull();
    expect(app.knownBrowsers().has("br-1")).toBe(true);
    app.rememberBrowser("a", "br-2", "https://ink/a");
    expect(app.rememberedBrowser("a", "https://ink/a")).toBe("br-2");
  });

  it("works from memory alone where there is no localStorage", async () => {
    delete globals.localStorage;
    const app = await window();
    app.rememberBrowser("a", "br-1", "https://ink/a");
    expect(app.rememberedBrowser("a", "https://ink/a")).toBe("br-1");
    expect(app.bringsBack("a")).toBe(false);
  });
});
