import { describe, expect, it } from "vitest";
import {
  isCompatibleJourney,
  reconcileDisplayedRouteVehicles,
} from "@/lib/routeVehicleReconciliation";
import type {
  EstimatedVehiclePosition,
  PredictionTrackingState,
} from "@/lib/tfl/types";

function vehicle(
  overrides: Partial<EstimatedVehiclePosition> = {},
): EstimatedVehiclePosition {
  return {
    vehicleId: "LV24EUH",
    vehicleRegistration: "LV24EUH",
    tripId: "trip-1",
    baseVersion: "20260101",
    routeNumber: "337",
    direction: "outbound",
    destinationName: "Richmond",
    progress: 0.4,
    x: 10,
    y: 20,
    adherence: "unknown",
    markerState: "live",
    ghostStatus: "normal",
    matched: true,
    missedRefreshCount: 0,
    isSuspectedGhost: false,
    scheduleStatus: "unknown",
    scheduleStatusLabel: "Schedule ?",
    scheduleDeviationMinutes: null,
    scheduleMatchConfidence: "unknown",
    matchedScheduledTime: null,
    matchedStopName: null,
    scheduleDataAvailable: false,
    expectedArrival: "2026-06-11T12:00:00Z",
    timeToStation: 180,
    nextStop: null,
    stopIndex: 1,
    ...overrides,
  } as EstimatedVehiclePosition;
}

function enriched(
  overrides: Partial<EstimatedVehiclePosition> = {},
): EstimatedVehiclePosition {
  return vehicle({
    ibusRunningNo: "204",
    ibusBlockNo: "12",
    ibusFleetNo: "LTZ1077",
    scheduleStatus: "onTime",
    scheduleStatusLabel: "On time",
    scheduleMatchConfidence: "high",
    scheduleDeviationMinutes: 0,
    scheduleDataAvailable: true,
    adherence: "onTime",
    ...overrides,
  });
}

