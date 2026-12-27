import { describe, expect, it } from "vitest";
import {
  buildRouteLoadingState,
  resolveDisplayedRouteVehicles,
  resolveScheduleTimingUiState,
  ROUTE_LOADING_MESSAGES,
} from "@/lib/routeLoadingState";
import type { EstimatedVehiclePosition } from "@/lib/tfl/types";

function vehicle(
  overrides: Partial<EstimatedVehiclePosition> = {},
): EstimatedVehiclePosition {
  return {
    vehicleId: "LV24EUH",
    routeNumber: "337",
    direction: "outbound",
    progress: 0.4,
    adherence: "unknown",
    markerState: "live",
    ghostStatus: "none",
    matched: true,
    missedRefreshCount: 0,
    scheduleStatus: "unknown",
    scheduleStatusLabel: "Schedule ?",
    scheduleDeviationMinutes: null,
    scheduleMatchConfidence: "unknown",
    destinationName: "Richmond",
    vehicleRegistration: "LV24EUH",
    ...overrides,
  } as EstimatedVehiclePosition;
}

const settled = {
  hasRoute: true,
  routeError: false,
  hasLiveArrivals: true,
  liveArrivalsError: false,
  liveArrivalsFetching: false,
  intelligenceReady: true,
  intelligencePlaceholder: false,
  intelligenceError: false,
  intelligenceFetching: false,
  includeScheduleMatching: true,
  hasRouteSchedule: true,
  scheduleError: false,
  schedulePending: false,
  enrichLiveIbusDetails: true,
};

describe("routeLoadingState", () => {
  it("shows live buses from provisional positions before intelligence completes", () => {
    const provisional = [vehicle()];
    expect(resolveDisplayedRouteVehicles(undefined, provisional)).toEqual(
      provisional,
    );
    expect(resolveDisplayedRouteVehicles([], provisional)).toEqual([]);
    expect(
      resolveDisplayedRouteVehicles([], provisional, "placeholder"),
    ).toEqual(provisional);
  });

  it("does not treat the initial arrivals request as a confirmed empty result", () => {
    const state = buildRouteLoadingState({
      ...settled,
      hasLiveArrivals: false,
      intelligenceReady: false,
      hasRouteSchedule: false,
      schedulePending: true,
    });

    expect(state.phase).toBe("loading-live");
    expect(state.isInitialLiveLoading).toBe(true);
    expect(state.showEmptyBusResults).toBe(false);
    expect(state.statusMessage).toBe(ROUTE_LOADING_MESSAGES.live);
  });

  it("keeps live positions visible while vehicle details and schedule matching load", () => {
    const detailsPending = buildRouteLoadingState({
      ...settled,
      intelligenceReady: false,
      intelligenceFetching: true,
      hasRouteSchedule: false,
      schedulePending: true,
    });

    expect(detailsPending.phase).toBe("loading-vehicles");
    expect(detailsPending.scheduleTimingPending).toBe(true);
    expect(detailsPending.isInitialLiveLoading).toBe(false);
    expect(detailsPending.statusMessage).toBe(ROUTE_LOADING_MESSAGES.vehicles);

    const schedulePending = buildRouteLoadingState({
      ...settled,
      hasRouteSchedule: false,
      schedulePending: true,
    });

    expect(schedulePending.phase).toBe("checking-schedule");
    expect(schedulePending.statusMessage).toBe(ROUTE_LOADING_MESSAGES.schedule);
  });

  it("distinguishes pending timing from genuine unknown timing", () => {
    expect(
      resolveScheduleTimingUiState({
        vehicle: vehicle(),
        scheduleTimingPending: true,
        scheduleUnavailable: false,
      }),
    ).toBe("pending");

    expect(
      resolveScheduleTimingUiState({
        vehicle: vehicle(),
        scheduleTimingPending: false,
        scheduleUnavailable: false,
      }),
    ).toBe("unknown");

    expect(
      resolveScheduleTimingUiState({
        vehicle: vehicle({
          scheduleStatus: "onTime",
          adherence: "onTime",
          scheduleMatchConfidence: "high",
        }),
        scheduleTimingPending: true,
        scheduleUnavailable: false,
      }),
    ).toBe("trusted");
  });

  it("treats later fetches as background refreshes instead of initial loading", () => {
    const state = buildRouteLoadingState({
      ...settled,
      liveArrivalsFetching: true,
    });

    expect(state.phase).toBe("refreshing");
    expect(state.isInitialLiveLoading).toBe(false);
    expect(state.isBackgroundRefresh).toBe(true);
    expect(state.scheduleTimingPending).toBe(false);
    expect(state.showEmptyBusResults).toBe(true);

    const placeholderRefresh = buildRouteLoadingState({
      ...settled,
      intelligenceReady: false,
      intelligencePlaceholder: true,
      intelligenceFetching: true,
    });
    expect(placeholderRefresh.phase).toBe("refreshing");
    expect(placeholderRefresh.isBackgroundRefresh).toBe(true);
    expect(placeholderRefresh.scheduleTimingPending).toBe(true);
    expect(placeholderRefresh.vehicleDetailsPending).toBe(false);
    expect(placeholderRefresh.statusMessage).toBe(
      ROUTE_LOADING_MESSAGES.refreshing,
    );
  });

  it("stops loading when live arrivals fail and reports partial schedule failure", () => {
    const liveError = buildRouteLoadingState({
      ...settled,
      hasLiveArrivals: false,
      liveArrivalsError: true,
      intelligenceReady: false,
    });
    expect(liveError.phase).toBe("live-error");
    expect(liveError.statusMessage).toBe(ROUTE_LOADING_MESSAGES.liveError);

    const scheduleError = buildRouteLoadingState({
      ...settled,
      hasRouteSchedule: false,
      scheduleError: true,
    });
    expect(scheduleError.phase).toBe("partial-unavailable");
    expect(scheduleError.scheduleUnavailable).toBe(true);
    expect(scheduleError.scheduleTimingPending).toBe(false);
  });
});
