import { distanceMetresBetween } from "@/lib/mapUserLocation";
import type { GeoPoint, GeographicStop } from "@/lib/routeMapGeometry";
import type { NormalizedRoute, RouteDirection } from "@/lib/tfl/types";

export const MAX_STOP_PATH_PROJECTION_METRES = 150;
export const PATH_SEGMENT_CONNECT_METRES = 40;
export const CLOSED_PATH_ENDPOINT_METRES = 40;
export const MAX_ASSOCIATION_BACKTRACK_METRES = 25;
export const MAX_SECTION_PATH_RATIO = 3.5;
export const MAX_SECTION_PATH_EXTRA_METRES = 450;

const VISIT_HEADING_REVERSAL_RADIANS = (120 * Math.PI) / 180;
const VISIT_DISTANCE_RISE_METRES = 12;
const AMBIGUOUS_ASSOCIATION_METRES = 40;
const AMBIGUOUS_CLOSER_GAIN_METRES = 25;

export interface PathProjection {
  chainIndex: number;
  segmentIndex: number;
  vertexIndex: number;
  t: number;
  point: GeoPoint;
  distanceMetres: number;
  pathDistanceMetres: number;
}

export interface StopPathAssociation {
  stopIndex: number;
  reliable: boolean;
  projection: PathProjection | null;
}

export interface StopPathSection {
  points: GeoPoint[];
  cumulativeMetres: number[];
  totalMetres: number;
}

export interface DirectionPathIndex {
  associations: StopPathAssociation[];
  sections: Array<StopPathSection | null>;
}

interface IndexedSegment {
  points: GeoPoint[];
  cumulativeMetres: number[];
  totalMetres: number;
}

interface PathChain {
  chainIndex: number;
  segments: IndexedSegment[];
  segmentOffsets: number[];
  totalMetres: number;
  closed: boolean;
}

interface ChainCandidate extends PathProjection {
  stopIndex: number;
  heading: number | null;
}

interface SequenceNode {
  candidate: ChainCandidate;
  matched: number;
  cost: number;
  prevStop: number;
  prevIndex: number;
}

const indexCache = new WeakMap<
  NormalizedRoute,
  Map<RouteDirection, DirectionPathIndex>
>();

function isValidPoint(point: GeoPoint | undefined): point is GeoPoint {
  return Boolean(
    point &&
      Number.isFinite(point.lat) &&
      Number.isFinite(point.lon) &&
      Math.abs(point.lat) <= 90 &&
      Math.abs(point.lon) <= 180 &&
      !(point.lat === 0 && point.lon === 0),
  );
}

function interpolateLinear(start: GeoPoint, end: GeoPoint, t: number): GeoPoint {
  const clamped = Math.max(0, Math.min(1, t));
  return {
    lat: start.lat + (end.lat - start.lat) * clamped,
    lon: start.lon + (end.lon - start.lon) * clamped,
  };
}

function projectPointToSegment(
  point: GeoPoint,
  start: GeoPoint,
  end: GeoPoint,
): { t: number; point: GeoPoint; distanceMetres: number } {
  const latitudeScale = Math.cos((start.lat * Math.PI) / 180);
  const startX = 0;
  const startY = 0;
  const endX = (end.lon - start.lon) * latitudeScale;
  const endY = end.lat - start.lat;
  const pointX = (point.lon - start.lon) * latitudeScale;
  const pointY = point.lat - start.lat;
  const lengthSquared = (endX - startX) ** 2 + (endY - startY) ** 2;
  const rawT =
    lengthSquared <= 0
      ? 0
      : ((pointX - startX) * (endX - startX) + (pointY - startY) * (endY - startY)) /
        lengthSquared;
  const t = Math.max(0, Math.min(1, rawT));
  const projected = interpolateLinear(start, end, t);

  return {
    t,
    point: projected,
    distanceMetres: distanceMetresBetween(point, projected),
  };
}

