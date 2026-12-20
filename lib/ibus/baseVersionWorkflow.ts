import type { BaseVersionSyncStatus } from "@/lib/ibus/baseVersionDiscovery";
import {
  describeBaseVersionEffectiveDate,
  londonCalendarDate,
} from "@/lib/ibus/baseVersionEffectiveDate";

export type IbusWorkflowStep =
  | "done"
  | "import"
  | "import-live"
  | "rebuild-manifest"
  | "verify"
  | "prepare-pr"
  | "remove-old"
  | "unknown";

export interface IbusWorkflowChoice {
  id: string;
  label: string;
  command: string | null;
  recommended?: boolean;
  /** Why this command is offered. */
  reason?: string;
}

export interface IbusWorkflowGuidance {
  step: IbusWorkflowStep;
  headline: string;
  detail: string;
  nextCommand: string | null;
  nextCommandNote: string | null;
  /** Short name of the recommended action, shown in the menu. */
  actionLabel?: string;
  choices?: IbusWorkflowChoice[];
}

export interface IbusWorkflowContext {
  status: BaseVersionSyncStatus;
  activeBaseVersionFromXml: string | null;
  appCurrentBaseVersion: string | null;
  localImportedBaseVersions: string[];
  /** Majority baseVersion from live TfL arrivals (authoritative for schedule matching). */
  livePredictionBaseVersion?: string | null;
  /** Route schedule counts by base version from current.json (0 = timing will fail). */
  routeScheduleCountsByVersion?: Record<string, number>;
  /** London YYYY-MM-DD; injectable for tests. */
  todayLondon?: string;
  /** True when local data already matches TfL active, but git still has ibus changes to ship. */
  hasUncommittedIbusChanges?: boolean;
}

export interface IbusPrPlanStep {
  id: string;
  title: string;
  command: string | null;
  explanation: string;
  optional?: boolean;
}

export interface IbusPrPlan {
  newBaseVersion: string;
  branchName: string;
  previousBaseVersions: string[];
  /** Extra folders that must stay in git (usually the live-still-used version). */
  keepBaseVersions: string[];
  commitMessage: string;
  prTitle: string;
  prBody: string;
  steps: IbusPrPlanStep[];
}

const REMOVE_OLD_COMMAND = "npm run prepare:ibus-pr -- --apply --remove-old";
const KEEP_FOLDERS_COMMAND = "npm run prepare:ibus-pr -- --apply";

function versionsSafeToRemove(context: IbusWorkflowContext): string[] {
  const shipVersion =
    context.appCurrentBaseVersion ?? context.activeBaseVersionFromXml;
  if (!shipVersion) {
    return [];
  }

  return buildIbusPrPlan({
    newBaseVersion: shipVersion,
    oldBaseVersions: context.localImportedBaseVersions,
    livePredictionBaseVersion: context.livePredictionBaseVersion,
  }).previousBaseVersions;
}

function removeOldChoices(removable: string[] = []): IbusWorkflowChoice[] {
  const folders =
    removable.length > 0 ? removable.join(", ") : "the unused folders";

  return [
    {
      id: "remove",
      label: "Remove old folders and open the pull request",
      command: REMOVE_OLD_COMMAND,
      recommended: true,
      reason: `Live no longer uses ${folders}. Removing them leaves only the versions still needed.`,
    },
    {
      id: "keep",
      label: "Open the pull request and keep old folders",
      command: KEEP_FOLDERS_COMMAND,
      reason: "Ships the current data and leaves the old folders in the repo.",
    },
    { id: "nothing", label: "Do nothing", command: null },
  ];
}

function guidanceForRemovableVersions(
  removable: string[],
  headline: string,
  detail: string,
): IbusWorkflowGuidance {
  return {
    step: "remove-old",
    headline,
    detail,
    nextCommand: REMOVE_OLD_COMMAND,
    nextCommandNote: `Live no longer uses ${removable.join(", ")}. Removing them leaves only the versions still needed.`,
    choices: removeOldChoices(removable),
  };
}

