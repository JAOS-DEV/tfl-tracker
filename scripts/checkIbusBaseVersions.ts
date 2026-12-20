import {
  buildBaseVersionDiscoveryReport,
  getIbusDataRoot,
  resolveBaseVersionSyncStatus,
} from "../lib/ibus/baseVersionDiscovery";
import {
  describeBaseVersionEffectiveDate,
  formatEffectiveDateRelation,
  londonCalendarDate,
} from "../lib/ibus/baseVersionEffectiveDate";
import {
  choicesForGuidance,
  printCheckSummary,
  printWorkflowBlock,
  resolveIbusWorkflowGuidance,
} from "../lib/ibus/baseVersionWorkflow";
import {
  isInteractiveTerminal,
  offerWorkflowChoices,
} from "../lib/ibus/promptWorkflowChoice";
import { hasUncommittedIbusChanges } from "../lib/ibus/ibusGitStatus";
import { probeLiveBaseVersion } from "../lib/ibus/liveBaseVersionProbe";
import type { IbusMultiVersionManifest } from "../lib/ibus/types";
import fs from "node:fs";
import path from "node:path";

function readRouteScheduleCountsByVersion(): Record<string, number> {
  try {
    const manifestPath = path.join(getIbusDataRoot(), "current.json");
    const manifest = JSON.parse(
      fs.readFileSync(manifestPath, "utf8"),
    ) as IbusMultiVersionManifest;
    const counts: Record<string, number> = {};
    const byVersion = manifest.routeScheduleRoutesByBaseVersion ?? {};
    for (const [version, routes] of Object.entries(byVersion)) {
      counts[version] = routes.length;
    }
    if (
      manifest.baseVersion &&
      !(manifest.baseVersion in counts) &&
      manifest.routeScheduleRoutes
    ) {
      counts[manifest.baseVersion] = manifest.routeScheduleRoutes.length;
    }
    return counts;
  } catch {
    return {};
  }
}

function printDetails(
  report: Awaited<ReturnType<typeof buildBaseVersionDiscoveryReport>>,
  todayLondon: string,
): void {
  printWorkflowBlock({
    title: "Details",
    lines: [
      "  Remote available base versions:",
      ...(report.remoteAvailableBaseVersions.length > 0
        ? report.remoteAvailableBaseVersions.map((version) => {
            const info = describeBaseVersionEffectiveDate(version, todayLondon);
            return `    - ${formatEffectiveDateRelation(info)}`;
          })
        : ["    (none)"]),
      "",
      "  Local imported base versions:",
      ...(report.localImportedBaseVersions.length > 0
        ? report.localImportedBaseVersions.map((version) => {
            const info = describeBaseVersionEffectiveDate(version, todayLondon);
            return `    - ${formatEffectiveDateRelation(info)}`;
          })
        : ["    (none)"]),
      "",
      "  Missing locally (remote exists, not imported):",
      ...(report.missingLocally.length > 0
        ? report.missingLocally.map((version) => `    - ${version}`)
        : ["    none"]),
      "",
      "  Missing remotely (local exists, remote probe failed):",
      ...(report.missingRemotely.length > 0
        ? report.missingRemotely.map((version) => `    - ${version}`)
        : ["    none"]),
      "",
    ],
  });
}

async function main(): Promise<void> {
  const failOnOutdated = process.argv.includes("--fail-on-outdated");
  const verbose = process.argv.includes("--verbose");
  const todayLondon = londonCalendarDate();

  const [report, liveProbe] = await Promise.all([
    buildBaseVersionDiscoveryReport(),
    probeLiveBaseVersion("337"),
  ]);

  const status = resolveBaseVersionSyncStatus(
    report.activeBaseVersionFromXml,
    report.appCurrentBaseVersion,
    report.localImportedBaseVersions,
  );
  const livePredictionBaseVersion = liveProbe.liveBaseVersion;
  const routeScheduleCountsByVersion = readRouteScheduleCountsByVersion();
  const guidance = resolveIbusWorkflowGuidance({
    status,
    activeBaseVersionFromXml: report.activeBaseVersionFromXml,
    appCurrentBaseVersion: report.appCurrentBaseVersion,
    localImportedBaseVersions: report.localImportedBaseVersions,
    livePredictionBaseVersion,
    routeScheduleCountsByVersion,
    todayLondon,
    hasUncommittedIbusChanges: hasUncommittedIbusChanges(),
  });

  printCheckSummary({
    activeBaseVersionFromXml: report.activeBaseVersionFromXml,
    appCurrentBaseVersion: report.appCurrentBaseVersion,
    livePredictionBaseVersion,
    guidance,
  });

  if (!livePredictionBaseVersion && !failOnOutdated) {
    console.log("Could not sample live predictions.");
  }

  if (verbose) {
    printDetails(report, todayLondon);
  }

  if (failOnOutdated && status !== "up-to-date") {
    console.error(
      status === "unknown"
        ? "CI check failed: could not determine TfL active base version."
        : "CI check failed: app current base version is behind TfL active version.",
    );
    process.exit(1);
  }

  await offerWorkflowChoices(choicesForGuidance(guidance), {
    interactive: isInteractiveTerminal() && !failOnOutdated,
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