function indexSegment(points: GeoPoint[]): IndexedSegment | null {
  const validPoints = points.filter(isValidPoint);
  if (validPoints.length < 2) {
    return null;
  }

  const cumulativeMetres = [0];
  for (let index = 1; index < validPoints.length; index += 1) {
    cumulativeMetres.push(
      cumulativeMetres[index - 1]! +
        distanceMetresBetween(validPoints[index - 1]!, validPoints[index]!),
    );
  }

  return {
    points: validPoints,
    cumulativeMetres,
    totalMetres: cumulativeMetres[cumulativeMetres.length - 1] ?? 0,
  };
}

function segmentsConnect(left: IndexedSegment, right: IndexedSegment): boolean {
  const leftEnd = left.points[left.points.length - 1];
  const rightStart = right.points[0];
  if (!leftEnd || !rightStart) {
    return false;
  }

  return distanceMetresBetween(leftEnd, rightStart) <= PATH_SEGMENT_CONNECT_METRES;
}

function buildPathChains(paths: GeoPoint[][] | undefined): PathChain[] {
  if (!paths?.length) {
    return [];
  }

  const indexed = paths
    .map((path) => indexSegment(path))
    .filter((segment): segment is IndexedSegment => segment !== null);

  const chains: PathChain[] = [];
  let currentSegments: IndexedSegment[] = [];

  const flushChain = (): void => {
    if (currentSegments.length === 0) {
      return;
    }

    const segmentOffsets: number[] = [];
    let totalMetres = 0;
    for (const segment of currentSegments) {
      segmentOffsets.push(totalMetres);
      totalMetres += segment.totalMetres;
    }

    const firstPoint = currentSegments[0]?.points[0];
    const lastSegment = currentSegments[currentSegments.length - 1];
    const lastPoint = lastSegment?.points[lastSegment.points.length - 1];
    const closed = Boolean(
      firstPoint &&
        lastPoint &&
        distanceMetresBetween(firstPoint, lastPoint) <= CLOSED_PATH_ENDPOINT_METRES,
    );

    chains.push({
      chainIndex: chains.length,
      segments: currentSegments,
      segmentOffsets,
      totalMetres,
      closed,
    });
    currentSegments = [];
  };

  for (const segment of indexed) {
    const previous = currentSegments[currentSegments.length - 1];
    if (previous && !segmentsConnect(previous, segment)) {
      flushChain();
    }
    currentSegments.push(segment);
  }
  flushChain();

  return chains;
}

function pathDistanceOnChain(
  chain: PathChain,
  segmentIndex: number,
  vertexIndex: number,
  t: number,
): number {
  const segment = chain.segments[segmentIndex];
  if (!segment) {
    return 0;
  }

  const startDistance = segment.cumulativeMetres[vertexIndex] ?? 0;
  const endDistance = segment.cumulativeMetres[vertexIndex + 1] ?? startDistance;
  return (
    (chain.segmentOffsets[segmentIndex] ?? 0) +
    startDistance +
    (endDistance - startDistance) * t
  );
}

function segmentHeading(
  chain: PathChain,
  candidate: ChainCandidate,
): number | null {
  const segment = chain.segments[candidate.segmentIndex];
  const start = segment?.points[candidate.vertexIndex];
  const end = segment?.points[candidate.vertexIndex + 1];
  if (!start || !end) {
    return null;
  }

  const latitudeScale = Math.cos((start.lat * Math.PI) / 180);
  const east = (end.lon - start.lon) * latitudeScale;
  const north = end.lat - start.lat;
  if (east === 0 && north === 0) {
    return null;
  }

  return Math.atan2(east, north);
}

function headingDeltaRadians(left: number, right: number): number {
  let delta = Math.abs(left - right) % (Math.PI * 2);
  if (delta > Math.PI) {
    delta = Math.PI * 2 - delta;
  }
  return delta;
}

function candidatesAreContinuous(
  chain: PathChain,
  previous: ChainCandidate,
  next: ChainCandidate,
): boolean {
  if (next.segmentIndex === previous.segmentIndex) {
    return (
      next.vertexIndex === previous.vertexIndex ||
      next.vertexIndex === previous.vertexIndex + 1
    );
  }

  if (next.segmentIndex !== previous.segmentIndex + 1) {
    return false;
  }

  const previousSegment = chain.segments[previous.segmentIndex];
  if (!previousSegment) {
    return false;
  }

  return (
    previous.vertexIndex === previousSegment.points.length - 2 &&
    next.vertexIndex === 0
  );
}