export function resolveIbusWorkflowGuidance(
  context: IbusWorkflowContext,
): IbusWorkflowGuidance {
  const active = context.activeBaseVersionFromXml;
  const current = context.appCurrentBaseVersion;
  const local = context.localImportedBaseVersions;
  const live = context.livePredictionBaseVersion?.trim() || null;
  const todayLondon = context.todayLondon ?? londonCalendarDate();
  const routeCounts = context.routeScheduleCountsByVersion ?? {};

  const routeCountFor = (version: string | null): number | null => {
    if (!version) {
      return null;
    }
    if (!(version in routeCounts)) {
      return null;
    }
    return routeCounts[version] ?? 0;
  };

  // Live arrivals are what schedule matching uses. Missing that folder is urgent.
  if (live && !local.includes(live)) {
    const xmlNote =
      active && active !== live
        ? ` XML points at ${active}, but live still sends ${live}.`
        : "";

    return {
      step: "import-live",
      headline: `Live version ${live} is not imported`,
      detail: `Buses will show Unknown timing until ${live} is imported.${xmlNote}`,
      nextCommand: "npm run import:ibus:active",
      nextCommandNote: `Live buses are sending ${live}. Importing it restores schedule timing.`,
      actionLabel: `Import ${live}`,
    };
  }

  // Folder exists but no schedules → Unknown timing (common after bare npm run import:ibus).
  const liveRouteCount = routeCountFor(live);
  if (live && local.includes(live) && liveRouteCount === 0) {
    return {
      step: "import-live",
      headline: `${live} has no route schedules`,
      detail: "Timing stays Unknown until every route is imported.",
      nextCommand: "npm run import:ibus:active",
      nextCommandNote: `${live} is on disk without route schedules, so timing cannot be matched until they are imported.`,
      actionLabel: `Import route schedules for ${live}`,
    };
  }

  const currentRouteCount = routeCountFor(current);
  if (
    current &&
    local.includes(current) &&
    currentRouteCount === 0 &&
    (!live || live === current)
  ) {
    return {
      step: "import-live",
      headline: `${current} has no route schedules`,
      detail: "Timing stays Unknown until every route is imported.",
      nextCommand: "npm run import:ibus:active",
      nextCommandNote: `${current} is on disk without route schedules, so timing cannot be matched until they are imported.`,
      actionLabel: `Import route schedules for ${current}`,
    };
  }

  if (context.status === "unknown" || !active) {
    return {
      step: "unknown",
      headline: "Could not read TfL's active base version",
      detail: "Check the network, then run the check again.",
      nextCommand: "npm run check:ibus",
      nextCommandNote: "The check could not read TfL, so it cannot tell whether an update is needed.",
      actionLabel: "Check again",
    };
  }

  const activeInfo = describeBaseVersionEffectiveDate(active, todayLondon);
  const livePresent = Boolean(live && local.includes(live));
  const xmlLeadsLive = Boolean(live && active !== live);

  if (context.status === "up-to-date") {
    const removable = versionsSafeToRemove(context);

    if (context.hasUncommittedIbusChanges) {
      if (removable.length > 0) {
        return guidanceForRemovableVersions(
          removable,
          "Ready to ship, and old folders can be removed",
          `Unused folders: ${removable.join(", ")}.`,
        );
      }

      return {
        step: "prepare-pr",
        headline: "Ready to open the pull request",
        detail:
          livePresent && xmlLeadsLive
            ? `Keep ${live} until live arrivals switch.`
            : "Local data matches TfL.",
        nextCommand: KEEP_FOLDERS_COMMAND,
        nextCommandNote: "Local iBus files have changed and still need to be committed and opened as a pull request.",
        actionLabel: "Open the pull request",
      };
    }

    if (livePresent && xmlLeadsLive) {
      if (removable.length > 0) {
        return guidanceForRemovableVersions(
          removable,
          "Timing-safe. Old folders can be removed",
          `Keep ${live}. Unused folders: ${removable.join(", ")}.`,
        );
      }

      return {
        step: "done",
        headline: "Timing-safe",
        detail: `Live still uses ${live}. Keep that folder. XML is ${active}.`,
        nextCommand: null,
        nextCommandNote: null,
      };
    }

    if (removable.length > 0) {
      return guidanceForRemovableVersions(
        removable,
        "Up to date. Old folders can be removed",
        `Unused folders: ${removable.join(", ")}.`,
      );
    }

    return {
      step: "done",
      headline: "Up to date",
      detail: live
        ? `Nothing needed. Live, XML, and the app use ${live}.`
        : "Nothing needed.",
      nextCommand: null,
      nextCommandNote: null,
    };
  }

  // XML active is ahead of app current / missing locally
  if (local.includes(active) && current !== active) {
    return {
      step: "rebuild-manifest",
      headline: `${active} is imported but not selected`,
      detail: `current.json still points at ${current ?? "nothing"}.`,
      nextCommand: "npm run rebuild:ibus-manifest",
      nextCommandNote: `${active} is already imported. Rebuilding the manifest points the app at that folder.`,
      actionLabel: `Select ${active}`,
    };
  }

  if (!local.includes(active)) {
    const futureNote =
      activeInfo.relationToToday === "future" ? " That date is still in the future." : "";

    return {
      step: "import",
      headline: xmlLeadsLive ? "Not out of date" : "Out of date",
      detail: livePresent
        ? `App matches live ${live}. Next version is ${active}.${futureNote}`
        : `App is on ${current ?? "no version"}. TfL is on ${active}.${futureNote}`,
      nextCommand: "npm run import:ibus:active",
      nextCommandNote: livePresent
        ? `Suggested so ${active} is already imported when live switches off ${live}. ${live} stays until then.`
        : `The app is behind the version TfL has published.`,
      actionLabel: `Import ${active}`,
    };
  }

  return {
    step: "verify",
    headline: `${active} is imported`,
    detail: "Check the local data before opening a pull request.",
    nextCommand: "npm run verify:ibus-local",
    nextCommandNote: "Confirms the imported files and route count before shipping.",
    actionLabel: "Check the local data",
  };
}

