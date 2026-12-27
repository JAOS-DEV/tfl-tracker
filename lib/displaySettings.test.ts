import { describe, expect, it } from "vitest";
import {
  DEFAULT_DISPLAY_SETTINGS,
  createRouteAlertPreferences,
  normalizeDisplaySettings,
} from "@/lib/displaySettings";

describe("displaySettings", () => {
  it("uses map as the first-visit default view", () => {
    expect(DEFAULT_DISPLAY_SETTINGS.defaultVisualMode).toBe("map");
    expect(DEFAULT_DISPLAY_SETTINGS.showServiceDetailsInline).toBe(false);
    expect(DEFAULT_DISPLAY_SETTINGS.showHistoryInline).toBe(false);
    expect(DEFAULT_DISPLAY_SETTINGS.showAdvancedDiagnostics).toBe(false);
    expect(DEFAULT_DISPLAY_SETTINGS.smoothBusMovement).toBe(true);
    expect(DEFAULT_DISPLAY_SETTINGS.showScheduleGhosts).toBe(true);
    expect(DEFAULT_DISPLAY_SETTINGS.showBusRegistrationOnLoop).toBe(true);
    expect(DEFAULT_DISPLAY_SETTINGS.showBusFleetNumberOnLoop).toBe(true);
    expect(DEFAULT_DISPLAY_SETTINGS.showBusRunningNumberOnLoop).toBe(true);
  });

  it("normalizes unknown values to defaults", () => {
    const settings = normalizeDisplaySettings({
      defaultVisualMode: "diagram",
    });

    expect(settings.defaultVisualMode).toBe("map");
    expect(settings.showServiceDetailsInline).toBe(false);
    expect(settings.showHistoryInline).toBe(false);
    expect(settings.showAdvancedDiagnostics).toBe(false);
  });

  it("preserves map as the default visual mode when stored", () => {
    const settings = normalizeDisplaySettings({
      defaultVisualMode: "map",
    });

    expect(settings.defaultVisualMode).toBe("map");
  });

  it("migrates a saved List preference to Map without clearing other settings", () => {
    const settings = normalizeDisplaySettings({
      defaultVisualMode: "list",
      showServiceDetailsInline: true,
      showHistoryInline: true,
      showAdvancedDiagnostics: true,
      smoothBusMovement: false,
    });

    expect(settings.defaultVisualMode).toBe("map");
    expect(settings.showServiceDetailsInline).toBe(true);
    expect(settings.showHistoryInline).toBe(true);
    expect(settings.showAdvancedDiagnostics).toBe(true);
    expect(settings.smoothBusMovement).toBe(false);
  });

  it("ignores removed compact route card setting from stored values", () => {
    const settings = normalizeDisplaySettings({
      compactRouteCards: false,
    });

    expect(settings.defaultVisualMode).toBe("map");
    expect(settings.showServiceDetailsInline).toBe(false);
    expect(settings.showHistoryInline).toBe(false);
    expect(settings.showAdvancedDiagnostics).toBe(false);
  });

  it("migrates legacy simple displayMode to direct toggles", () => {
    const settings = normalizeDisplaySettings({
      displayMode: "simple",
      showHistoryInlineInAdvanced: true,
    });

    expect(settings.showServiceDetailsInline).toBe(false);
    expect(settings.showHistoryInline).toBe(false);
    expect(settings.showAdvancedDiagnostics).toBe(false);
  });

  it("migrates legacy advanced displayMode to direct toggles", () => {
    const settings = normalizeDisplaySettings({
      displayMode: "advanced",
      showHistoryInlineInAdvanced: false,
    });

    expect(settings.showServiceDetailsInline).toBe(true);
    expect(settings.showHistoryInline).toBe(false);
    expect(settings.showAdvancedDiagnostics).toBe(true);
  });

  it("prefers new toggles over legacy displayMode migration", () => {
    const settings = normalizeDisplaySettings({
      displayMode: "advanced",
      showServiceDetailsInline: false,
      showHistoryInline: false,
      showAdvancedDiagnostics: false,
    });

    expect(settings.showServiceDetailsInline).toBe(false);
    expect(settings.showHistoryInline).toBe(false);
    expect(settings.showAdvancedDiagnostics).toBe(false);
  });

  it("creates route alert preferences from global defaults", () => {
    const prefs = createRouteAlertPreferences("337", {
      ...DEFAULT_DISPLAY_SETTINGS.globalAlertDefaults,
      warnEstimatedLateBus: true,
    });

    expect(prefs.routeId).toBe("337");
    expect(prefs.warnEstimatedLateBus).toBe(true);
  });

  it("preserves a saved Loop preference until settings are reset", () => {
    const settings = normalizeDisplaySettings({
      defaultVisualMode: "loop",
    });

    expect(settings.defaultVisualMode).toBe("loop");
  });

  it("uses map when stored settings are missing or empty", () => {
    expect(normalizeDisplaySettings(null).defaultVisualMode).toBe("map");
    expect(normalizeDisplaySettings(undefined).defaultVisualMode).toBe("map");
    expect(normalizeDisplaySettings({}).defaultVisualMode).toBe("map");
  });
});
