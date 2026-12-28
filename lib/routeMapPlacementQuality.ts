import { distanceMetresBetween } from "@/lib/mapUserLocation";
import type { GeoPoint, GeographicStop } from "@/lib/routeMapGeometry";
import {
  buildDirectionPathIndex,
  MAX_ASSOCIATION_BACKTRACK_METRES,
  MAX_SECTION_PATH_EXTRA_METRES,
  MAX_SECTION_PATH_RATIO,
  MAX_STOP_PATH_PROJECTION_METRES,
  type DirectionPathIndex,
} from "@/lib/routeMapPathPositioning";

export interface PlacementOutlier {
  stopIndex: number;
  stopName: string;
  associatedMetres: number;
  closestMetres: number;
  excessMetres: number;
}

export interface DirectionPlacementQuality {
  stopCount: number;
  reliableStopCount: number;
  fallbackStopCount: number;
  fallbackSectionCount: number;
  reliableSectionCount: number;
  sectionCount: number;
  reliableSectionCoverage: number;
  medianAssociationMetres: number;
  p95AssociationMetres: number;
  maxAssociationMetres: number;
  medianExcessMetres: number;
  p95ExcessMetres: number;
  maxExcessMetres: number;
  sequenceBreakCount: number;
  implausibleSectionCount: number;
  traversalErrorCount: number;
  preprocessMs: number;
  outliers: PlacementOutlier[];
}

function projectDistance(point: GeoPoint, start: GeoPoint, end: GeoPoint): number {
  const latitudeScale = Math.cos((start.lat * Math.PI) / 180);
  const endX = (end.lon - start.lon) * latitudeScale;
  const endY = end.lat - start.lat;
  const pointX = (point.lon - start.lon) * latitudeScale;
  const pointY = point.lat - start.lat;
  const lengthSquared = endX ** 2 + endY ** 2;
  const rawT =
    lengthSquared <= 0 ? 0 : (pointX * endX + pointY * endY) / lengthSquared;
  const t = Math.max(0, Math.min(1, rawT));
  return distanceMetresBetween(point, {
    lat: start.lat + (end.lat - start.lat) * t,
    lon: start.lon + (end.lon - start.lon) * t,
  });
}

export function closestPathDistanceMetres(
  stop: GeoPoint,
  paths: GeoPoint[][],
): number {
  let best = Number.POSITIVE_INFINITY;
  for (const path of paths) {
    for (let index = 0; index < path.length - 1; index += 1) {
      best = Math.min(best, projectDistance(stop, path[index]!, path[index + 1]!));
    }
  }
  return best;
}

function percentile(values: number[], percentileValue: number): number {
  if (values.length === 0) {
    return 0;
  }

  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((percentileValue / 100) * sorted.length) - 1),
  );
  return sorted[index] ?? 0;
}

function isPlausibleSectionLength(
  start: GeographicStop,
  end: GeographicStop,
  pathMetres: number,
): boolean {
  const straightMetres = distanceMetresBetween(start, end);
  const allowedMetres = Math.max(
    straightMetres * MAX_SECTION_PATH_RATIO,
    straightMetres + MAX_SECTION_PATH_EXTRA_METRES,
  );
  return pathMetres <= allowedMetres + MAX_ASSOCIATION_BACKTRACK_METRES;
}

export function evaluateDirectionPlacementQuality(
  stops: GeographicStop[],
  paths: GeoPoint[][] | undefined,
  existingIndex?: DirectionPathIndex,
): DirectionPlacementQuality {
  const started = performance.now();
  const index = existingIndex ?? buildDirectionPathIndex(stops, paths);
  const preprocessMs = performance.now() - started;
  const geometry = paths ?? [];
  const distances: number[] = [];
  const excesses: number[] = [];
  const outliers: PlacementOutlier[] = [];
  let fallbackStopCount = 0;
  let sequenceBreakCount = 0;
  let traversalErrorCount = 0;
  let previousPathDistance: number | null = null;
  let previousChainIndex: number | null = null;
  let previousStop: GeographicStop | null = null;

  for (const association of index.associations) {
    const stop = stops[association.stopIndex];
    if (!stop) {
      continue;
    }

    if (!association.reliable || !association.projection) {
      fallbackStopCount += 1;
      previousPathDistance = null;
      previousChainIndex = null;
      previousStop = stop;
      continue;
    }

    const associatedMetres = association.projection.distanceMetres;
    const closestMetres = closestPathDistanceMetres(stop, geometry);
    const excessMetres = Number.isFinite(closestMetres)
      ? Math.max(0, associatedMetres - closestMetres)
      : 0;
    distances.push(associatedMetres);
    excesses.push(excessMetres);

    if (
      previousPathDistance !== null &&
      previousChainIndex === association.projection.chainIndex &&
      association.projection.pathDistanceMetres + MAX_ASSOCIATION_BACKTRACK_METRES <
        previousPathDistance
    ) {
      sequenceBreakCount += 1;
    }

    const closestIsValid =
      closestMetres <= MAX_STOP_PATH_PROJECTION_METRES &&
      previousStop !== null &&
      previousPathDistance !== null;
    if (excessMetres > 25 && associatedMetres > 30 && closestIsValid) {
      traversalErrorCount += 1;
    }

    if (associatedMetres > 40 || excessMetres > 25) {
      outliers.push({
        stopIndex: association.stopIndex,
        stopName: stop.name,
        associatedMetres: Number(associatedMetres.toFixed(1)),
        closestMetres: Number(
          (Number.isFinite(closestMetres) ? closestMetres : 0).toFixed(1),
        ),
        excessMetres: Number(excessMetres.toFixed(1)),
      });
    }

    previousPathDistance = association.projection.pathDistanceMetres;
    previousChainIndex = association.projection.chainIndex;
    previousStop = stop;
  }

  let fallbackSectionCount = 0;
  let implausibleSectionCount = 0;
  for (let sectionIndex = 0; sectionIndex < index.sections.length; sectionIndex += 1) {
    const section = index.sections[sectionIndex];
    if (!section) {
      fallbackSectionCount += 1;
      continue;
    }

    const start = stops[sectionIndex];
    const end = stops[sectionIndex + 1];
    if (start && end && !isPlausibleSectionLength(start, end, section.totalMetres)) {
      implausibleSectionCount += 1;
    }
  }

  const reliableSectionCount = index.sections.filter(
    (section) => section !== null,
  ).length;

  return {
    stopCount: stops.length,
    reliableStopCount: distances.length,
    fallbackStopCount,
    fallbackSectionCount,
    reliableSectionCount,
    sectionCount: index.sections.length,
    reliableSectionCoverage:
      index.sections.length === 0
        ? 0
        : reliableSectionCount / index.sections.length,
    medianAssociationMetres: percentile(distances, 50),
    p95AssociationMetres: percentile(distances, 95),
    maxAssociationMetres: distances.length === 0 ? 0 : Math.max(...distances),
    medianExcessMetres: percentile(excesses, 50),
    p95ExcessMetres: percentile(excesses, 95),
    maxExcessMetres: excesses.length === 0 ? 0 : Math.max(...excesses),
    sequenceBreakCount,
    implausibleSectionCount,
    traversalErrorCount,
    preprocessMs,
    outliers,
  };
}