function closestCandidate(candidates: ChainCandidate[]): ChainCandidate {
  return candidates.reduce((best, candidate) =>
    candidate.distanceMetres < best.distanceMetres ? candidate : best,
  );
}

function groupCandidatesIntoVisits(
  candidates: ChainCandidate[],
  chain: PathChain,
): ChainCandidate[] {
  const sorted = [...candidates].sort((left, right) => {
    if (left.pathDistanceMetres !== right.pathDistanceMetres) {
      return left.pathDistanceMetres - right.pathDistanceMetres;
    }
    return left.distanceMetres - right.distanceMetres;
  });

  const visits: ChainCandidate[][] = [];
  let current: ChainCandidate[] = [];
  let visitHeading: number | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  let leftMinimum = false;

  const startVisit = (candidate: ChainCandidate, heading: number | null): void => {
    current = [candidate];
    visitHeading = heading;
    bestDistance = candidate.distanceMetres;
    leftMinimum = false;
  };

  const flushVisit = (): void => {
    if (current.length > 0) {
      visits.push(current);
    }
    current = [];
    visitHeading = null;
    bestDistance = Number.POSITIVE_INFINITY;
    leftMinimum = false;
  };

  for (const candidate of sorted) {
    const heading = segmentHeading(chain, candidate);
    const previous = current[current.length - 1];

    if (!previous) {
      startVisit(candidate, heading);
      continue;
    }

    const discontinuous = !candidatesAreContinuous(chain, previous, candidate);
    const reversed =
      visitHeading !== null &&
      heading !== null &&
      headingDeltaRadians(visitHeading, heading) >=
        VISIT_HEADING_REVERSAL_RADIANS;
    const approachingAgain =
      leftMinimum &&
      candidate.distanceMetres + VISIT_DISTANCE_RISE_METRES <
        previous.distanceMetres;

    if (discontinuous || reversed || approachingAgain) {
      flushVisit();
      startVisit(candidate, heading);
      continue;
    }

    current.push(candidate);
    if (candidate.distanceMetres > bestDistance + VISIT_DISTANCE_RISE_METRES) {
      leftMinimum = true;
    }
    bestDistance = Math.min(bestDistance, candidate.distanceMetres);
    if (visitHeading === null) {
      visitHeading = heading;
    }
  }
  flushVisit();

  return visits.map(closestCandidate);
}

function collectStopCandidates(
  stop: GeographicStop,
  stopIndex: number,
  chain: PathChain,
): ChainCandidate[] {
  const candidates: ChainCandidate[] = [];

  for (const [segmentIndex, segment] of chain.segments.entries()) {
    for (let vertexIndex = 0; vertexIndex < segment.points.length - 1; vertexIndex += 1) {
      const start = segment.points[vertexIndex]!;
      const end = segment.points[vertexIndex + 1]!;
      const projected = projectPointToSegment(stop, start, end);
      if (projected.distanceMetres > MAX_STOP_PATH_PROJECTION_METRES) {
        continue;
      }

      const candidate: ChainCandidate = {
        stopIndex,
        chainIndex: chain.chainIndex,
        segmentIndex,
        vertexIndex,
        t: projected.t,
        point: projected.point,
        distanceMetres: projected.distanceMetres,
        pathDistanceMetres: pathDistanceOnChain(
          chain,
          segmentIndex,
          vertexIndex,
          projected.t,
        ),
        heading: null,
      };
      candidate.heading = segmentHeading(chain, candidate);
      candidates.push(candidate);
    }
  }

  return groupCandidatesIntoVisits(candidates, chain);
}

function isForwardCandidate(
  candidate: PathProjection,
  previous: PathProjection | null,
): boolean {
  if (!previous) {
    return true;
  }

  return (
    candidate.pathDistanceMetres + MAX_ASSOCIATION_BACKTRACK_METRES >=
    previous.pathDistanceMetres
  );
}

