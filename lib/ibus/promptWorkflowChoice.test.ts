import { describe, expect, it } from "vitest";
import type { IbusWorkflowChoice } from "@/lib/ibus/baseVersionWorkflow";
import { promptForWorkflowChoice } from "@/lib/ibus/promptWorkflowChoice";

const choices: IbusWorkflowChoice[] = [
  {
    id: "run",
    label: "Run the next step",
    command: "npm run import:ibus:active",
    recommended: true,
  },
  { id: "nothing", label: "Do nothing", command: null },
];

describe("promptForWorkflowChoice", () => {
  it("does not ask when the terminal is not interactive", async () => {
    let asked = false;
    const selected = await promptForWorkflowChoice(choices, {
      interactive: false,
      ask: async () => {
        asked = true;
        return "1";
      },
    });

    expect(asked).toBe(false);
    expect(selected).toBeNull();
  });

  it("selects the recommended step when Enter is pressed", async () => {
    const selected = await promptForWorkflowChoice(choices, {
      interactive: true,
      ask: async () => "",
    });

    expect(selected?.command).toBe("npm run import:ibus:active");
  });

  it("selects nothing for an unknown number", async () => {
    const selected = await promptForWorkflowChoice(choices, {
      interactive: true,
      ask: async () => "9",
    });

    expect(selected).toBeNull();
  });
});
