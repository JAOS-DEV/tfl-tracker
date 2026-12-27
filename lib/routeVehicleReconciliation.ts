import type { LoopLayoutConfig } from "@/lib/constants";
import { resolveGhostStatus } from "@/lib/ghostBusDetection";
import { appendTrackedGhostVehicles } from "@/lib/ghostVehicles";
import { resolveAdherenceFromScheduleStatus } from "@/lib/ibusScheduleDeviation";
import { normalizeLiveBaseVersion } from "@/lib/ibusLookup";
import { resolvePredictionConfidence } from "@/lib/predictionTracking";
import { attachTerminusLayoverState } from "@/lib/terminusLayover";
import type {
  EstimatedVehiclePosition,
  NormalizedRoute,
  PredictionTrackingState,
} from "@/lib/tfl/types";

export type IntelligenceDisplayAuthority =
  | "none"
  | "placeholder"
  | "authoritative"
  | "error";

export interface ReconcileDisplayedRouteVehiclesInput {
  provisionalVehicles: EstimatedVehiclePosition[];
  intelligenceVehicles: EstimatedVehiclePosition[] | undefined;
  authority: IntelligenceDisplayAuthority;
  trackingStates?: Map<string, PredictionTrackingState>;
  dataUpdatedAt?: number;
  now?: number;
  route?: NormalizedRoute;
  layout?: LoopLayoutConfig;
}

function normalizeIdentity(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized ? normalized : undefined;
}

function normalizeRegistration(value: string | undefined): string | undefined {
  return normalizeIdentity(value)?.toUpperCase();
}

export function isSamePhysicalVehicle(
  current: EstimatedVehiclePosition,
  previous: EstimatedVehiclePosition,
): boolean {
  if (current.vehicleId !== previous.vehicleId) {
    return false;
  }

  const currentRegistration = normalizeRegistration(current.vehicleRegistration);
  const previousRegistration = normalizeRegistration(
    previous.vehicleRegistration,
  );
  if (
    currentRegistration &&
    previousRegistration &&
    currentRegistration !== previousRegistration
  ) {
    return false;
  }

  return true;
}

export function isCompatibleJourney(
  current: EstimatedVehiclePosition,
  previous: EstimatedVehiclePosition,
): boolean {
  if (!isSamePhysicalVehicle(current, previous)) {
    return false;
  }

  if (current.direction !== previous.direction) {
    return false;
  }

  const currentTripId = normalizeIdentity(current.tripId);
  const previousTripId = normalizeIdentity(previous.tripId);
  if (!currentTripId || !previousTripId || currentTripId !== previousTripId) {
    return false;
  }

  const currentBaseVersion = normalizeLiveBaseVersion(current.baseVersion);
  const previousBaseVersion = normalizeLiveBaseVersion(previous.baseVersion);
  if (Boolean(currentBaseVersion) !== Boolean(previousBaseVersion)) {
    return false;
  }
  if (
    currentBaseVersion &&
    previousBaseVersion &&
    currentBaseVersion !== previousBaseVersion
  ) {
    return false;
  }

  return true;
}

function retainVehicleLevelEnrichment(
  current: EstimatedVehiclePosition,
  previous: EstimatedVehiclePosition,
): EstimatedVehiclePosition {
  return {
    ...current,
    vehicleRegistration:
      current.vehicleRegistration ?? previous.vehicleRegistration,
    vehicleRegistrationSource:
      current.vehicleRegistrationSource ?? previous.vehicleRegistrationSource,
    vehicleFleetReference:
      current.vehicleFleetReference ?? previous.vehicleFleetReference,
    ibusFleetNo: current.ibusFleetNo ?? previous.ibusFleetNo,
  };
}

function retainJourneyEnrichment(
  current: EstimatedVehiclePosition,
  previous: EstimatedVehiclePosition,
): EstimatedVehiclePosition {
  return {
    ...current,
    ibusRunningNo: previous.ibusRunningNo,
    ibusBlockNo: previous.ibusBlockNo,
    scheduleDeviationMinutes: previous.scheduleDeviationMinutes,
    scheduleStatus: previous.scheduleStatus,
    scheduleStatusLabel: previous.scheduleStatusLabel,
    scheduleMatchConfidence: previous.scheduleMatchConfidence,
    matchedScheduledTime: previous.matchedScheduledTime,
    matchedStopName: previous.matchedStopName,
    scheduleDataAvailable: previous.scheduleDataAvailable,
    scheduleExplanation: previous.scheduleExplanation,
    adherence: previous.adherence,
  };
}

function mergeLiveVehicle(
  current: EstimatedVehiclePosition,
  previous: EstimatedVehiclePosition | undefined,
  retainJourneySpecific: boolean,
): EstimatedVehiclePosition {
  if (!previous || !isSamePhysicalVehicle(current, previous)) {
    return current;
  }

  const withVehicleLevel = retainVehicleLevelEnrichment(current, previous);
  if (!retainJourneySpecific || !isCompatibleJourney(current, previous)) {
    return withVehicleLevel;
  }

  return retainJourneyEnrichment(withVehicleLevel, previous);
}

