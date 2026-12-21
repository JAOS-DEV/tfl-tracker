import {
  listLocalBaseVersions,
  readAppCurrentBaseVersion,
  resolveBaseVersionSyncStatus,
  fetchActiveBaseVersionFromXml,
} from "../lib/ibus/baseVersionDiscovery";
import {
  buildIbusPrPlan,
  choicesForGuidance,
  preparePrFollowUp,
  printIbusPrPlan,
  resolveIbusWorkflowGuidance,
} from "../lib/ibus/baseVersionWorkflow";
import { offerWorkflowChoices } from "../lib/ibus/promptWorkflowChoice";
import { applyIbusPrPlan } from "../lib/ibus/prepareIbusPrActions";
import { probeLiveBaseVersion } from "../lib/ibus/liveBaseVersionProbe";

function parseArgs(argv: string[]): {
  apply: boolean;
  removeOld: boolean;
} {
  return {
    apply: argv.includes("--apply"),
    removeOld: argv.includes("--remove-old"),
  };
}

async function main(): Promise<void> {
  const { apply, removeOld } = parseArgs(process.argv.slice(2));

  const [activeBaseVersionFromXml, appCurrentBaseVersion, localImportedBaseVersions] =
    await Promise.all([
      fetchActiveBaseVersionFromXml().catch(() => null),
      readAppCurrentBaseVersion(),
      listLocalBaseVersions(),
    ]);

  const status = resolveBaseVersionSyncStatus(
    activeBaseVersionFromXml,
    appCurrentBaseVersion,
    localImportedBaseVersions,
  );

  if (status !== "up-to-date" || !appCurrentBaseVersion) {
    console.log(
      `Not ready. TfL ${activeBaseVersionFromXml ?? "unknown"} · app ${appCurrentBaseVersion ?? "none"}`,
    );
    const guidance = resolveIbusWorkflowGuidance({
      status,
      activeBaseVersionFromXml,
      appCurrentBaseVersion,
      localImportedBaseVersions,
    });
    await offerWorkflowChoices(choicesForGuidance(guidance));
    process.exit(1);
  }

  const liveProbe = await probeLiveBaseVersion("337");
  const plan = buildIbusPrPlan({
    newBaseVersion: appCurrentBaseVersion,
    oldBaseVersions: localImportedBaseVersions,
    livePredictionBaseVersion: liveProbe.liveBaseVersion,
  });

  printIbusPrPlan(plan);

  if (!apply) {
    await offerWorkflowChoices(preparePrFollowUp(plan).choices);
    return;
  }

  if (removeOld && plan.previousBaseVersions.length > 0) {
    console.log(`Removing ${plan.previousBaseVersions.join(", ")}`);
  }

  const { prUrl } = await applyIbusPrPlan(plan, {
    removeOldVersions: removeOld,
  });

  console.log(prUrl ?? "Pull request created.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
