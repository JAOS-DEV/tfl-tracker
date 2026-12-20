import { spawn } from "node:child_process";
import readline from "node:readline/promises";
import type { IbusWorkflowChoice } from "@/lib/ibus/baseVersionWorkflow";

export function isInteractiveTerminal(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

export async function promptForWorkflowChoice(
  choices: readonly IbusWorkflowChoice[],
  options: {
    interactive: boolean;
    ask?: (prompt: string) => Promise<string>;
  },
): Promise<IbusWorkflowChoice | null> {
  if (!options.interactive || choices.length === 0) {
    return null;
  }

  const recommendedIndex = Math.max(
    0,
    choices.findIndex((choice) => choice.recommended),
  );

  console.log("");
  choices.forEach((choice, index) => {
    console.log(`  ${index + 1}. ${choice.label}`);
    if (choice.command) {
      console.log(`     ${choice.command}`);
    }
    if (choice.reason) {
      console.log(`     ${choice.reason}`);
    }
  });

  const answer = (
    options.ask
      ? await options.ask(`Choice [${recommendedIndex + 1}]: `)
      : await askOnTerminal(`Choice [${recommendedIndex + 1}]: `)
  ).trim();
  const selectedIndex = answer === "" ? recommendedIndex : Number(answer) - 1;
  const selected = choices[selectedIndex];
  if (!Number.isInteger(selectedIndex) || !selected) {
    console.log("No next step selected.");
    return null;
  }

  return selected;
}

async function askOnTerminal(prompt: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    return await rl.question(prompt);
  } finally {
    rl.close();
  }
}

export function runShellCommand(command: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, {
      shell: true,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      resolve(code ?? 1);
    });
  });
}

export async function offerWorkflowChoices(
  choices: readonly IbusWorkflowChoice[],
  options: {
    interactive?: boolean;
    ask?: (prompt: string) => Promise<string>;
    run?: (command: string) => Promise<number>;
  } = {},
): Promise<void> {
  if (choices.length === 0) {
    return;
  }

  const interactive = options.interactive ?? isInteractiveTerminal();
  if (!interactive) {
    const recommended = choices.find((choice) => choice.recommended) ?? choices[0];
    if (recommended?.command) {
      console.log(`Next: ${recommended.command}`);
      if (recommended.reason) {
        console.log(recommended.reason);
      }
    }
    return;
  }

  const choice = await promptForWorkflowChoice(choices, {
    interactive,
    ask: options.ask,
  });
  if (!choice?.command) {
    return;
  }

  const run = options.run ?? runShellCommand;
  const code = await run(choice.command);
  process.exit(code);
}
