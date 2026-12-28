import { describe, expect, it } from "vitest";
import { distanceMetresBetween } from "@/lib/mapUserLocation";
import {
  buildDirectionPathIndex,
  getDirectionPathIndex,
  interpolateAlongStopSection,
  MAX_STOP_PATH_PROJECTION_METRES,
  resolveRoadFollowingGeoPosition,
} from "@/lib/routeMapPathPositioning";
import { resolveVehicleGeoPosition } from "@/lib/routeMapGeometry";
import type { GeographicStop } from "@/lib/routeMapGeometry";
import type {
  EstimatedVehiclePosition,
  NormalizedRoute,
} from "@/lib/tfl/types";

function stop(
  id: string,
  lat: number,
  lon: number,
  naptanId = id,
): GeographicStop {
  return {
    id,
    name: id,
    naptanId,
    lat,
    lon,
    isTimingPoint: false,
  };
}

function vehicle(
  overrides: Partial<EstimatedVehiclePosition> = {},
): EstimatedVehiclePosition {
  return {
    vehicleId: "LV24EUK",
    routeNumber: "337",
    direction: "outbound",
    destinationName: "Test",
    expectedArrival: "2026-06-14T12:00:00Z",
    timeToStation: 120,
    nextPrediction: {
      id: "pred-1",
      routeId: "337",
      routeNumber: "337",
      naptanId: "B",
      stopName: "B",
      direction: "outbound",
      destinationName: "Test",
      expectedArrival: "2026-06-14T12:00:00Z",
      timeToStation: 120,
    },
    nextStop: null,
    stopIndex: 1,
    progress: 0.25,
    x: 0,
    y: 0,
    matched: true,
    adherence: "unknown",
    scheduleDeviationMinutes: null,
    scheduleStatus: "unknown",
    scheduleStatusLabel: "Schedule ?",
    scheduleMatchConfidence: "unknown",
    matchedScheduledTime: null,
    matchedStopName: null,
    scheduleDataAvailable: false,
    ghostStatus: "normal",
    missedRefreshCount: 0,
    isSuspectedGhost: false,
    ...overrides,
  };
}

function routeWithPath(
  stops: GeographicStop[],
  path: Array<{ lat: number; lon: number }>,
  direction: "outbound" | "inbound" = "outbound",
): NormalizedRoute {
  return {
    routeId: "337",
    routeName: "337",
    outbound: direction === "outbound" ? stops : [],
    inbound: direction === "inbound" ? stops : [],
    routePaths: {
      [direction]: [path],
    },
  };
}