function isPlausiblePathJump(
  fromStop: GeographicStop | null,
  toStop: GeographicStop,
  fromProjection: PathProjection | null,
  toProjection: PathProjection,
): boolean {
  if (!fromStop || !fromProjection) {
    return true;
  }

  const straightMetres = distanceMetresBetween(fromStop, toStop);
  const pathJumpMetres =
    toProjection.pathDistanceMetres - fromProjection.pathDistanceMetres;
  if (pathJumpMetres + MAX_ASSOCIATION_BACKTRACK_METRES < 0) {
    return false;
  }

  const allowedMetres =
    Math.max(
      straightMetres * MAX_SECTION_PATH_RATIO,
      straightMetres + MAX_SECTION_PATH_EXTRA_METRES,
    ) + MAX_ASSOCIATION_BACKTRACK_METRES;

  return pathJumpMetres <= allowedMetres;
}

function isSequenceConsistent(
  candidate: ChainCandidate,
  stop: GeographicStop,
  previousStop: GeographicStop | null,
  previous: PathProjection | null,
): boolean {
  return (
    candidate.distanceMetres <= MAX_STOP_PATH_PROJECTION_METRES &&
    isForwardCandidate(candidate, previous) &&
    isPlausiblePathJump(previousStop, stop, previous, candidate)
  );
}

function skipsToReversedVisit(
  candidate: ChainCandidate,
  stop: GeographicStop,
  previousStop: GeographicStop,
  previous: PathProjection,
  candidates: ChainCandidate[],
): boolean {
  const candidateHeading = candidate.heading;
  if (candidateHeading === null) {
    return false;
  }

  return candidates.some((earlier) => {
    if (
      earlier.pathDistanceMetres + 20 >= candidate.pathDistanceMetres ||
      earlier.heading === null ||
      !isSequenceConsistent(earlier, stop, previousStop, previous)
    ) {
      return false;
    }

    return (
      headingDeltaRadians(earlier.heading, candidateHeading) >=
        VISIT_HEADING_REVERSAL_RADIANS &&
      candidate.distanceMetres + 12 >= earlier.distanceMetres
    );
  });
}

function isBetterNode(candidate: SequenceNode, current: SequenceNode | null): boolean {
  if (!current) {
    return true;
  }
  if (candidate.matched !== current.matched) {
    return candidate.matched > current.matched;
  }
  return candidate.cost < current.cost;
}

function chooseSequence(
  stops: GeographicStop[],
  candidatesByStop: ChainCandidate[][],
): Array<ChainCandidate | null> {
  const layers: SequenceNode[][] = candidatesByStop.map(() => []);

  for (const [stopIndex, candidates] of candidatesByStop.entries()) {
    const stop = stops[stopIndex];
    if (!stop) {
      continue;
    }

    for (const candidate of candidates) {
      let best: SequenceNode = {
        candidate,
        matched: 1,
        cost: candidate.distanceMetres,
        prevStop: -1,
        prevIndex: -1,
      };

      for (let prevStop = stopIndex - 1; prevStop >= 0; prevStop -= 1) {
        const previousStop = stops[prevStop];
        if (!previousStop) {
          continue;
        }

        for (const [prevIndex, previous] of layers[prevStop]!.entries()) {
          if (
            !isSequenceConsistent(
              candidate,
              stop,
              previousStop,
              previous.candidate,
            ) ||
            skipsToReversedVisit(
              candidate,
              stop,
              previousStop,
              previous.candidate,
              candidates,
            )
          ) {
            continue;
          }

          const node: SequenceNode = {
            candidate,
            matched: previous.matched + 1,
            cost: previous.cost + candidate.distanceMetres,
            prevStop,
            prevIndex,
          };
          if (isBetterNode(node, best)) {
            best = node;
          }
        }
      }

      layers[stopIndex]!.push(best);
    }
  }

  let terminalStop = -1;
  let terminalIndex = -1;
  let terminal: SequenceNode | null = null;
  for (const [stopIndex, layer] of layers.entries()) {
    for (const [nodeIndex, node] of layer.entries()) {
      if (isBetterNode(node, terminal)) {
        terminal = node;
        terminalStop = stopIndex;
        terminalIndex = nodeIndex;
      }
    }
  }

  const chosen: Array<ChainCandidate | null> = stops.map(() => null);
  let stopIndex = terminalStop;
  let nodeIndex = terminalIndex;
  while (stopIndex >= 0 && nodeIndex >= 0) {
    const node = layers[stopIndex]?.[nodeIndex];
    if (!node) {
      break;
    }
    chosen[stopIndex] = node.candidate;
    stopIndex = node.prevStop;
    nodeIndex = node.prevIndex;
  }

  return chosen;
}

