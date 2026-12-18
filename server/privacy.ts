// Is a board the user's and private? Anything Ink does not prove is treated as "not private":
// a missing field, an odd answer, a proxy's error page and a network failure all fail closed.

import { InkError, type Ink, type InkAccess } from "./ink";

/**
 * - `private`: claimed, and nobody but its owner and the people they invited can open it.
 * - `unclaimed`: nobody has claimed it yet (anyone with the link could).
 * - `shared`: claimed, but published, open to link holders, or behind a join code.
 * - `gone`: Ink says the board no longer exists.
 * - `unknown`: no proof either way (Ink unreachable, or an answer this code does not understand).
 */
export type Verdict = "private" | "unclaimed" | "shared" | "gone" | "unknown";

const opened = (access: InkAccess) => access.published === true || access.anonymous === true || access.code === true;

/** A stranger's view: they must be unable to read it. */
export function strangerVerdict(access: InkAccess, allowUnclaimed = false): Verdict {
  if (access.status === "unclaimed") return allowUnclaimed ? "private" : "unclaimed";
  if (access.status !== "claimed") return "unknown";
  if (access.canRead === true || opened(access)) return "shared";
  if (access.visibility !== null && access.visibility !== "private") return "shared";
  return access.canRead === false ? "private" : "unknown";
}

/** The owner's view (the board's token): its settings say who else may open it. */
export function ownerVerdict(access: InkAccess, allowUnclaimed = false): Verdict {
  if (access.status === "unclaimed") return allowUnclaimed ? "private" : "unclaimed";
  if (access.status !== "claimed") return "unknown";
  if (opened(access)) return "shared";
  if (access.visibility === "private") return "private";
  return access.visibility === null ? "unknown" : "shared";
}

/**
 * Asks as a stranger first. A private board may turn strangers away outright; only when Ink itself
 * does so (or says there is no such board) is the owner's view asked for, so a proxy's or a
 * firewall's answer never counts, and one stray 404 never loses the board.
 * `allowUnclaimed` is for a throwaway development daemon only.
 */
export async function checkPrivacy(ink: Ink, boardId: string, token: string, allowUnclaimed = false): Promise<Verdict> {
  try {
    return strangerVerdict(await ink.access(boardId), allowUnclaimed);
  } catch (error) {
    if (!(error instanceof InkError)) return "unknown";
    if (!error.boardMissing && !error.refusedByInk) return "unknown";
  }
  try {
    return ownerVerdict(await ink.access(boardId, token), allowUnclaimed);
  } catch (error) {
    return error instanceof InkError && error.boardMissing ? "gone" : "unknown";
  }
}
