import fs from "node:fs/promises";
import path from "node:path";
import { rebuildMultiVersionManifestFromDisk } from "../lib/ibus/multiVersionManifest";
import { fetchActiveBaseVersionFromXml } from "../lib/ibus/baseVersionDiscovery";
import { singleStepChoices } from "../lib/ibus/baseVersionWorkflow";
import { offerWorkflowChoices } from "../lib/ibus/promptWorkflowChoice";

async function writeJson(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

async function main(): Promise<void> {
  const activeBaseVersionFromXml = await fetchActiveBaseVersionFromXml().catch(
    () => "20260606",
  );
  const manifest = await rebuildMultiVersionManifestFromDisk(
    activeBaseVersionFromXml,
  );
  await writeJson(
    path.join("public", "data", "ibus", "current.json"),
    manifest,
  );

  console.log(`Manifest now points at ${manifest.baseVersion}`);
  await offerWorkflowChoices(
    singleStepChoices(
      "npm run verify:ibus-local",
      "Check the local data",
      "Confirms the app is now reading the selected version.",
    ),
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