function associateStopsOnChain(
  stops: GeographicStop[],
  chain: PathChain,
): StopPathAssociation[] {
  const candidatesByStop = stops.map((stop, stopIndex) =>
    collectStopCandidates(stop, stopIndex, chain),
  );
  const sequenced = chooseSequence(stops, candidatesByStop);
  const associations: StopPathAssociation[] = sequenced.map((candidate, stopIndex) => {
    const closerAlternative = (candidatesByStop[stopIndex] ?? []).some(
      (alternative) =>
        candidate !== null &&
        alternative.distanceMetres + AMBIGUOUS_CLOSER_GAIN_METRES <
          candidate.distanceMetres,
    );
    const ambiguous =
      candidate !== null &&
      candidate.distanceMetres > AMBIGUOUS_ASSOCIATION_METRES &&
      closerAlternative;

    return {
      stopIndex,
      reliable: candidate !== null && !ambiguous,
      projection: ambiguous ? null : candidate,
    };
  });

  if (chain.closed && associations.length >= 2) {
    const first = associations[0];
    const last = associations[associations.length - 1];
    const firstCandidates = candidatesByStop[0] ?? [];
    const lastCandidates = candidatesByStop[associations.length - 1] ?? [];
    const startCandidate = firstCandidates[0];
    const endCandidate = lastCandidates[lastCandidates.length - 1];

    if (first?.reliable && startCandidate && first.projection) {
      const firstNearEnd =
        chain.totalMetres - first.projection.pathDistanceMetres <=
        CLOSED_PATH_ENDPOINT_METRES;
      const startNearBeginning =
        startCandidate.pathDistanceMetres <= CLOSED_PATH_ENDPOINT_METRES;
      if (
        firstNearEnd &&
        startNearBeginning &&
        startCandidate.distanceMetres <= MAX_STOP_PATH_PROJECTION_METRES
      ) {
        first.projection = startCandidate;
      }
    }

    if (last && endCandidate) {
      const previousReliableAssociation = [...associations]
        .slice(0, -1)
        .reverse()
        .find((association) => association.reliable);
      const previousReliable = previousReliableAssociation?.projection ?? null;
      const previousReliableStop =
        previousReliableAssociation === undefined
          ? null
          : (stops[previousReliableAssociation.stopIndex] ?? null);
      const lastStop = stops[stops.length - 1];
      const lastNearStart =
        Boolean(last.projection) &&
        (last.projection?.pathDistanceMetres ?? Number.POSITIVE_INFINITY) <=
          CLOSED_PATH_ENDPOINT_METRES;
      const shouldUsePathEnd =
        !last.reliable || lastNearStart || !last.projection;

      if (
        lastStop &&
        shouldUsePathEnd &&
        isSequenceConsistent(
          endCandidate,
          lastStop,
          previousReliableStop,
          previousReliable,
        ) &&
        chain.totalMetres - endCandidate.pathDistanceMetres <=
          CLOSED_PATH_ENDPOINT_METRES
      ) {
        last.reliable = true;
        last.projection = endCandidate;
      }
    }
  }

  return associations;
}