export function buildIbusPrPlan(options: {
  newBaseVersion: string;
  oldBaseVersions?: string[];
  /** Never offer to delete the version live predictions still use. */
  livePredictionBaseVersion?: string | null;
}): IbusPrPlan {
  const { newBaseVersion, oldBaseVersions = [], livePredictionBaseVersion } =
    options;
  const live = livePredictionBaseVersion?.trim() || null;
  const keepBaseVersions =
    live && live !== newBaseVersion ? [live] : [];
  const previousBaseVersions = oldBaseVersions.filter(
    (version) =>
      version !== newBaseVersion && !keepBaseVersions.includes(version),
  );
  const branchName = `chore/ibus-base-${newBaseVersion}`;
  const commitMessage = keepBaseVersions.length
    ? `Update iBus static data to ${newBaseVersion} (keep live ${keepBaseVersions.join(", ")})`
    : `Update iBus static data to active base version ${newBaseVersion}`;
  const prTitle = `Update iBus base version to ${newBaseVersion}`;
  const prBody = [
    "## Summary",
    `- Update local iBus static data to TfL XML-active base version \`${newBaseVersion}\`.`,
    ...(keepBaseVersions.length > 0
      ? [
          `- Also keep \`${keepBaseVersions.join("`, `")}\` because live predictions still use it for schedule matching.`,
        ]
      : []),
    "",
    "## Test plan",
    "- [ ] `npm run check:ibus` reports timing-safe / up to date",
    "- [ ] `npm run verify:ibus-local` passes",
    "- [ ] Spot-check a route for schedule timing / running numbers",
    ...(keepBaseVersions.length > 0
      ? [
          `- [ ] Confirm live API still on \`${keepBaseVersions[0]}\` and that folder remains in the PR`,
        ]
      : []),
  ].join("\n");

  const steps: IbusPrPlanStep[] = [];

  if (previousBaseVersions.length > 0) {
    steps.push({
      id: "remove-old",
      title: "Optionally remove previous base version folder(s)",
      command: previousBaseVersions
        .map((version) => `git rm -r public/data/ibus/${version}`)
        .join(" && "),
      explanation:
        "Only do this after live TfL predictions also use the new baseVersion. If live still sends the old version, deleting it makes every bus show Unknown timing. Default apply keeps old versions; pass --remove-old to delete.",
      optional: true,
    });
  }

  steps.push(
    {
      id: "branch",
      title: "Create / switch to update branch",
      command: `git checkout -b ${branchName}`,
      explanation:
        "Puts the base-version update on its own branch (created from origin/main when possible) so the PR stays focused on iBus data.",
    },
    {
      id: "stage-manifest",
      title: "Stage the manifest",
      command: "git add public/data/ibus/current.json",
      explanation:
        "current.json lists available local versions and path templates. Matching prefers the live prediction baseVersion when that folder is available.",
    },
  );

  if (keepBaseVersions.length > 0) {
    steps.push({
      id: "stage-live",
      title: "Force-add the live-still-used version folder",
      command: keepBaseVersions
        .map((version) => `git add -f public/data/ibus/${version}`)
        .join(" && "),
      explanation:
        "Live arrivals still send this baseVersion. It must stay in the repo (or be restored if a prior commit deleted it) or every bus shows Unknown timing.",
    });
  }

  steps.push(
    {
      id: "stage-data",
      title: "Force-add the new version folder",
      command: `git add -f public/data/ibus/${newBaseVersion}`,
      explanation:
        "public/data/ibus/YYYYMMDD/ is gitignored on purpose so multi-version imports (~GBs) cannot be committed by accident. -f (force) is required to intentionally commit the version.",
    },
    {
      id: "commit",
      title: "Commit",
      command: `git commit -m "${commitMessage}"`,
      explanation:
        "Records only the iBus data/manifest change (this helper will not stage unrelated files).",
    },
    {
      id: "push",
      title: "Push branch",
      command: "git push -u origin HEAD",
      explanation: "Publishes the branch to GitHub so a pull request can be opened.",
    },
    {
      id: "pr",
      title: "Open pull request",
      command: `gh pr create --title "${prTitle}" --body "..."`,
      explanation:
        "Opens the PR with a short summary and test plan. Review the diff on GitHub before merging.",
    },
  );

  return {
    newBaseVersion,
    branchName,
    previousBaseVersions,
    keepBaseVersions,
    commitMessage,
    prTitle,
    prBody,
    steps,
  };
}

