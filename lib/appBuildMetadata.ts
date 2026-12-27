import { execFileSync } from "node:child_process";

export type AppDeployEnv = "production" | "preview" | "local";

export interface AppBuildMetadata {
  version: string;
  buildId: string;
  deployEnv: AppDeployEnv;
}

export interface ResolveBuildMetadataInput {
  version: string;
  env?: Record<string, string | undefined>;
  readGitSha?: () => string | null;
}

const BUILD_ID_PATTERN = /^[0-9a-f]{7,40}$/i;

export function shortenCommitSha(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }

  const shortSha = trimmed.slice(0, 7);
  return BUILD_ID_PATTERN.test(trimmed) || /^[0-9a-f]{7}$/i.test(shortSha)
    ? shortSha
    : null;
}

export function readLocalGitShortSha(cwd: string = process.cwd()): string | null {
  try {
    const sha = execFileSync("git", ["rev-parse", "--short=7", "HEAD"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return shortenCommitSha(sha);
  } catch {
    return null;
  }
}

function isHostedBuild(env: Record<string, string | undefined>): boolean {
  return Boolean(env.VERCEL || env.GITHUB_ACTIONS || env.CI === "true" || env.CI === "1");
}

export function resolveBuildId(input: ResolveBuildMetadataInput): string {
  const env = input.env ?? {};
  const fromVercel = shortenCommitSha(env.VERCEL_GIT_COMMIT_SHA);
  if (fromVercel) {
    return fromVercel;
  }

  const fromGithub = shortenCommitSha(env.GITHUB_SHA);
  if (fromGithub) {
    return fromGithub;
  }

  const fromGit = shortenCommitSha(input.readGitSha?.() ?? null);
  if (fromGit) {
    return fromGit;
  }

  return isHostedBuild(env) ? "unknown" : "dev";
}

export function resolveDeployEnv(
  env: Record<string, string | undefined> = {},
): AppDeployEnv {
  if (env.VERCEL_ENV === "production") {
    return "production";
  }

  if (env.VERCEL_ENV === "preview") {
    return "preview";
  }

  return "local";
}

export function resolveAppBuildMetadata(
  input: ResolveBuildMetadataInput,
): AppBuildMetadata {
  const version = input.version.trim() || "0.0.0";

  return {
    version,
    buildId: resolveBuildId(input),
    deployEnv: resolveDeployEnv(input.env),
  };
}