describe("routeVehicleReconciliation", () => {
  it("uses provisional vehicles when intelligence is missing", () => {
    const provisional = [vehicle()];
    expect(
      reconcileDisplayedRouteVehicles({
        provisionalVehicles: provisional,
        intelligenceVehicles: undefined,
        authority: "none",
      }),
    ).toEqual(provisional);
  });

  it("shows a newly arrived bus while placeholder intelligence is empty", () => {
    const provisional = [vehicle({ vehicleId: "NEWBUS", progress: 0.2 })];
    const displayed = reconcileDisplayedRouteVehicles({
      provisionalVehicles: provisional,
      intelligenceVehicles: [],
      authority: "placeholder",
    });

    expect(displayed.map((item) => item.vehicleId)).toEqual(["NEWBUS"]);
    expect(displayed[0]?.progress).toBe(0.2);
  });

  it("adds a new bus during refresh without waiting for intelligence", () => {
    const displayed = reconcileDisplayedRouteVehicles({
      provisionalVehicles: [
        vehicle({ vehicleId: "BUS1", progress: 0.5 }),
        vehicle({
          vehicleId: "BUS2",
          vehicleRegistration: "BUS2",
          tripId: "trip-2",
          progress: 0.1,
        }),
      ],
      intelligenceVehicles: [enriched({ vehicleId: "BUS1", progress: 0.3 })],
      authority: "placeholder",
    });

    expect(displayed.map((item) => item.vehicleId)).toEqual(["BUS1", "BUS2"]);
    expect(displayed.find((item) => item.vehicleId === "BUS1")?.progress).toBe(
      0.5,
    );
    expect(displayed.find((item) => item.vehicleId === "BUS2")?.ibusRunningNo).toBe(
      undefined,
    );
  });

  it("keeps current positions when placeholder intelligence has older coordinates", () => {
    const displayed = reconcileDisplayedRouteVehicles({
      provisionalVehicles: [vehicle({ progress: 0.62, x: 40, y: 50 })],
      intelligenceVehicles: [enriched({ progress: 0.2, x: 1, y: 2 })],
      authority: "placeholder",
    });

    expect(displayed[0]).toEqual(
      expect.objectContaining({
        progress: 0.62,
        x: 40,
        y: 50,
        ibusRunningNo: "204",
        scheduleStatus: "onTime",
      }),
    );
  });

  it("retains enrichment for the same vehicle on a compatible journey", () => {
    expect(isCompatibleJourney(vehicle(), enriched())).toBe(true);

    const displayed = reconcileDisplayedRouteVehicles({
      provisionalVehicles: [vehicle({ destinationName: "Richmond Bus Station" })],
      intelligenceVehicles: [enriched()],
      authority: "placeholder",
    });

    expect(displayed[0]?.ibusRunningNo).toBe("204");
    expect(displayed[0]?.scheduleStatus).toBe("onTime");
    expect(displayed[0]?.destinationName).toBe("Richmond Bus Station");
  });

  it("drops journey enrichment when the same vehicle changes trip", () => {
    const displayed = reconcileDisplayedRouteVehicles({
      provisionalVehicles: [vehicle({ tripId: "trip-9" })],
      intelligenceVehicles: [enriched({ tripId: "trip-1" })],
      authority: "placeholder",
    });

    expect(displayed[0]?.tripId).toBe("trip-9");
    expect(displayed[0]?.ibusRunningNo).toBeUndefined();
    expect(displayed[0]?.scheduleStatus).toBe("unknown");
    expect(displayed[0]?.ibusFleetNo).toBe("LTZ1077");
  });

  it("drops journey enrichment when direction changes", () => {
    const displayed = reconcileDisplayedRouteVehicles({
      provisionalVehicles: [vehicle({ direction: "inbound" })],
      intelligenceVehicles: [enriched({ direction: "outbound" })],
      authority: "placeholder",
    });

    expect(displayed[0]?.direction).toBe("inbound");
    expect(displayed[0]?.ibusRunningNo).toBeUndefined();
    expect(displayed[0]?.scheduleStatus).toBe("unknown");
  });

  it("drops journey enrichment when baseVersion changes", () => {
    const displayed = reconcileDisplayedRouteVehicles({
      provisionalVehicles: [vehicle({ baseVersion: "20260202" })],
      intelligenceVehicles: [enriched({ baseVersion: "20260101" })],
      authority: "placeholder",
    });

    expect(displayed[0]?.baseVersion).toBe("20260202");
    expect(displayed[0]?.ibusRunningNo).toBeUndefined();
    expect(displayed[0]?.scheduleStatus).toBe("unknown");
  });

  it("invalidates journey enrichment when trip identifiers are missing", () => {
    expect(
      isCompatibleJourney(vehicle({ tripId: undefined }), enriched()),
    ).toBe(false);

    const displayed = reconcileDisplayedRouteVehicles({
      provisionalVehicles: [vehicle({ tripId: undefined })],
      intelligenceVehicles: [enriched()],
      authority: "placeholder",
    });

    expect(displayed[0]?.ibusRunningNo).toBeUndefined();
    expect(displayed[0]?.scheduleStatus).toBe("unknown");
  });

  it("does not keep trusted timing after a journey change", () => {
    const displayed = reconcileDisplayedRouteVehicles({
      provisionalVehicles: [vehicle({ tripId: "trip-2" })],
      intelligenceVehicles: [enriched({ scheduleStatus: "late" })],
      authority: "placeholder",
    });

    expect(displayed[0]?.scheduleStatus).toBe("unknown");
    expect(displayed[0]?.adherence).toBe("unknown");
  });

  it("does not resurrect a live vehicle that left current arrivals", () => {
    const displayed = reconcileDisplayedRouteVehicles({
      provisionalVehicles: [],
      intelligenceVehicles: [enriched({ vehicleId: "GONE" })],
      authority: "placeholder",
    });

    expect(displayed).toEqual([]);
  });

  it("preserves scheduled ghosts and tracked ghosts without duplicating live buses", () => {
    const trackingStates = new Map<string, PredictionTrackingState>([
      [
        "MISSING",
        {
          key: "MISSING",
          vehicleId: "MISSING",
          missingRefreshCount: 1,
          lastSeenAt: 1_000,
          justReappeared: false,
          wasDueSoon: false,
          lastPrediction: {
            id: "pred-missing",
            routeId: "337",
            routeNumber: "337",
            naptanId: "490000001A",
            stopName: "Stop A",
            destinationName: "Richmond",
            direction: "outbound",
            timeToStation: 120,
            expectedArrival: "2026-06-11T12:00:00Z",
            vehicleId: "MISSING",
          },
          lastProgress: 0.3,
          lastX: 8,
          lastY: 9,
        },
      ],
    ]);

    const displayed = reconcileDisplayedRouteVehicles({
      provisionalVehicles: [vehicle({ vehicleId: "LIVE", tripId: "trip-live" })],
      intelligenceVehicles: [
        enriched({ vehicleId: "LIVE", tripId: "trip-live" }),
        vehicle({
          vehicleId: "scheduled-ghost:337:trip-ghost",
          tripId: "trip-ghost",
          isScheduledGhostCandidate: true,
          isSuspectedGhost: true,
        }),
        enriched({ vehicleId: "MISSING" }),
      ],
      authority: "placeholder",
      trackingStates,
      dataUpdatedAt: 2_000,
      now: 2_000,
    });

    expect(displayed.map((item) => item.vehicleId).sort()).toEqual(
      ["LIVE", "MISSING", "scheduled-ghost:337:trip-ghost"].sort(),
    );
    expect(
      displayed.filter((item) => item.vehicleId === "LIVE"),
    ).toHaveLength(1);
  });

  it("keeps latest live vehicles and drops stale journey enrichment after intelligence failure", () => {
    const displayed = reconcileDisplayedRouteVehicles({
      provisionalVehicles: [vehicle({ progress: 0.7, tripId: "trip-2" })],
      intelligenceVehicles: [enriched({ progress: 0.1, tripId: "trip-1" })],
      authority: "error",
    });

    expect(displayed).toHaveLength(1);
    expect(displayed[0]?.progress).toBe(0.7);
    expect(displayed[0]?.ibusRunningNo).toBeUndefined();
    expect(displayed[0]?.scheduleStatus).toBe("unknown");
  });

  it("uses authoritative intelligence after placeholder processing completes", () => {
    const intelligenceVehicles = [
      enriched({ vehicleId: "BUS1", progress: 0.55, ibusRunningNo: "210" }),
    ];
    const displayed = reconcileDisplayedRouteVehicles({
      provisionalVehicles: [vehicle({ vehicleId: "BUS1", progress: 0.55 })],
      intelligenceVehicles,
      authority: "authoritative",
    });

    expect(displayed).toEqual(intelligenceVehicles);
  });

  it("keeps unique vehicle keys across rapid provisional updates", () => {
    const first = reconcileDisplayedRouteVehicles({
      provisionalVehicles: [vehicle({ progress: 0.2 })],
      intelligenceVehicles: [enriched({ progress: 0.1 })],
      authority: "placeholder",
    });
    const second = reconcileDisplayedRouteVehicles({
      provisionalVehicles: [vehicle({ progress: 0.8 })],
      intelligenceVehicles: [enriched({ progress: 0.1 })],
      authority: "placeholder",
    });

    expect(first.map((item) => item.vehicleId)).toEqual(["LV24EUH"]);
    expect(second.map((item) => item.vehicleId)).toEqual(["LV24EUH"]);
    expect(second[0]?.progress).toBe(0.8);
  });
});