/** @deprecated Prefer buildIbusPrPlan — kept for older call sites/tests. */
export function buildIbusPrCommands(options: {
  newBaseVersion: string;
  oldBaseVersions?: string[];
}): string[] {
  const plan = buildIbusPrPlan(options);
  const lines: string[] = [];

  for (const step of plan.steps) {
    if (!step.command) {
      continue;
    }
    if (step.optional) {
      lines.push(`# Optional: ${step.title}`);
    }
    lines.push(step.command);
  }

  return lines;
}

export function singleStepChoices(
  command: string,
  label = "Run the next step",
  reason?: string,
): IbusWorkflowChoice[] {
  return [
    { id: "run", label, command, recommended: true, reason },
    { id: "nothing", label: "Do nothing", command: null },
  ];
}

export function choicesForGuidance(
  guidance: IbusWorkflowGuidance,
): IbusWorkflowChoice[] {
  if (guidance.choices && guidance.choices.length > 0) {
    return guidance.choices;
  }
  if (!guidance.nextCommand) {
    return [];
  }
  return singleStepChoices(
    guidance.nextCommand,
    guidance.actionLabel ?? guidance.nextCommand,
    guidance.nextCommandNote ?? undefined,
  );
}

export interface PreparePrFollowUp {
  command: string;
  choices: IbusWorkflowChoice[];
}

export function preparePrFollowUp(plan: IbusPrPlan): PreparePrFollowUp {
  if (plan.previousBaseVersions.length === 0) {
    return {
      command: KEEP_FOLDERS_COMMAND,
      choices: singleStepChoices(
        KEEP_FOLDERS_COMMAND,
        "Open the pull request",
        "Commits the iBus data and opens the pull request.",
      ),
    };
  }

  return {
    command: REMOVE_OLD_COMMAND,
    choices: removeOldChoices(plan.previousBaseVersions),
  };
}

export function printWorkflowBlock(options: {
  title: string;
  lines: string[];
}): void {
  const lines = options.lines.map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) {
    return;
  }
  console.log(lines.join("\n"));
}

export function printNextStep(options: {
  command: string | null;
  note?: string | null;
  extraLines?: string[];
}): void {
  if (options.command) {
    console.log(`Next: ${options.command}`);
    return;
  }
  if (!options.extraLines?.length) {
    console.log("Done.");
  }
}

export function printIbusPrPlan(plan: IbusPrPlan): void {
  const keep =
    plan.keepBaseVersions.length > 0
      ? ` · keep live ${plan.keepBaseVersions.join(", ")}`
      : "";
  const remove =
    plan.previousBaseVersions.length > 0
      ? ` · can remove ${plan.previousBaseVersions.join(", ")}`
      : "";
  console.log(`Ship ${plan.newBaseVersion}${keep}${remove}`);
}

export function printCheckSummary(options: {
  activeBaseVersionFromXml: string | null;
  appCurrentBaseVersion: string | null;
  guidance: IbusWorkflowGuidance;
  livePredictionBaseVersion?: string | null;
}): void {
  const live = options.livePredictionBaseVersion ?? "unavailable";
  const xml = options.activeBaseVersionFromXml ?? "unknown";
  const app = options.appCurrentBaseVersion ?? "none";
  console.log(`Live ${live} · XML ${xml} · App ${app}`);
  console.log(options.guidance.headline);
  if (options.guidance.detail && options.guidance.detail !== options.guidance.headline) {
    console.log(options.guidance.detail);
  }
}