function pointAtPathDistance(chain: PathChain, distanceMetres: number): GeoPoint {
  const clamped = Math.max(0, Math.min(chain.totalMetres, distanceMetres));

  for (const [segmentIndex, segment] of chain.segments.entries()) {
    const offset = chain.segmentOffsets[segmentIndex] ?? 0;
    const segmentEnd = offset + segment.totalMetres;
    if (clamped > segmentEnd && segmentIndex < chain.segments.length - 1) {
      continue;
    }

    const localDistance = Math.max(0, clamped - offset);
    for (let vertexIndex = 0; vertexIndex < segment.points.length - 1; vertexIndex += 1) {
      const startDistance = segment.cumulativeMetres[vertexIndex] ?? 0;
      const endDistance = segment.cumulativeMetres[vertexIndex + 1] ?? startDistance;
      if (localDistance > endDistance && vertexIndex < segment.points.length - 2) {
        continue;
      }

      const span = endDistance - startDistance;
      const t = span <= 0 ? 0 : (localDistance - startDistance) / span;
      return interpolateLinear(
        segment.points[vertexIndex]!,
        segment.points[vertexIndex + 1]!,
        t,
      );
    }

    return segment.points[segment.points.length - 1]!;
  }

  const lastSegment = chain.segments[chain.segments.length - 1]!;
  return lastSegment.points[lastSegment.points.length - 1]!;
}

function collectChainVertices(chain: PathChain): Array<{
  point: GeoPoint;
  pathDistanceMetres: number;
}> {
  const vertices: Array<{ point: GeoPoint; pathDistanceMetres: number }> = [];

  for (const [segmentIndex, segment] of chain.segments.entries()) {
    const offset = chain.segmentOffsets[segmentIndex] ?? 0;
    for (const [vertexIndex, point] of segment.points.entries()) {
      vertices.push({
        point,
        pathDistanceMetres: offset + (segment.cumulativeMetres[vertexIndex] ?? 0),
      });
    }
  }

  return vertices;
}

function extractSection(
  chain: PathChain,
  start: PathProjection,
  end: PathProjection,
): StopPathSection | null {
  if (end.pathDistanceMetres + MAX_ASSOCIATION_BACKTRACK_METRES < start.pathDistanceMetres) {
    return null;
  }

  const startDistance = start.pathDistanceMetres;
  const endDistance = Math.max(startDistance, end.pathDistanceMetres);
  const points: GeoPoint[] = [pointAtPathDistance(chain, startDistance)];

  for (const vertex of collectChainVertices(chain)) {
    if (
      vertex.pathDistanceMetres > startDistance + 0.5 &&
      vertex.pathDistanceMetres < endDistance - 0.5
    ) {
      points.push(vertex.point);
    }
  }

  const endPoint = pointAtPathDistance(chain, endDistance);
  const lastPoint = points[points.length - 1]!;
  if (lastPoint.lat !== endPoint.lat || lastPoint.lon !== endPoint.lon) {
    points.push(endPoint);
  }

  if (points.length < 2) {
    return {
      points: [start.point, end.point],
      cumulativeMetres: [0, distanceMetresBetween(start.point, end.point)],
      totalMetres: distanceMetresBetween(start.point, end.point),
    };
  }

  const cumulativeMetres = [0];
  for (let index = 1; index < points.length; index += 1) {
    cumulativeMetres.push(
      cumulativeMetres[index - 1]! +
        distanceMetresBetween(points[index - 1]!, points[index]!),
    );
  }

  return {
    points,
    cumulativeMetres,
    totalMetres: cumulativeMetres[cumulativeMetres.length - 1] ?? 0,
  };
}

function scoreAssociations(associations: StopPathAssociation[]): {
  reliableCount: number;
  totalDistance: number;
} {
  return associations.reduce(
    (score, association) => {
      if (!association.reliable || !association.projection) {
        return score;
      }

      return {
        reliableCount: score.reliableCount + 1,
        totalDistance: score.totalDistance + association.projection.distanceMetres,
      };
    },
    { reliableCount: 0, totalDistance: 0 },
  );
}

