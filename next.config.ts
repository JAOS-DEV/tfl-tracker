import type { NextConfig } from "next";
import packageJson from "./package.json";
import {
  readLocalGitShortSha,
  resolveAppBuildMetadata,
} from "./lib/appBuildMetadata";

const appBuildMetadata = resolveAppBuildMetadata({
  version: packageJson.version,
  env: process.env,
  readGitSha: () => readLocalGitShortSha(),
});

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_APP_VERSION: appBuildMetadata.version,
    NEXT_PUBLIC_APP_BUILD_ID: appBuildMetadata.buildId,
    NEXT_PUBLIC_APP_DEPLOY_ENV: appBuildMetadata.deployEnv,
  },
  // iBus JSON is served as static CDN assets under /data/ibus/*. After-midnight
  // replay reads the same tree via fs for local/dev, which makes NFT pull the
  // whole multi-version pack into every API function (~150MB+ each). Keep it
  // out of serverless bundles; browser clients still fetch it from public/.
  outputFileTracingExcludes: {
    "/*": ["./public/data/ibus/**/*"],
  },
  async headers() {
    return [
      {
        source: "/data/ibus/:baseVersion((?!current\\.json$)[^/]+)/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