function attachCurrentPredictionState(
  vehicles: EstimatedVehiclePosition[],
  trackingStates: Map<string, PredictionTrackingState> | undefined,
  dataUpdatedAt: number | undefined,
  now: number | undefined,
): EstimatedVehiclePosition[] {
  if (!trackingStates || dataUpdatedAt === undefined || now === undefined) {
    return vehicles;
  }

  return vehicles.map((vehicle) => {
    if (vehicle.isScheduledGhostCandidate) {
      return vehicle;
    }

    const trackingState = trackingStates.get(vehicle.vehicleId);
    const ghost = resolveGhostStatus({
      state: trackingState,
      dataUpdatedAt,
      now,
      lastTimeToStation: vehicle.timeToStation,
    });

    return {
      ...vehicle,
      predictionConfidence: resolvePredictionConfidence(
        trackingState,
        dataUpdatedAt,
        now,
      ),
      ghostStatus: ghost.ghostStatus,
      ghostReason: ghost.ghostReason,
      lastSeenAt: ghost.lastSeenAt,
      missedRefreshCount: ghost.missedRefreshCount,
      reappearedAt: ghost.reappearedAt,
      isSuspectedGhost: ghost.isSuspectedGhost,
      adherence: resolveAdherenceFromScheduleStatus(vehicle.scheduleStatus),
    };
  });
}

function retainScheduledGhosts(
  previousVehicles: EstimatedVehiclePosition[],
  currentVehicles: EstimatedVehiclePosition[],
): EstimatedVehiclePosition[] {
  const currentIds = new Set(currentVehicles.map((vehicle) => vehicle.vehicleId));
  const liveTripIds = new Set(
    currentVehicles
      .filter((vehicle) => !vehicle.isScheduledGhostCandidate)
      .map((vehicle) => normalizeIdentity(vehicle.tripId))
      .filter((tripId): tripId is string => Boolean(tripId)),
  );

  return previousVehicles.filter((vehicle) => {
    if (!vehicle.isScheduledGhostCandidate) {
      return false;
    }
    if (currentIds.has(vehicle.vehicleId)) {
      return false;
    }
    const tripId = normalizeIdentity(vehicle.tripId);
    return !(tripId && liveTripIds.has(tripId));
  });
}

function uniqueVehicles(
  vehicles: EstimatedVehiclePosition[],
): EstimatedVehiclePosition[] {
  const seen = new Set<string>();
  const unique: EstimatedVehiclePosition[] = [];
  for (const vehicle of vehicles) {
    if (seen.has(vehicle.vehicleId)) {
      continue;
    }
    seen.add(vehicle.vehicleId);
    unique.push(vehicle);
  }
  return unique;
}

function finaliseReconciledVehicles(
  vehicles: EstimatedVehiclePosition[],
  input: ReconcileDisplayedRouteVehiclesInput,
): EstimatedVehiclePosition[] {
  const withLayover =
    input.route && input.layout
      ? attachTerminusLayoverState(vehicles, input.route, input.layout)
      : vehicles;
  const withTrackedGhosts =
    input.trackingStates &&
    input.dataUpdatedAt !== undefined &&
    input.now !== undefined
      ? appendTrackedGhostVehicles(
          withLayover,
          input.trackingStates,
          input.dataUpdatedAt,
          input.now,
        )
      : withLayover;

  return uniqueVehicles(
    attachCurrentPredictionState(
      withTrackedGhosts,
      input.trackingStates,
      input.dataUpdatedAt,
      input.now,
    ),
  );
}

export function reconcileDisplayedRouteVehicles(
  input: ReconcileDisplayedRouteVehiclesInput,
): EstimatedVehiclePosition[] {
  if (input.authority === "authoritative") {
    return uniqueVehicles(input.intelligenceVehicles ?? input.provisionalVehicles);
  }

  const previousById = new Map(
    (input.intelligenceVehicles ?? []).map((vehicle) => [
      vehicle.vehicleId,
      vehicle,
    ]),
  );
  const retainJourneySpecific = input.authority === "placeholder";
  const liveVehicles = input.provisionalVehicles.map((vehicle) =>
    mergeLiveVehicle(
      vehicle,
      previousById.get(vehicle.vehicleId),
      retainJourneySpecific,
    ),
  );

  const reconciled = finaliseReconciledVehicles(liveVehicles, input);
  if (input.authority !== "placeholder") {
    return reconciled;
  }

  return uniqueVehicles([
    ...reconciled,
    ...retainScheduledGhosts(input.intelligenceVehicles ?? [], reconciled),
  ]);
}