describe("routeMapPathPositioning interpolation", () => {
  it("places a halfway vehicle halfway along a straight road", () => {
    const stops = [stop("A", 51.5, -0.2), stop("B", 51.5, -0.18)];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.19 },
      { lat: 51.5, lon: -0.18 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);
    const point = interpolateAlongStopSection(index.sections[0], 0.5);

    expect(point?.lat).toBeCloseTo(51.5, 5);
    expect(point?.lon).toBeCloseTo(-0.19, 3);
  });

  it("follows a curved road rather than the stop-to-stop chord", () => {
    const stops = [stop("A", 51.5, -0.2), stop("B", 51.5, -0.18)];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.503, lon: -0.195 },
      { lat: 51.503, lon: -0.185 },
      { lat: 51.5, lon: -0.18 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);
    const point = interpolateAlongStopSection(index.sections[0], 0.5);
    const chordMid = { lat: 51.5, lon: -0.19 };

    expect(point).not.toBeNull();
    expect(distanceMetresBetween(point!, chordMid)).toBeGreaterThan(80);
    expect(point!.lat).toBeGreaterThan(51.501);
  });

  it("follows a right-angle turn instead of cutting the corner", () => {
    const stops = [stop("A", 51.5, -0.2), stop("B", 51.51, -0.19)];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.19 },
      { lat: 51.51, lon: -0.19 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);
    const cornerRatio =
      distanceMetresBetween(path[0]!, path[1]!) /
      (distanceMetresBetween(path[0]!, path[1]!) +
        distanceMetresBetween(path[1]!, path[2]!));
    const point = interpolateAlongStopSection(index.sections[0], cornerRatio);

    expect(point?.lat).toBeCloseTo(51.5, 4);
    expect(point?.lon).toBeCloseTo(-0.19, 4);
  });

  it("uses cumulative distance rather than vertex count", () => {
    const stops = [stop("A", 51.5, -0.2), stop("B", 51.5, -0.16)];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.198 },
      { lat: 51.5, lon: -0.196 },
      { lat: 51.5, lon: -0.194 },
      { lat: 51.5, lon: -0.192 },
      { lat: 51.5, lon: -0.16 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);
    const point = interpolateAlongStopSection(index.sections[0], 0.5);
    const vertexMid = path[2]!;

    expect(point).not.toBeNull();
    expect(distanceMetresBetween(point!, vertexMid)).toBeGreaterThan(200);
    expect(point!.lon).toBeGreaterThan(-0.19);
    expect(point!.lon).toBeLessThan(-0.17);
  });

  it("returns the section endpoints at progress 0 and 1", () => {
    const stops = [stop("A", 51.5, -0.2), stop("B", 51.5, -0.18)];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.501, lon: -0.19 },
      { lat: 51.5, lon: -0.18 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);

    expect(interpolateAlongStopSection(index.sections[0], 0)?.lon).toBeCloseTo(
      -0.2,
      4,
    );
    expect(interpolateAlongStopSection(index.sections[0], 1)?.lon).toBeCloseTo(
      -0.18,
      4,
    );
  });

  it("interpolates intermediate progress values along the path", () => {
    const stops = [stop("A", 51.5, -0.2), stop("B", 51.5, -0.18)];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.18 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);
    const quarter = interpolateAlongStopSection(index.sections[0], 0.25);
    const threeQuarter = interpolateAlongStopSection(index.sections[0], 0.75);

    expect(quarter!.lon).toBeLessThan(-0.19);
    expect(threeQuarter!.lon).toBeGreaterThan(-0.19);
  });

  it("uses inbound geometry for inbound vehicles", () => {
    const outboundStops = [stop("A", 51.5, -0.2), stop("B", 51.5, -0.18)];
    const inboundStops = [stop("B", 51.51, -0.18), stop("A", 51.51, -0.2)];
    const route: NormalizedRoute = {
      routeId: "14",
      routeName: "14",
      outbound: outboundStops,
      inbound: inboundStops,
      routePaths: {
        outbound: [
          [
            { lat: 51.5, lon: -0.2 },
            { lat: 51.5, lon: -0.18 },
          ],
        ],
        inbound: [
          [
            { lat: 51.51, lon: -0.18 },
            { lat: 51.51, lon: -0.2 },
          ],
        ],
      },
    };

    const outboundPoint = resolveVehicleGeoPosition(
      vehicle({ direction: "outbound", progress: 0.25 }),
      route,
    );
    const inboundPoint = resolveVehicleGeoPosition(
      vehicle({ direction: "inbound", progress: 0.75 }),
      route,
    );

    expect(outboundPoint?.lat).toBeCloseTo(51.5, 4);
    expect(inboundPoint?.lat).toBeCloseTo(51.51, 4);
  });
});

