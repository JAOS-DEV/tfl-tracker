import {
  reconcileDisplayedRouteVehicles,
  type IntelligenceDisplayAuthority,
} from "@/lib/routeVehicleReconciliation";
import type { EstimatedVehiclePosition } from "@/lib/tfl/types";

export type RouteLoadingPhase =
  | "loading-route"
  | "loading-live"
  | "loading-vehicles"
  | "checking-schedule"
  | "refreshing"
  | "ready"
  | "partial-unavailable"
  | "live-error";

export type ScheduleTimingUiState =
  | "pending"
  | "unavailable"
  | "trusted"
  | "unknown";

export interface RouteLoadingStateInput {
  hasRoute: boolean;
  routeError: boolean;
  hasLiveArrivals: boolean;
  liveArrivalsError: boolean;
  liveArrivalsFetching: boolean;
  intelligenceReady: boolean;
  intelligencePlaceholder: boolean;
  intelligenceError: boolean;
  intelligenceFetching: boolean;
  includeScheduleMatching: boolean;
  hasRouteSchedule: boolean;
  scheduleError: boolean;
  schedulePending: boolean;
  enrichLiveIbusDetails: boolean;
}

export interface RouteLoadingState {
  phase: RouteLoadingPhase;
  isInitialLiveLoading: boolean;
  isBackgroundRefresh: boolean;
  scheduleTimingPending: boolean;
  scheduleUnavailable: boolean;
  vehicleDetailsPending: boolean;
  showEmptyBusResults: boolean;
  statusMessage: string | null;
}

export const ROUTE_LOADING_MESSAGES = {
  route: "Loading route information…",
  live: "Loading live buses…",
  vehicles: "Loading vehicle details…",
  schedule: "Checking schedule timings…",
  refreshing: "Refreshing live data…",
  partial: "Some live details are unavailable",
  liveError: "Could not refresh",
} as const;

export function resolveDisplayedRouteVehicles(
  intelligenceVehicles: EstimatedVehiclePosition[] | undefined,
  provisionalVehicles: EstimatedVehiclePosition[],
  authority: IntelligenceDisplayAuthority = intelligenceVehicles
    ? "authoritative"
    : "none",
): EstimatedVehiclePosition[] {
  return reconcileDisplayedRouteVehicles({
    intelligenceVehicles,
    provisionalVehicles,
    authority,
  });
}

export function resolveScheduleTimingUiState(input: {
  vehicle: EstimatedVehiclePosition;
  scheduleTimingPending: boolean;
  scheduleUnavailable: boolean;
}): ScheduleTimingUiState {
  if (
    input.vehicle.isScheduledGhostCandidate ||
    input.vehicle.markerState === "terminus-layover"
  ) {
    return input.vehicle.scheduleStatus === "unknown" ? "unknown" : "trusted";
  }

  if (
    input.vehicle.scheduleStatus === "onTime" ||
    input.vehicle.scheduleStatus === "late" ||
    input.vehicle.scheduleStatus === "early"
  ) {
    return "trusted";
  }

  if (input.scheduleTimingPending) {
    return "pending";
  }

  if (input.scheduleUnavailable) {
    return "unavailable";
  }

  return "unknown";
}

export function buildRouteLoadingState(
  input: RouteLoadingStateInput,
): RouteLoadingState {
  const isInitialLiveLoading =
    input.hasRoute && !input.hasLiveArrivals && !input.liveArrivalsError;
  const hasCompletedInitialLiveLoad =
    input.hasLiveArrivals || input.liveArrivalsError;
  const hasCompletedInitialIntelligence =
    input.intelligenceReady || input.intelligencePlaceholder;
  const isBackgroundRefresh =
    hasCompletedInitialLiveLoad &&
    input.hasLiveArrivals &&
    (input.liveArrivalsFetching ||
      input.intelligencePlaceholder ||
      (input.intelligenceFetching && hasCompletedInitialIntelligence));
  const vehicleDetailsPending =
    input.enrichLiveIbusDetails &&
    input.hasLiveArrivals &&
    !input.intelligenceReady &&
    !input.intelligenceError &&
    !input.intelligencePlaceholder;
  const scheduleTimingPending =
    input.includeScheduleMatching &&
    input.hasLiveArrivals &&
    !input.scheduleError &&
    (input.schedulePending ||
      (!input.intelligenceReady && !input.intelligenceError));
  const scheduleUnavailable =
    input.includeScheduleMatching &&
    input.hasLiveArrivals &&
    input.scheduleError &&
    !input.hasRouteSchedule;
  if (!input.hasRoute && !input.routeError) {
    return {
      phase: "loading-route",
      isInitialLiveLoading: true,
      isBackgroundRefresh: false,
      scheduleTimingPending: false,
      scheduleUnavailable: false,
      vehicleDetailsPending: false,
      showEmptyBusResults: false,
      statusMessage: ROUTE_LOADING_MESSAGES.route,
    };
  }

  if (input.liveArrivalsError && !input.hasLiveArrivals) {
    return {
      phase: "live-error",
      isInitialLiveLoading: false,
      isBackgroundRefresh: false,
      scheduleTimingPending: false,
      scheduleUnavailable: false,
      vehicleDetailsPending: false,
      showEmptyBusResults: false,
      statusMessage: ROUTE_LOADING_MESSAGES.liveError,
    };
  }

  if (isInitialLiveLoading) {
    return {
      phase: "loading-live",
      isInitialLiveLoading: true,
      isBackgroundRefresh: false,
      scheduleTimingPending: false,
      scheduleUnavailable: false,
      vehicleDetailsPending: false,
      showEmptyBusResults: false,
      statusMessage: ROUTE_LOADING_MESSAGES.live,
    };
  }

  if (isBackgroundRefresh) {
    return {
      phase: "refreshing",
      isInitialLiveLoading: false,
      isBackgroundRefresh: true,
      scheduleTimingPending,
      scheduleUnavailable,
      vehicleDetailsPending: false,
      showEmptyBusResults: true,
      statusMessage: ROUTE_LOADING_MESSAGES.refreshing,
    };
  }

  if (vehicleDetailsPending) {
    return {
      phase: "loading-vehicles",
      isInitialLiveLoading: false,
      isBackgroundRefresh: false,
      scheduleTimingPending,
      scheduleUnavailable,
      vehicleDetailsPending: true,
      showEmptyBusResults: false,
      statusMessage: ROUTE_LOADING_MESSAGES.vehicles,
    };
  }

  if (scheduleTimingPending) {
    return {
      phase: "checking-schedule",
      isInitialLiveLoading: false,
      isBackgroundRefresh: false,
      scheduleTimingPending: true,
      scheduleUnavailable,
      vehicleDetailsPending: false,
      showEmptyBusResults: false,
      statusMessage: ROUTE_LOADING_MESSAGES.schedule,
    };
  }

  if (scheduleUnavailable || input.intelligenceError) {
    return {
      phase: "partial-unavailable",
      isInitialLiveLoading: false,
      isBackgroundRefresh: false,
      scheduleTimingPending: false,
      scheduleUnavailable,
      vehicleDetailsPending: false,
      showEmptyBusResults: true,
      statusMessage: ROUTE_LOADING_MESSAGES.partial,
    };
  }

  return {
    phase: "ready",
    isInitialLiveLoading: false,
    isBackgroundRefresh: false,
    scheduleTimingPending: false,
    scheduleUnavailable: false,
    vehicleDetailsPending: false,
    showEmptyBusResults: true,
    statusMessage: null,
  };
}
