import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fetchActiveBaseVersionFromXml } from "@/lib/ibus/baseVersionDiscovery";
import type { IbusPrPlan } from "@/lib/ibus/baseVersionWorkflow";
import { rebuildMultiVersionManifestFromDisk } from "@/lib/ibus/multiVersionManifest";

function runGit(args: string[], cwd: string): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function runGh(args: string[], cwd: string): string {
  return execFileSync("gh", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function pathExists(cwd: string, relativePath: string): boolean {
  return fs.existsSync(path.join(cwd, relativePath));
}

function isTrackedPath(cwd: string, relativePath: string): boolean {
  try {
    runGit(["ls-files", "--error-unmatch", relativePath], cwd);
    return true;
  } catch {
    return false;
  }
}

export function getCurrentBranch(cwd: string = process.cwd()): string {
  return runGit(["branch", "--show-current"], cwd);
}

export function ensureIbusUpdateBranch(
  plan: IbusPrPlan,
  cwd: string = process.cwd(),
): void {
  const current = getCurrentBranch(cwd);
  if (current === plan.branchName) {
    return;
  }

  const localBranches = runGit(["branch", "--list", plan.branchName], cwd);
  if (localBranches.includes(plan.branchName)) {
    runGit(["checkout", plan.branchName], cwd);
    return;
  }

  // Prefer branching from origin/main so the PR does not inherit an old
  // chore/ibus-base-* history. Fall back to creating from HEAD.
  try {
    runGit(["fetch", "origin", "main"], cwd);
    runGit(["checkout", "-b", plan.branchName, "origin/main"], cwd);
  } catch {
    runGit(["checkout", "-b", plan.branchName], cwd);
  }
}

export function removePreviousIbusVersions(
  plan: IbusPrPlan,
  cwd: string = process.cwd(),
): void {
  for (const version of plan.previousBaseVersions) {
    const relativePath = `public/data/ibus/${version}`;
    if (!pathExists(cwd, relativePath) && !isTrackedPath(cwd, relativePath)) {
      continue;
    }

    if (isTrackedPath(cwd, relativePath)) {
      runGit(["rm", "-r", "-f", "--ignore-unmatch", relativePath], cwd);
      continue;
    }

    fs.rmSync(path.join(cwd, relativePath), { recursive: true, force: true });
  }
}

export function stageIbusUpdate(
  plan: IbusPrPlan,
  cwd: string = process.cwd(),
): void {
  const manifestPath = "public/data/ibus/current.json";
  const dataPath = `public/data/ibus/${plan.newBaseVersion}`;
  const keepPaths = plan.keepBaseVersions.map(
    (version) => `public/data/ibus/${version}`,
  );

  if (!pathExists(cwd, manifestPath)) {
    throw new Error(`Missing ${manifestPath}`);
  }
  if (!pathExists(cwd, dataPath)) {
    throw new Error(`Missing ${dataPath} — run npm run import:ibus:active first`);
  }
  for (const keepPath of keepPaths) {
    if (!pathExists(cwd, keepPath)) {
      throw new Error(
        `Missing ${keepPath} — live predictions still need this version. Re-import it before opening the PR.`,
      );
    }
  }

  runGit(["add", manifestPath], cwd);

  for (const keepPath of keepPaths) {
    runGit(["add", "-f", keepPath], cwd);
  }

  runGit(["add", "-f", dataPath], cwd);
}

export function commitIbusUpdate(
  plan: IbusPrPlan,
  cwd: string = process.cwd(),
): boolean {
  const staged = runGit(["diff", "--cached", "--name-only"], cwd);
  if (!staged) {
    return false;
  }

  runGit(["commit", "-m", plan.commitMessage], cwd);
  return true;
}

export function pushIbusUpdateBranch(cwd: string = process.cwd()): void {
  runGit(["push", "-u", "origin", "HEAD"], cwd);
}

export function createIbusPullRequest(
  plan: IbusPrPlan,
  cwd: string = process.cwd(),
): string {
  const branch = getCurrentBranch(cwd);
  const existing = runGh(
    [
      "pr",
      "list",
      "--head",
      branch,
      "--state",
      "open",
      "--json",
      "url",
      "-q",
      ".[0].url",
    ],
    cwd,
  );
  if (existing) {
    return existing;
  }

  const bodyPath = path.join(
    os.tmpdir(),
    `ibus-pr-body-${plan.newBaseVersion}.md`,
  );
  fs.writeFileSync(bodyPath, `${plan.prBody}\n`, "utf8");

  try {
    const url = runGh(
      [
        "pr",
        "create",
        "--title",
        plan.prTitle,
        "--body-file",
        bodyPath,
      ],
      cwd,
    );
    return url;
  } finally {
    fs.rmSync(bodyPath, { force: true });
  }
}

async function rewriteManifestAfterCleanup(
  plan: IbusPrPlan,
  cwd: string,
): Promise<void> {
  const activeBaseVersionFromXml =
    (await fetchActiveBaseVersionFromXml().catch(() => null)) ??
    plan.newBaseVersion;
  const manifest = await rebuildMultiVersionManifestFromDisk(
    activeBaseVersionFromXml,
  );
  const manifestPath = path.join(cwd, "public", "data", "ibus", "current.json");
  fs.writeFileSync(
    manifestPath,
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
}

export async function applyIbusPrPlan(
  plan: IbusPrPlan,
  options: { removeOldVersions: boolean } = { removeOldVersions: false },
  cwd: string = process.cwd(),
): Promise<{
  prUrl: string | null;
  committed: boolean;
  changedFileCount: number;
  hadNothingToCommit: boolean;
}> {
  if (options.removeOldVersions && plan.previousBaseVersions.length > 0) {
    removePreviousIbusVersions(plan, cwd);
    await rewriteManifestAfterCleanup(plan, cwd);
  }

  ensureIbusUpdateBranch(plan, cwd);
  stageIbusUpdate(plan, cwd);
  const committed = commitIbusUpdate(plan, cwd);
  const stagedAfter = committed
    ? null
    : runGit(["diff", "--cached", "--name-only"], cwd);

  let changedFileCount = 0;
  try {
    const nameOnly = runGit(["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"], cwd);
    changedFileCount = nameOnly
      ? nameOnly.split(/\r?\n/).filter(Boolean).length
      : 0;
  } catch {
    changedFileCount = 0;
  }

  pushIbusUpdateBranch(cwd);
  const prUrl = createIbusPullRequest(plan, cwd);

  return {
    prUrl,
    committed,
    changedFileCount,
    hadNothingToCommit: !committed && !stagedAfter,
  };
}
