import { verifyLocalIbusData } from "../lib/ibus/verifyLocalIbusData";
import { singleStepChoices } from "../lib/ibus/baseVersionWorkflow";
import { offerWorkflowChoices } from "../lib/ibus/promptWorkflowChoice";

async function main(): Promise<void> {
  const result = await verifyLocalIbusData();

  if (result.errors.length > 0) {
    for (const error of result.errors) {
      console.error(error);
    }
    process.exit(1);
  }

  for (const warning of result.warnings) {
    console.log(warning);
  }

  console.log(
    `Ready · ${result.manifestBaseVersion ?? "unknown"} · ${result.activeVersionRouteCount ?? "?"} routes`,
  );
  await offerWorkflowChoices(
    singleStepChoices(
      "npm run prepare:ibus-pr",
      "Prepare the pull request",
      "Shows what would be committed, including any old folders that can be removed.",
    ),
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
