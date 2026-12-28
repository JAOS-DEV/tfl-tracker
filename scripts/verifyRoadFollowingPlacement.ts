import { getGeographicStops } from "../lib/routeMapGeometry";
import { evaluateDirectionPlacementQuality } from "../lib/routeMapPlacementQuality";
import type { NormalizedRoute, RouteDirection } from "../lib/tfl/types";

const ROUTES = [
  "h2",
  "43",
  "337",
  "14",
  "22",
  "24",
  "88",
  "149",
  "390",
  "11",
  "29",
  "38",
  "73",
  "176",
  "253",
  "336",
  "w15",
  "c10",
] as const;

async function loadRoute(routeId: string): Promise<NormalizedRoute> {
  const response = await fetch(
    `http://localhost:3000/api/tfl/route-sequence?routeId=${encodeURIComponent(routeId)}`,
  );
  if (!response.ok) {
    throw new Error(
      `Route sequence request failed for ${routeId}: ${response.status}`,
    );
  }

  const payload = (await response.json()) as { route?: NormalizedRoute };
  if (!payload.route) {
    throw new Error(`Route sequence payload missing for ${routeId}`);
  }
  return payload.route;
}

function summarise(route: NormalizedRoute, direction: RouteDirection) {
  const stops = getGeographicStops(route, direction);
  const quality = evaluateDirectionPlacementQuality(
    stops,
    route.routePaths?.[direction],
  );
  return {
    direction,
    stops: quality.stopCount,
    reliableStops: quality.reliableStopCount,
    fallbackStops: quality.fallbackStopCount,
    fallbackSections: quality.fallbackSectionCount,
    coverage: Number(quality.reliableSectionCoverage.toFixed(3)),
    median: Number(quality.medianAssociationMetres.toFixed(1)),
    p95: Number(quality.p95AssociationMetres.toFixed(1)),
    max: Number(quality.maxAssociationMetres.toFixed(1)),
    medianExcess: Number(quality.medianExcessMetres.toFixed(1)),
    p95Excess: Number(quality.p95ExcessMetres.toFixed(1)),
    maxExcess: Number(quality.maxExcessMetres.toFixed(1)),
    sequenceBreaks: quality.sequenceBreakCount,
    implausibleSections: quality.implausibleSectionCount,
    traversalErrors: quality.traversalErrorCount,
    preprocessMs: Number(quality.preprocessMs.toFixed(1)),
    outliers: quality.outliers,
  };
}

async function main(): Promise<void> {
  const reports = [];
  for (const routeId of ROUTES) {
    const route = await loadRoute(routeId);
    reports.push({
      routeId,
      outbound: summarise(route, "outbound"),
      inbound: summarise(route, "inbound"),
    });
  }

  console.log(JSON.stringify({ routes: reports }, null, 2));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
