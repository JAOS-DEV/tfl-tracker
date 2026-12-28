import { describe, expect, it } from "vitest";
import {
  resolveAppBuildMetadata,
  resolveBuildId,
  resolveDeployEnv,
  shortenCommitSha,
} from "@/lib/appBuildMetadata";
import {
  formatBuildCaption,
  getAppVersion,
} from "@/lib/appVersion";
import packageJson from "../package.json";

describe("appBuildMetadata", () => {
  it("uses the first 7 characters of the Vercel commit SHA", () => {
    expect(
      resolveBuildId({
        version: "1.1.0",
        env: { VERCEL_GIT_COMMIT_SHA: "a3f82c1deadbeefcafebabe" },
      }),
    ).toBe("a3f82c1");
  });

  it("falls back to the GitHub Actions SHA", () => {
    expect(
      resolveBuildId({
        version: "1.1.0",
        env: { GITHUB_SHA: "bbbbbbb1234567890" },
      }),
    ).toBe("bbbbbbb");
  });

  it("uses the local git SHA when hosted metadata is missing", () => {
    expect(
      resolveBuildId({
        version: "1.1.0",
        env: {},
        readGitSha: () => "c0ffeee",
      }),
    ).toBe("c0ffeee");
  });

  it("falls back to dev locally when metadata is missing", () => {
    expect(
      resolveBuildId({
        version: "1.1.0",
        env: {},
        readGitSha: () => null,
      }),
    ).toBe("dev");
  });

  it("falls back to unknown on hosted builds when metadata is missing", () => {
    expect(
      resolveBuildId({
        version: "1.1.0",
        env: { VERCEL: "1" },
        readGitSha: () => null,
      }),
    ).toBe("unknown");
  });

  it("does not throw when commit metadata is malformed", () => {
    expect(shortenCommitSha("not-a-sha")).toBeNull();
    expect(
      resolveAppBuildMetadata({
        version: "1.1.0",
        env: { VERCEL_GIT_COMMIT_SHA: "zzz" },
        readGitSha: () => null,
      }),
    ).toEqual({
      version: "1.1.0",
      buildId: "dev",
      deployEnv: "local",
    });
  });

  it("marks preview and local environments separately from production", () => {
    expect(resolveDeployEnv({ VERCEL_ENV: "production" })).toBe("production");
    expect(resolveDeployEnv({ VERCEL_ENV: "preview" })).toBe("preview");
    expect(resolveDeployEnv({})).toBe("local");
    expect(formatBuildCaption("a3f82c1", "production")).toBe("Build a3f82c1");
    expect(formatBuildCaption("a3f82c1", "preview")).toBe(
      "Build a3f82c1 · preview",
    );
    expect(formatBuildCaption("dev", "local")).toBe("Build dev · local");
  });

  it("reads the displayed version from package.json", () => {
    expect(packageJson.version).toBe("1.1.0");
    expect(getAppVersion()).toBe(packageJson.version);
  });
});