export function buildDirectionPathIndex(
  stops: GeographicStop[],
  paths: GeoPoint[][] | undefined,
): DirectionPathIndex {
  const empty: DirectionPathIndex = {
    associations: stops.map((_, stopIndex) => ({
      stopIndex,
      reliable: false,
      projection: null,
    })),
    sections: Array.from({ length: Math.max(0, stops.length - 1) }, () => null),
  };

  if (stops.length < 2) {
    return empty;
  }

  const chains = buildPathChains(paths);
  if (chains.length === 0) {
    return empty;
  }

  const chainResults = chains.map((chain) => {
    const associations = associateStopsOnChain(stops, chain);
    return {
      chain,
      associations,
      score: scoreAssociations(associations),
    };
  });

  const rankedChains = [...chainResults].sort((left, right) => {
    if (right.score.reliableCount !== left.score.reliableCount) {
      return right.score.reliableCount - left.score.reliableCount;
    }
    return left.score.totalDistance - right.score.totalDistance;
  });

  const associations: StopPathAssociation[] = stops.map((_, stopIndex) => {
    for (const result of rankedChains) {
      const association = result.associations[stopIndex];
      if (association?.reliable && association.projection) {
        return association;
      }
    }

    return {
      stopIndex,
      reliable: false,
      projection: null,
    };
  });

  const sections: Array<StopPathSection | null> = [];
  for (let index = 0; index < associations.length - 1; index += 1) {
    const start = associations[index];
    const end = associations[index + 1];
    const startChain = chainResults.find(
      (result) => result.chain.chainIndex === start?.projection?.chainIndex,
    );
    if (
      !start?.reliable ||
      !end?.reliable ||
      !start.projection ||
      !end.projection ||
      !startChain ||
      start.projection.chainIndex !== end.projection.chainIndex
    ) {
      sections.push(null);
      continue;
    }

    const section = extractSection(
      startChain.chain,
      start.projection,
      end.projection,
    );
    const startStop = stops[index];
    const endStop = stops[index + 1];
    if (
      !section ||
      !startStop ||
      !endStop ||
      !isPlausiblePathJump(startStop, endStop, start.projection, end.projection)
    ) {
      sections.push(null);
      continue;
    }

    sections.push(section);
  }

  return {
    associations,
    sections,
  };
}

export function getDirectionPathIndex(
  route: NormalizedRoute,
  direction: RouteDirection,
  stops: GeographicStop[],
): DirectionPathIndex {
  const cachedForRoute = indexCache.get(route);
  const cached = cachedForRoute?.get(direction);
  if (cached) {
    return cached;
  }

  const index = buildDirectionPathIndex(stops, route.routePaths?.[direction]);
  const nextCache = cachedForRoute ?? new Map<RouteDirection, DirectionPathIndex>();
  nextCache.set(direction, index);
  indexCache.set(route, nextCache);
  return index;
}

export function interpolateAlongStopSection(
  section: StopPathSection | null | undefined,
  ratio: number,
): GeoPoint | null {
  if (!section || section.points.length === 0) {
    return null;
  }

  if (!Number.isFinite(ratio)) {
    return null;
  }

  const clamped = Math.max(0, Math.min(1, ratio));
  if (section.points.length === 1 || section.totalMetres <= 0) {
    return section.points[0] ?? null;
  }

  const target = clamped * section.totalMetres;
  for (let index = 0; index < section.points.length - 1; index += 1) {
    const startDistance = section.cumulativeMetres[index] ?? 0;
    const endDistance = section.cumulativeMetres[index + 1] ?? startDistance;
    if (target > endDistance && index < section.points.length - 2) {
      continue;
    }

    const span = endDistance - startDistance;
    const t = span <= 0 ? 0 : (target - startDistance) / span;
    return interpolateLinear(section.points[index]!, section.points[index + 1]!, t);
  }

  return section.points[section.points.length - 1] ?? null;
}

export function resolveRoadFollowingGeoPosition(
  route: NormalizedRoute,
  direction: RouteDirection,
  stops: GeographicStop[],
  startIndex: number,
  segmentRatio: number,
): GeoPoint | null {
  if (startIndex < 0 || startIndex >= stops.length - 1) {
    return null;
  }

  const index = getDirectionPathIndex(route, direction, stops);
  return interpolateAlongStopSection(index.sections[startIndex], segmentRatio);
}
