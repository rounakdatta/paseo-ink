import { describe, expect, it } from "vitest";
import type { InkAccess } from "../server/ink";
import { checkPrivacy, ownerVerdict, strangerVerdict } from "../server/privacy";
import { FakeInk } from "./fakes";

const claimedPrivate: InkAccess = { status: "claimed", visibility: "private", canRead: false, published: false, anonymous: false, code: false };

describe("privacy verdicts", () => {
  it("count a board private only when a stranger is told they cannot read it", () => {
    expect(strangerVerdict(claimedPrivate)).toBe("private");
    expect(strangerVerdict({ ...claimedPrivate, canRead: null })).toBe("unknown");
    expect(strangerVerdict({ ...claimedPrivate, canRead: true })).toBe("shared");
    expect(strangerVerdict({ ...claimedPrivate, published: true })).toBe("shared");
    expect(strangerVerdict({ ...claimedPrivate, anonymous: true })).toBe("shared");
    expect(strangerVerdict({ ...claimedPrivate, code: true })).toBe("shared");
    expect(strangerVerdict({ ...claimedPrivate, visibility: "link" })).toBe("shared");
    expect(strangerVerdict({ ...claimedPrivate, status: null })).toBe("unknown");
    expect(strangerVerdict({ ...claimedPrivate, status: "unclaimed", canRead: true })).toBe("unclaimed");
    expect(strangerVerdict({ ...claimedPrivate, status: "unclaimed", canRead: true }, true)).toBe("private");
  });

  it("read the owner's view from the board's settings", () => {
    const owner = { ...claimedPrivate, canRead: true };
    expect(ownerVerdict(owner)).toBe("private");
    expect(ownerVerdict({ ...owner, visibility: null })).toBe("unknown");
    expect(ownerVerdict({ ...owner, visibility: "link" })).toBe("shared");
    expect(ownerVerdict({ ...owner, code: true })).toBe("shared");
    expect(ownerVerdict({ ...owner, status: "unclaimed" })).toBe("unclaimed");
  });
});

describe("checking with Ink", () => {
  const check = async (setup: (fake: FakeInk) => void) => {
    const fake = new FakeInk();
    const { board, token } = await fake.ink.createBoard("t");
    setup(fake);
    return { verdict: await checkPrivacy(fake.ink, board.id, token), fake };
  };

  it("proves a claimed board private", async () => {
    expect((await check((fake) => fake.claim())).verdict).toBe("private");
  });

  it("sees a published board as shared", async () => {
    expect((await check((fake) => (fake.claim().published = true))).verdict).toBe("shared");
  });

  it("asks with the token only after Ink itself turns a stranger away", async () => {
    const { verdict, fake } = await check((f) => {
      f.claim();
      f.stranger = "ink-refuses";
    });
    expect(verdict).toBe("private");
    expect(fake.count(/\/access \+token$/)).toBe(1);
  });

  it("fails closed on a refusal that is not Ink's, without sending the token", async () => {
    const { verdict, fake } = await check((f) => {
      f.claim();
      f.stranger = "proxy-refuses";
    });
    expect(verdict).toBe("unknown");
    expect(fake.count(/\+token/)).toBe(0);
  });

  it("fails closed on an answer without canRead", async () => {
    const { verdict } = await check((f) => {
      f.claim();
      f.stranger = "no-canRead";
    });
    expect(verdict).toBe("unknown");
  });

  it("tells a deleted board from a missing endpoint", async () => {
    expect((await check((fake) => (fake.board().deleted = true))).verdict).toBe("gone");
    expect((await check((fake) => (fake.accessMissing = true))).verdict).toBe("unknown");
  });

  it("fails closed when Ink cannot be reached", async () => {
    expect((await check((fake) => (fake.down = true))).verdict).toBe("unknown");
  });
});
