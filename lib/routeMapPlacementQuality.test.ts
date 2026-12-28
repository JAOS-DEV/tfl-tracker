import { describe, expect, it } from "vitest";
import { LIVE_ASSOCIATION_FIXTURES } from "@/lib/routeMapLiveAssociationFixtures";
import { evaluateDirectionPlacementQuality } from "@/lib/routeMapPlacementQuality";
import { buildDirectionPathIndex } from "@/lib/routeMapPathPositioning";
import type { GeographicStop } from "@/lib/routeMapGeometry";

function stop(id: string, lat: number, lon: number): GeographicStop {
  return {
    id,
    name: id,
    naptanId: id,
    lat,
    lon,
    isTimingPoint: false,
  };
}

describe("routeMapPlacementQuality", () => {
  it("reports association distance quality rather than reliability alone", () => {
    const stops = [stop("A", 51.5, -0.2), stop("B", 51.5, -0.19)];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.19 },
    ];
    const quality = evaluateDirectionPlacementQuality(stops, [path]);

    expect(quality.reliableStopCount).toBe(2);
    expect(quality.medianAssociationMetres).toBeLessThan(1);
    expect(quality.maxAssociationMetres).toBeLessThan(1);
    expect(quality.reliableSectionCoverage).toBe(1);
    expect(quality.sequenceBreakCount).toBe(0);
    expect(quality.preprocessMs).toBeGreaterThanOrEqual(0);
  });

  it("records fallback frequency for unmatched stops", () => {
    const stops = [
      stop("A", 51.5, -0.2),
      stop("Off", 51.52, -0.19),
      stop("B", 51.5, -0.18),
    ];
    const path = [
      { lat: 51.5, lon: -0.2 },
      { lat: 51.5, lon: -0.18 },
    ];
    const quality = evaluateDirectionPlacementQuality(stops, [path]);

    expect(quality.fallbackStopCount).toBe(1);
    expect(quality.fallbackSectionCount).toBe(2);
    expect(quality.reliableSectionCoverage).toBe(0);
  });
});

describe("live association failure fixtures", () => {
  for (const fixture of LIVE_ASSOCIATION_FIXTURES) {
    it(`associates ${fixture.id} with the nearby ordered road`, () => {
      const index = buildDirectionPathIndex(fixture.stops, fixture.paths);
      const focusIndex = fixture.stops.findIndex(
        (entry) => entry.name === fixture.focusStop,
      );
      const association = index.associations[focusIndex];
      const quality = evaluateDirectionPlacementQuality(
        fixture.stops,
        fixture.paths,
        index,
      );

      expect(focusIndex).toBeGreaterThanOrEqual(0);
      expect(association?.reliable).toBe(true);
      expect(association?.projection?.distanceMetres ?? 999).toBeLessThan(20);
      expect(quality.maxExcessMetres).toBeLessThan(25);
      expect(quality.sequenceBreakCount).toBe(0);
    });
  }
});
