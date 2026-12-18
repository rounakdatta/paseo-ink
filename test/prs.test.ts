import { describe, expect, it } from "vitest";
import { chipFor, chipUpdates, fetchPrStates, parsePrUrl, prChips } from "../server/prs";

describe("PR chips", () => {
  it("reads GitHub PR URLs and nothing else", () => {
    expect(parsePrUrl("https://github.com/acme/infra/pull/412")).toEqual({ owner: "acme", repo: "infra", number: 412 });
    expect(parsePrUrl("https://github.com/acme/infra/pull/412/files#diff")).toEqual({ owner: "acme", repo: "infra", number: 412 });
    expect(parsePrUrl("https://github.com/acme/infra/issues/412")).toBeNull();
    expect(parsePrUrl("https://example.com/acme/infra/pull/412")).toBeNull();
  });

  it("finds link buttons pointing at PRs in Ink's board JSON", () => {
    // Ink's ?format=json: objects keyed by id, each carrying its own id; a frame's children name it as parent.
    const board = {
      board: { id: "brd_1" },
      meta: {},
      objects: {
        a1: { id: "a1", type: "ink/note@1", x: 0, y: 0, props: { title: "Gateway" } },
        c1: { id: "c1", type: "ink/button@1", parent: "f1", props: { action: "link", url: "https://github.com/acme/infra/pull/7", label: "#7", tone: "accent" } },
        c2: { id: "c2", type: "ink/button@1", props: { action: "submit", url: "https://github.com/acme/infra/pull/8" } },
        c3: { id: "c3", type: "ink/button@1", props: { action: "link", url: "https://github.com/acme/app/pull/9#discussion" } },
        c4: { id: "c4", type: "ink/button@1", props: { action: "link", url: "https://github.com/acme/app/issues/10" } },
        f1: { id: "f1", type: "ink/frame@1", props: { label: "01 · ENTRY" } },
      },
    };
    expect(prChips(board).map((chip) => chip.id)).toEqual(["c1", "c3"]);
  });

  it("ignores PR numbers GitHub could not hold, so one bad chip cannot sink the batch", () => {
    expect(parsePrUrl("https://github.com/acme/infra/pull/999999999")?.number).toBe(999999999);
    expect(parsePrUrl("https://github.com/acme/infra/pull/1000000000")).toBeNull();
    expect(parsePrUrl("https://github.com/acme/infra/pull/0")).toBeNull();
  });

  it("updates only the chips whose PR moved on", () => {
    const chips = [
      { id: "c1", ref: { owner: "acme", repo: "infra", number: 7 }, ...chipFor(7, "open") },
      { id: "c2", ref: { owner: "acme", repo: "infra", number: 8 }, label: "#8", tone: "accent" },
      { id: "c3", ref: { owner: "acme", repo: "infra", number: 9 }, label: "#9", tone: "accent" },
    ];
    const states = new Map([
      ["acme/infra#7", "open" as const],
      ["acme/infra#8", "merged" as const],
    ]);
    expect(chipUpdates(chips, states)).toEqual([{ op: "update", id: "c2", props: { label: "#8 merged", tone: "positive" } }]);
  });

  it("asks GitHub once for every PR and maps the answer", async () => {
    let asked = "";
    const states = await fetchPrStates(
      [
        { owner: "acme", repo: "infra", number: 7 },
        { owner: "acme", repo: "infra", number: 8 },
        { owner: "acme", repo: "app", number: 9 },
      ],
      async (query) => {
        asked = query;
        return {
          data: {
            r0: { p7: { state: "OPEN", isDraft: true }, p8: { state: "MERGED", isDraft: false } },
            r1: { p9: null },
          },
        };
      },
    );
    expect(asked).toContain('repository(owner: "acme", name: "infra")');
    expect(states.get("acme/infra#7")).toBe("draft");
    expect(states.get("acme/infra#8")).toBe("merged");
    expect(states.has("acme/app#9")).toBe(false);
  });
});
