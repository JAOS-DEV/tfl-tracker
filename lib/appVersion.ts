import packageJson from "../package.json";
import { APP_NAME } from "@/lib/appBranding";

export function formatBuildCaption(
  buildId: string,
  deployEnv: string,
): string {
  if (deployEnv === "production") {
    return `Build ${buildId}`;
  }

  return `Build ${buildId} · ${deployEnv}`;
}

function readPublicEnv(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallback;
}

export function getAppVersion(): string {
  return readPublicEnv(process.env.NEXT_PUBLIC_APP_VERSION, packageJson.version);
}

export function getAppBuildId(): string {
  return readPublicEnv(process.env.NEXT_PUBLIC_APP_BUILD_ID, "dev").slice(0, 7);
}

export function getAppDeployEnv(): string {
  return readPublicEnv(process.env.NEXT_PUBLIC_APP_DEPLOY_ENV, "local");
}

export function getFooterVersionLine(): string {
  return `${APP_NAME} · v${getAppVersion()}`;
}

export function getFooterBuildLine(): string {
  return formatBuildCaption(getAppBuildId(), getAppDeployEnv());
}