describe("routeMapPathPositioning association", () => {
  it("associates stops along an ordinary curved road", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.5016, -0.1964),
      stop("C", 51.5, -0.192),
    ];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5012, lon: -0.1982 },
      { lat: 51.5018, lon: -0.196 },
      { lat: 51.5012, lon: -0.1938 },
      { lat: 51.5, lon: -0.192 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);

    expect(index.associations.every((association) => association.reliable)).toBe(
      true,
    );
    expect(index.associations[1]?.projection?.distanceMetres ?? 999).toBeLessThan(
      20,
    );
    expect(index.sections.every((section) => section !== null)).toBe(true);
  });

  it("associates stops that sit slightly off the route path", () => {
    const stops = [stop("A", 51.5002, -0.2), stop("B", 51.5002, -0.18)];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.18 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);

    expect(index.associations.every((association) => association.reliable)).toBe(
      true,
    );
    expect(index.sections[0]).not.toBeNull();
  });

  it("does not treat the 150 metre limit as proof of a correct match", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.5007, -0.19),
      stop("C", 51.51, -0.185),
      stop("D", 51.5, -0.18),
    ];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.19 },
      { lat: 51.51, lon: -0.19 },
      { lat: 51.51, lon: -0.185 },
      { lat: 51.5008, lon: -0.19 },
      { lat: 51.5, lon: -0.18 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);
    const second = index.associations[1]?.projection;
    const laterVisitDistance = distanceMetresBetween(stops[1]!, path[4]!);

    expect(MAX_STOP_PATH_PROJECTION_METRES).toBe(150);
    expect(laterVisitDistance).toBeLessThan(MAX_STOP_PATH_PROJECTION_METRES);
    expect(index.associations[1]?.reliable).toBe(true);
    expect(second?.pathDistanceMetres).toBeLessThan(
      distanceMetresBetween(path[0]!, path[1]!) +
        distanceMetresBetween(path[1]!, path[2]!),
    );
    expect(index.associations[2]?.reliable).toBe(true);
  });

  it("keeps disconnected path segments separate", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.5, -0.19),
      stop("C", 51.6, -0.1),
      stop("D", 51.6, -0.09),
    ];
    const paths = [
      [
        { lat: 51.5, lon: -0.2 },
        { lat: 51.5, lon: -0.19 },
      ],
      [
        { lat: 51.6, lon: -0.1 },
        { lat: 51.6, lon: -0.09 },
      ],
    ];
    const index = buildDirectionPathIndex(stops, paths);

    expect(index.sections[0]).not.toBeNull();
    expect(index.sections[1]).toBeNull();
    expect(index.sections[2]).not.toBeNull();
  });

  it("falls back for a stop-to-stop section that would need an invented join", () => {
    const stops = [stop("A", 51.5, -0.2), stop("B", 51.6, -0.1)];
    const paths = [
      [
        { lat: 51.5, lon: -0.21 },
        { lat: 51.5, lon: -0.2 },
      ],
      [
        { lat: 51.6, lon: -0.1 },
        { lat: 51.6, lon: -0.09 },
      ],
    ];
    const index = buildDirectionPathIndex(stops, paths);

    expect(index.sections[0]).toBeNull();
  });

  it("does not snap a stop onto a later visit of the same road", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.5, -0.19),
      stop("C", 51.51, -0.19),
      stop("D", 51.5, -0.19),
      stop("E", 51.5, -0.18),
    ];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.19 },
      { lat: 51.51, lon: -0.19 },
      { lat: 51.51, lon: -0.185 },
      { lat: 51.5, lon: -0.185 },
      { lat: 51.5, lon: -0.19 },
      { lat: 51.5, lon: -0.18 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);
    const firstVisit = index.associations[1]?.projection?.pathDistanceMetres ?? 0;
    const secondVisit = index.associations[3]?.projection?.pathDistanceMetres ?? 0;

    expect(index.associations[1]?.reliable).toBe(true);
    expect(index.associations[3]?.reliable).toBe(true);
    expect(secondVisit).toBeGreaterThan(firstVisit + 200);
  });

  it("keeps an earlier stop on the first visit when the later visit is closer", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.5007, -0.19),
      stop("C", 51.51, -0.185),
      stop("D", 51.5, -0.18),
    ];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.19 },
      { lat: 51.51, lon: -0.19 },
      { lat: 51.51, lon: -0.185 },
      { lat: 51.5008, lon: -0.19 },
      { lat: 51.5, lon: -0.18 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);
    const firstVisitLimit =
      distanceMetresBetween(path[0]!, path[1]!) +
      distanceMetresBetween(path[1]!, path[2]!) +
      40;

    expect(index.associations[1]?.reliable).toBe(true);
    expect(index.associations[1]?.projection?.pathDistanceMetres).toBeLessThan(
      firstVisitLimit,
    );
    expect(index.sections[0]?.totalMetres ?? 0).toBeLessThan(firstVisitLimit);
  });

  it("keeps dense path vertices on the stop's true projection", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.5, -0.196),
      stop("C", 51.5, -0.192),
    ];
    const path = Array.from({ length: 17 }, (_, index) => ({
      lat: 51.5,
      lon: -0.2 + index * 0.0005,
    }));
    const index = buildDirectionPathIndex(stops, [path]);

    expect(index.associations[1]?.reliable).toBe(true);
    expect(index.associations[1]?.projection?.point.lon).toBeCloseTo(-0.196, 4);
    expect(index.associations[1]?.projection?.distanceMetres ?? 999).toBeLessThan(
      8,
    );
    expect(index.sections[0]?.totalMetres ?? 0).toBeGreaterThan(200);
  });

  it("does not snap a nearby later stop backward onto the previous stop", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.5, -0.198),
      stop("C", 51.5, -0.196),
    ];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.198 },
      { lat: 51.5, lon: -0.196 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);

    expect(index.associations[2]?.reliable).toBe(true);
    expect(index.associations[2]?.projection?.point.lon).toBeCloseTo(-0.196, 4);
    expect(index.sections[1]?.totalMetres ?? 0).toBeGreaterThan(80);
  });

  it("keeps a short U-turn stop on the outbound visit when the return is closer", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.50016, -0.199),
      stop("C", 51.50027, -0.2),
    ];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.199 },
      { lat: 51.5, lon: -0.1987 },
      { lat: 51.50027, lon: -0.1987 },
      { lat: 51.50027, lon: -0.199 },
      { lat: 51.50027, lon: -0.2 },
    ];
    const outboundVisit =
      distanceMetresBetween(path[0]!, path[1]!) +
      distanceMetresBetween(stops[1]!, path[1]!);
    const laterVisitDistance = distanceMetresBetween(stops[1]!, path[4]!);
    const visitSeparation = distanceMetresBetween(path[1]!, path[4]!);
    const index = buildDirectionPathIndex(stops, [path]);
    const projection = index.associations[1]?.projection;

    expect(visitSeparation).toBeLessThan(MAX_STOP_PATH_PROJECTION_METRES);
    expect(laterVisitDistance).toBeLessThan(
      distanceMetresBetween(stops[1]!, path[1]!),
    );
    expect(index.associations[1]?.reliable).toBe(true);
    expect(projection?.point.lat).toBeCloseTo(51.5, 4);
    expect(projection?.pathDistanceMetres ?? 999).toBeLessThan(
      outboundVisit + 40,
    );
    expect(index.sections[0]?.totalMetres ?? 999).toBeLessThan(
      outboundVisit + 40,
    );
  });

  it("recovers later associations after a short U-turn stop cannot be matched", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.50016, -0.199),
      stop("Off", 51.52, -0.199),
      stop("C", 51.50027, -0.2),
    ];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.199 },
      { lat: 51.5, lon: -0.1987 },
      { lat: 51.50027, lon: -0.1987 },
      { lat: 51.50027, lon: -0.199 },
      { lat: 51.50027, lon: -0.2 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);

    expect(index.associations[1]?.reliable).toBe(true);
    expect(index.associations[1]?.projection?.point.lat).toBeCloseTo(51.5, 4);
    expect(index.associations[2]?.reliable).toBe(false);
    expect(index.associations[3]?.reliable).toBe(true);
    expect(index.associations[3]?.projection?.point.lat).toBeCloseTo(51.50027, 4);
    expect(index.sections[1]).toBeNull();
    expect(index.sections[2]).toBeNull();
  });

  it("keeps a same-direction dual-carriageway stop on the first visit", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.50285, -0.1997),
      stop("C", 51.503, -0.19964),
      stop("D", 51.505, -0.19964),
    ];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.503, lon: -0.2 },
      { lat: 51.503, lon: -0.19964 },
      { lat: 51.506, lon: -0.19964 },
    ];
    const laterVisitPoint = { lat: 51.503, lon: -0.19964 };
    const firstVisitPoint = { lat: 51.50285, lon: -0.2 };
    const laterVisitDistance = distanceMetresBetween(stops[1]!, laterVisitPoint);
    const firstVisitDistance = distanceMetresBetween(stops[1]!, firstVisitPoint);
    const index = buildDirectionPathIndex(stops, [path]);
    const projection = index.associations[1]?.projection;

    expect(laterVisitDistance).toBeLessThan(MAX_STOP_PATH_PROJECTION_METRES);
    expect(laterVisitDistance).toBeLessThan(firstVisitDistance);
    expect(index.associations[1]?.reliable).toBe(true);
    expect(projection?.distanceMetres ?? 999).toBeLessThan(25);
    expect(projection?.pathDistanceMetres ?? 999).toBeLessThan(
      distanceMetresBetween(path[0]!, path[1]!) +
        distanceMetresBetween(path[1]!, path[2]!),
    );
    expect(index.associations[2]?.reliable).toBe(true);
    expect(index.associations[2]?.projection?.point.lon).toBeCloseTo(-0.19964, 4);
    expect(index.associations[3]?.reliable).toBe(true);
  });

  it("does not let consecutive stops jump to a closer later same-direction visit", () => {
    const stops = [
      stop("A", 51.5002, -0.2),
      stop("B", 51.5006, -0.19922),
      stop("C", 51.501, -0.19922),
      stop("D", 51.5, -0.1992),
      stop("E", 51.501, -0.1992),
    ];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5012, lon: -0.2 },
      { lat: 51.5012, lon: -0.1995 },
      { lat: 51.4996, lon: -0.1995 },
      { lat: 51.4996, lon: -0.1992 },
      { lat: 51.5012, lon: -0.1992 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);
    const laterVisitDistance = distanceMetresBetween(stops[1]!, {
      lat: 51.5006,
      lon: -0.1992,
    });
    const firstVisitDistance = distanceMetresBetween(stops[1]!, {
      lat: 51.5006,
      lon: -0.2,
    });

    expect(laterVisitDistance).toBeLessThan(firstVisitDistance);
    expect(firstVisitDistance).toBeLessThan(MAX_STOP_PATH_PROJECTION_METRES);
    if (index.associations[1]?.reliable) {
      expect(index.associations[1]?.projection?.point.lon).toBeCloseTo(-0.2, 4);
      expect(index.sections[0]?.totalMetres ?? 999).toBeLessThan(120);
    } else {
      expect(index.sections[0]).toBeNull();
    }
    if (index.associations[2]?.reliable) {
      expect(index.associations[2]?.projection?.point.lon).not.toBeCloseTo(
        -0.1992,
        4,
      );
    } else {
      expect(index.sections[1]).toBeNull();
    }
    expect(index.associations[3]?.reliable).toBe(true);
    expect(index.associations[3]?.projection?.point.lon).not.toBeCloseTo(-0.2, 4);
    expect(index.associations[4]?.reliable).toBe(true);
    expect(index.associations[4]?.projection?.point.lon).toBeCloseTo(-0.1992, 4);
  });

  it("keeps overlapping repeated geometry on the visit that matches stop order", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.502, -0.19978),
      stop("C", 51.5036, -0.1997),
      stop("D", 51.502, -0.1997),
      stop("E", 51.5036, -0.1994),
    ];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.504, lon: -0.2 },
      { lat: 51.504, lon: -0.1997 },
      { lat: 51.5, lon: -0.1997 },
      { lat: 51.5, lon: -0.1994 },
      { lat: 51.504, lon: -0.1994 },
    ];
    const laterCloserVisit = distanceMetresBetween(stops[1]!, {
      lat: 51.502,
      lon: -0.1997,
    });
    const firstVisit = distanceMetresBetween(stops[1]!, {
      lat: 51.502,
      lon: -0.2,
    });
    const index = buildDirectionPathIndex(stops, [path]);

    expect(laterCloserVisit).toBeLessThan(firstVisit);
    expect(laterCloserVisit).toBeLessThan(MAX_STOP_PATH_PROJECTION_METRES);
    expect(index.associations[1]?.reliable).toBe(true);
    expect(index.associations[1]?.projection?.point.lon).toBeCloseTo(-0.2, 4);
    expect(index.associations[3]?.reliable).toBe(true);
    expect(index.associations[3]?.projection?.point.lon).toBeCloseTo(-0.1997, 4);
    expect(index.associations[4]?.reliable).toBe(true);
    expect(index.associations[4]?.projection?.point.lon).toBeCloseTo(-0.1994, 4);
  });

  it("does not snap overlapping or branched stops onto a later shared road", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.5007, -0.19),
      stop("Branch", 51.505, -0.185),
      stop("C", 51.5, -0.18),
    ];
    const paths = [
      [
        { lat: 51.5, lon: -0.2 },
        { lat: 51.5, lon: -0.19 },
        { lat: 51.505, lon: -0.185 },
        { lat: 51.5008, lon: -0.19 },
        { lat: 51.5, lon: -0.18 },
      ],
      [
        { lat: 51.5, lon: -0.2 },
        { lat: 51.5, lon: -0.19 },
        { lat: 51.495, lon: -0.185 },
        { lat: 51.5, lon: -0.18 },
      ],
    ];
    const index = buildDirectionPathIndex(stops, paths);

    expect(index.associations[1]?.reliable).toBe(true);
    expect(index.associations[1]?.projection?.pathDistanceMetres).toBeLessThan(
      distanceMetresBetween(paths[0]![0]!, paths[0]![1]!) +
        distanceMetresBetween(paths[0]![1]!, paths[0]![2]!),
    );
    expect(index.associations[2]?.projection?.point.lat).toBeGreaterThan(51.502);
  });

  it("associates circular routes in stop order, including a repeated location", () => {
    const stops = [
      stop("Start", 51.5, -0.2, "490000001A"),
      stop("East", 51.5, -0.19, "490000002B"),
      stop("North", 51.51, -0.19, "490000003C"),
      stop("West", 51.51, -0.2, "490000004D"),
      stop("StartAgain", 51.5, -0.2, "490000005E"),
    ];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.19 },
      { lat: 51.51, lon: -0.19 },
      { lat: 51.51, lon: -0.2 },
      { lat: 51.5, lon: -0.2 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);
    const first = index.associations[0]?.projection?.pathDistanceMetres ?? -1;
    const last = index.associations[4]?.projection?.pathDistanceMetres ?? -1;

    expect(index.associations.every((association) => association.reliable)).toBe(
      true,
    );
    expect(first).toBeLessThan(50);
    expect(last).toBeGreaterThan(first + 500);
    expect(index.sections.every((section) => section !== null)).toBe(true);
  });

  it("does not let one unreliable stop corrupt later associations", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.5, -0.19),
      stop("Off", 51.52, -0.19),
      stop("C", 51.5, -0.18),
      stop("D", 51.5, -0.17),
    ];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.19 },
      { lat: 51.5, lon: -0.18 },
      { lat: 51.5, lon: -0.17 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);

    expect(index.associations[1]?.reliable).toBe(true);
    expect(index.associations[2]?.reliable).toBe(false);
    expect(index.associations[3]?.reliable).toBe(true);
    expect(index.associations[4]?.reliable).toBe(true);
    expect(index.sections[1]).toBeNull();
    expect(index.sections[2]).toBeNull();
    expect(index.sections[3]).not.toBeNull();
  });

  it("falls back when the only nearby visit runs against stop order", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.5015, -0.19),
      stop("C", 51.5, -0.18),
      stop("D", 51.5, -0.17),
    ];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.18 },
      { lat: 51.5, lon: -0.17 },
      { lat: 51.5015, lon: -0.17 },
      { lat: 51.5015, lon: -0.19 },
      { lat: 51.5015, lon: -0.2 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);
    const oppositeVisitDistance = distanceMetresBetween(stops[1]!, {
      lat: 51.5015,
      lon: -0.19,
    });
    const orderedVisitDistance = distanceMetresBetween(stops[1]!, {
      lat: 51.5,
      lon: -0.19,
    });

    expect(oppositeVisitDistance).toBeLessThan(MAX_STOP_PATH_PROJECTION_METRES);
    expect(orderedVisitDistance).toBeGreaterThan(MAX_STOP_PATH_PROJECTION_METRES);
    expect(index.associations[1]?.reliable).toBe(false);
    expect(index.associations[2]?.reliable).toBe(true);
    expect(index.associations[3]?.reliable).toBe(true);
    expect(index.sections[0]).toBeNull();
    expect(index.sections[1]).toBeNull();
    expect(index.sections[2]).not.toBeNull();
  });

  it("does not let one incorrect later-visit match corrupt later associations", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.5, -0.19),
      stop("C", 51.5014, -0.18),
      stop("D", 51.5, -0.17),
      stop("E", 51.5, -0.16),
    ];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.19 },
      { lat: 51.5, lon: -0.18 },
      { lat: 51.5, lon: -0.17 },
      { lat: 51.5, lon: -0.16 },
      { lat: 51.51, lon: -0.16 },
      { lat: 51.51, lon: -0.18 },
      { lat: 51.5014, lon: -0.18 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);
    const trueVisitDistance = distanceMetresBetween(stops[2]!, path[2]!);
    const laterVisitDistance = distanceMetresBetween(stops[2]!, path[7]!);

    expect(trueVisitDistance).toBeGreaterThan(MAX_STOP_PATH_PROJECTION_METRES);
    expect(laterVisitDistance).toBeLessThan(MAX_STOP_PATH_PROJECTION_METRES);
    expect(index.associations[1]?.reliable).toBe(true);
    expect(index.associations[2]?.reliable).toBe(false);
    expect(index.associations[3]?.reliable).toBe(true);
    expect(index.associations[4]?.reliable).toBe(true);
    expect(index.sections[1]).toBeNull();
    expect(index.sections[2]).toBeNull();
    expect(index.sections[3]).not.toBeNull();
  });

  it("keeps later associations ordered when a repeated stop identifier appears", () => {
    const stops = [
      stop("A", 51.5, -0.2, "same"),
      stop("B", 51.5, -0.19, "same"),
      stop("C", 51.5, -0.18, "later"),
    ];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.19 },
      { lat: 51.5, lon: -0.18 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);

    expect(index.associations.map((association) => association.reliable)).toEqual([
      true,
      true,
      true,
    ]);
    expect(
      index.associations[2]!.projection!.pathDistanceMetres,
    ).toBeGreaterThan(index.associations[1]!.projection!.pathDistanceMetres);
  });

  it("keeps branched overlapping geometry on the ordered stop sequence", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.5, -0.19),
      stop("Branch", 51.505, -0.185),
      stop("C", 51.5, -0.18),
    ];
    const paths = [
      [
        { lat: 51.5, lon: -0.2 },
        { lat: 51.5, lon: -0.19 },
        { lat: 51.505, lon: -0.185 },
        { lat: 51.5, lon: -0.18 },
      ],
      [
        { lat: 51.5, lon: -0.2 },
        { lat: 51.5, lon: -0.19 },
        { lat: 51.495, lon: -0.185 },
        { lat: 51.5, lon: -0.18 },
      ],
    ];
    const index = buildDirectionPathIndex(stops, paths);
    const branch = index.associations[2]?.projection;

    expect(index.associations.every((association) => association.reliable)).toBe(
      true,
    );
    expect(branch?.point.lat).toBeGreaterThan(51.502);
    expect(index.sections.every((section) => section !== null)).toBe(true);
  });

  it("prefers the ordered covering when duplicate disconnected segments exist", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.5, -0.19),
      stop("C", 51.5, -0.18),
    ];
    const paths = [
      [
        { lat: 51.5, lon: -0.2 },
        { lat: 51.5, lon: -0.19 },
        { lat: 51.5, lon: -0.18 },
      ],
      [
        { lat: 51.5001, lon: -0.2 },
        { lat: 51.5001, lon: -0.19 },
      ],
    ];
    const index = buildDirectionPathIndex(stops, paths);

    expect(index.associations.every((association) => association.reliable)).toBe(
      true,
    );
    expect(index.sections[0]).not.toBeNull();
    expect(index.sections[1]).not.toBeNull();
  });

  it("keeps equal-coverage duplicate paths from stealing a terminus stop", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.5, -0.19),
      stop("C", 51.5, -0.18),
    ];
    const paths = [
      [
        { lat: 51.5, lon: -0.2 },
        { lat: 51.5, lon: -0.19 },
        { lat: 51.50004, lon: -0.18 },
      ],
      [
        { lat: 51.50002, lon: -0.2 },
        { lat: 51.50002, lon: -0.19 },
        { lat: 51.5, lon: -0.18 },
      ],
    ];
    const index = buildDirectionPathIndex(stops, paths);
    const chainIndexes = index.associations.map(
      (association) => association.projection?.chainIndex,
    );

    expect(index.associations.every((association) => association.reliable)).toBe(
      true,
    );
    expect(new Set(chainIndexes).size).toBe(1);
    expect(index.sections.every((section) => section !== null)).toBe(true);
  });
});

