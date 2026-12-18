// PR chips: a link button on the board whose URL is a GitHub pull request. The plugin keeps each
// chip's label and colour in step with the PR, so the board never shows a stale "open".

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

// At most 9 digits: a larger number does not fit GitHub's Int and would fail the whole batch.
const PR_URL = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/([1-9]\d{0,8})(?:[/?#].*)?$/;

export interface PrRef {
  owner: string;
  repo: string;
  number: number;
}

export type PrState = "open" | "draft" | "merged" | "closed";

export function parsePrUrl(url: string): PrRef | null {
  const match = PR_URL.exec(url.trim());
  if (!match) return null;
  return { owner: match[1], repo: match[2], number: Number(match[3]) };
}

export function prKey(ref: PrRef): string {
  return `${ref.owner}/${ref.repo}#${ref.number}`.toLowerCase();
}

export function chipFor(number: number, state: PrState): { label: string; tone: string } {
  switch (state) {
    case "merged":
      return { label: `#${number} merged`, tone: "positive" };
    case "draft":
      return { label: `#${number} draft`, tone: "caution" };
    case "closed":
      return { label: `#${number} closed`, tone: "default" };
    default:
      return { label: `#${number} open`, tone: "accent" };
  }
}

interface BoardObject {
  id: string;
  type: string;
  props: Record<string, unknown>;
}

/** Every object in Ink's JSON form of a board, wherever the response nests them. */
export function boardObjects(board: unknown): BoardObject[] {
  const found: BoardObject[] = [];
  const seen = new Set<string>();
  const visit = (value: unknown, depth: number) => {
    if (depth > 6 || value === null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    const record = value as Record<string, unknown>;
    if (typeof record.id === "string" && typeof record.type === "string" && record.props && typeof record.props === "object") {
      if (!seen.has(record.id)) {
        seen.add(record.id);
        found.push({ id: record.id, type: record.type, props: record.props as Record<string, unknown> });
      }
    }
    for (const child of Object.values(record)) visit(child, depth + 1);
  };
  visit(board, 0);
  return found;
}

export interface PrChip {
  id: string;
  ref: PrRef;
  label: string;
  tone: string;
}

export function prChips(board: unknown): PrChip[] {
  return boardObjects(board).flatMap((object) => {
    if (!object.type.startsWith("ink/button@") || object.props.action !== "link" || typeof object.props.url !== "string") return [];
    const ref = parsePrUrl(object.props.url);
    if (!ref) return [];
    return [{ id: object.id, ref, label: String(object.props.label ?? ""), tone: String(object.props.tone ?? "accent") }];
  });
}

/** The updates that bring the chips in line with their PRs; nothing for a chip already right. */
export function chipUpdates(chips: PrChip[], states: Map<string, PrState>): { op: "update"; id: string; props: { label: string; tone: string } }[] {
  return chips.flatMap((chip) => {
    const state = states.get(prKey(chip.ref));
    if (!state) return [];
    const want = chipFor(chip.ref.number, state);
    if (chip.label === want.label && chip.tone === want.tone) return [];
    return [{ op: "update" as const, id: chip.id, props: want }];
  });
}

export type GraphqlRunner = (query: string) => Promise<unknown>;

export const ghGraphql: GraphqlRunner = async (query) => {
  const { stdout } = await run("gh", ["api", "graphql", "-f", `query=${query}`], { timeout: 30_000, maxBuffer: 4 * 1024 * 1024 });
  return JSON.parse(stdout);
};

/** One GraphQL call for every PR, grouped by repository. PRs it cannot see are left out. */
export async function fetchPrStates(refs: PrRef[], graphql: GraphqlRunner = ghGraphql): Promise<Map<string, PrState>> {
  const states = new Map<string, PrState>();
  const byRepo = new Map<string, { owner: string; repo: string; numbers: Set<number> }>();
  for (const ref of refs) {
    const key = `${ref.owner}/${ref.repo}`.toLowerCase();
    const entry = byRepo.get(key) ?? { owner: ref.owner, repo: ref.repo, numbers: new Set<number>() };
    entry.numbers.add(ref.number);
    byRepo.set(key, entry);
  }
  if (byRepo.size === 0) return states;
  const repos = [...byRepo.values()].slice(0, 50);
  const query =
    "{" +
    repos
      .map(
        (repo, r) =>
          `r${r}: repository(owner: ${JSON.stringify(repo.owner)}, name: ${JSON.stringify(repo.repo)}) {` +
          [...repo.numbers].slice(0, 100).map((n) => `p${n}: pullRequest(number: ${n}) { state isDraft }`).join(" ") +
          "}",
      )
      .join(" ") +
    "}";
  let result: unknown;
  try {
    result = await graphql(query);
  } catch (error) {
    // A partial answer (one repository not visible) still arrives on stdout with an errors list.
    const stdout = (error as { stdout?: string }).stdout;
    if (!stdout) throw error;
    result = JSON.parse(stdout);
  }
  const data = (result as { data?: Record<string, Record<string, { state?: string; isDraft?: boolean } | null> | null> }).data ?? {};
  repos.forEach((repo, r) => {
    const found = data[`r${r}`];
    if (!found) return;
    for (const n of repo.numbers) {
      const pr = found[`p${n}`];
      if (!pr?.state) continue;
      const state: PrState = pr.state === "MERGED" ? "merged" : pr.state === "CLOSED" ? "closed" : pr.isDraft ? "draft" : "open";
      states.set(prKey({ owner: repo.owner, repo: repo.repo, number: n }), state);
    }
  });
  return states;
}
