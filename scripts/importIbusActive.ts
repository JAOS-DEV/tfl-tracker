import { isForceDownload } from "../lib/ibus/cache";
import { importActiveIbusVersion } from "../lib/ibus/importActiveIbusVersion";
import { singleStepChoices } from "../lib/ibus/baseVersionWorkflow";
import { offerWorkflowChoices } from "../lib/ibus/promptWorkflowChoice";

async function main(): Promise<void> {
  const result = await importActiveIbusVersion({
    forceDownload: isForceDownload(),
    rebuildFromDisk: true,
  });

  const routes = result.importResult.importReport.routeSchedulesGenerated;
  console.log(`Imported ${result.activeBaseVersion} · ${routes} routes`);
  await offerWorkflowChoices(
    singleStepChoices(
      "npm run verify:ibus-local",
      "Check the local data",
      "Confirms the imported files and route count before the next step.",
    ),
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