describe("routeMapPathPositioning fallback and reuse", () => {
  it("falls back to straight-line interpolation when geometry is missing", () => {
    const stops = [stop("A", 51.46, -0.21), stop("B", 51.47, -0.2)];
    const route: NormalizedRoute = {
      routeId: "337",
      routeName: "337",
      outbound: stops,
      inbound: [],
    };
    const point = resolveVehicleGeoPosition(
      vehicle({ progress: 0.25 }),
      route,
    );

    expect(point?.lat).toBeGreaterThan(51.46);
    expect(point?.lat).toBeLessThan(51.47);
  });

  it("falls back when geometry is malformed", () => {
    const stops = [stop("A", 51.5, -0.2), stop("B", 51.5, -0.18)];
    const route = routeWithPath(stops, [{ lat: 51.5, lon: -0.2 }]);
    const point = resolveRoadFollowingGeoPosition(
      route,
      "outbound",
      stops,
      0,
      0.5,
    );

    expect(point).toBeNull();
    expect(resolveVehicleGeoPosition(vehicle({ progress: 0.25 }), route)).toEqual({
      lat: 51.5,
      lon: -0.19,
    });
  });

  it("falls back per section when a road path jump is implausible", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.5, -0.19),
      stop("C", 51.5, -0.18),
    ];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.19 },
      { lat: 51.53, lon: -0.19 },
      { lat: 51.53, lon: -0.18 },
      { lat: 51.5, lon: -0.18 },
    ];
    const index = buildDirectionPathIndex(stops, [path]);
    const route = routeWithPath(stops, path);
    const fallbackPoint = resolveVehicleGeoPosition(
      vehicle({ progress: 0.75 }),
      route,
    );

    expect(index.associations[1]?.reliable).toBe(true);
    expect(index.sections[1]).toBeNull();
    expect(fallbackPoint).not.toBeNull();
    expect(fallbackPoint!.lat).toBeCloseTo(51.5, 3);
  });

  it("keeps vehicles visible when a stop association is unreliable", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("B", 51.52, -0.19),
      stop("C", 51.5, -0.18),
    ];
    const route = routeWithPath(stops, [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.19 },
      { lat: 51.5, lon: -0.18 },
    ]);
    const point = resolveVehicleGeoPosition(
      vehicle({ progress: 0.25 }),
      route,
    );

    expect(point).not.toBeNull();
  });

  it("clamps invalid or out-of-range progress through the existing mapper", () => {
    const stops = [stop("A", 51.5, -0.2), stop("B", 51.51, -0.19), stop("C", 51.52, -0.18)];
    const route = routeWithPath(stops, [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.51, lon: -0.19 },
      { lat: 51.52, lon: -0.18 },
    ]);

    expect(
      resolveVehicleGeoPosition(vehicle({ progress: -4 }), route)?.lat,
    ).toBeCloseTo(51.5, 3);
    expect(
      resolveVehicleGeoPosition(vehicle({ progress: 4 }), route)?.lat,
    ).toBeCloseTo(51.52, 3);
  });

  it("preserves terminus layover snaps", () => {
    const stops = [stop("A", 51.5, -0.2), stop("B", 51.51, -0.19)];
    const route = routeWithPath(stops, [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.505, lon: -0.195 },
      { lat: 51.51, lon: -0.19 },
    ]);

    expect(
      resolveVehicleGeoPosition(
        vehicle({
          markerState: "terminus-layover",
          terminusLayoverKind: "leg-start",
        }),
        route,
      ),
    ).toEqual({ lat: 51.5, lon: -0.2 });
  });

  it("still places ghost and stale vehicles", () => {
    const stops = [stop("A", 51.5, -0.2), stop("B", 51.51, -0.19)];
    const route = routeWithPath(stops, [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.505, lon: -0.198 },
      { lat: 51.51, lon: -0.19 },
    ]);

    expect(
      resolveVehicleGeoPosition(
        vehicle({
          ghostStatus: "suspectedGhost",
          isSuspectedGhost: true,
          progress: 0.25,
        }),
        route,
      ),
    ).not.toBeNull();
    expect(
      resolveVehicleGeoPosition(
        vehicle({
          ghostStatus: "stale",
          predictionConfidence: "stale",
          progress: 0.25,
        }),
        route,
      ),
    ).not.toBeNull();
  });

  it("reuses the precomputed direction index for the same route object", () => {
    const stops = [stop("A", 51.5, -0.2), stop("B", 51.5, -0.18)];
    const route = routeWithPath(stops, [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.19 },
      { lat: 51.5, lon: -0.18 },
    ]);

    const first = getDirectionPathIndex(route, "outbound", stops);
    const second = getDirectionPathIndex(route, "outbound", stops);

    expect(second).toBe(first);
  });
});
