"use client";

import dynamic from "next/dynamic";
import { memo, useMemo, useState } from "react";
import { DirectionSegmentedControl } from "@/components/DirectionSegmentedControl";
import type { LoopMarkerLabelSettings } from "@/components/LoopMarkerInfoBadges";
import { BusListSkeleton } from "@/components/LoadingSkeleton";
import { MapLocationControls } from "@/components/MapLocationControls";
import { MapVehicleListItem } from "@/components/MapVehicleListItem";
import { useMapUserLocation } from "@/hooks/useMapUserLocation";
import {
  buildRouteMapVehicleMarkers,
  getGeographicStops,
  hasRouteMapGeometry,
  ROUTE_MAP_UNAVAILABLE_MESSAGE,
} from "@/lib/routeMapGeometry";
import type {
  EstimatedVehiclePosition,
  NormalizedRoute,
  NormalizedStop,
  RouteDirection,
} from "@/lib/tfl/types";

const RouteMapModal = dynamic(
  () => import("@/components/RouteMapModal").then((mod) => mod.RouteMapModal),
  { ssr: false },
);

const RouteLeafletMap = dynamic(
  () => import("@/components/RouteLeafletMap").then((mod) => mod.RouteLeafletMap),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-48 min-h-[180px] items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-sm text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
        Loading map preview…
      </div>
    ),
  },
);

interface RouteMapPanelProps {
  route: NormalizedRoute;
  direction: RouteDirection;
  onDirectionChange: (direction: RouteDirection) => void;
  vehicles: EstimatedVehiclePosition[];
  selectedVehicleId: string | null;
  loopLabelSettings: LoopMarkerLabelSettings;
  onVehicleSelect: (vehicle: EstimatedVehiclePosition) => void;
  onStopSelect?: (stop: NormalizedStop) => void;
  isMobile: boolean;
  isLoadingLiveData?: boolean;
  scheduleTimingPending?: boolean;
  scheduleUnavailable?: boolean;
  liveDataError?: boolean;
  onRetryLiveData?: () => void;
}

export const RouteMapPanel = memo(function RouteMapPanel({
  route,
  direction,
  onDirectionChange,
  vehicles,
  selectedVehicleId,
  loopLabelSettings,
  onVehicleSelect,
  onStopSelect,
  isMobile,
  isLoadingLiveData = false,
  scheduleTimingPending = false,
  scheduleUnavailable = false,
  liveDataError = false,
  onRetryLiveData,
}: RouteMapPanelProps): React.ReactElement {
  const [mapExpanded, setMapExpanded] = useState(false);
  const mapAvailable = hasRouteMapGeometry(route, direction);
  const geographicStops = useMemo(
    () => getGeographicStops(route, direction),
    [direction, route],
  );
  const location = useMapUserLocation(geographicStops, {
    enabled: mapAvailable,
  });
  const vehicleMarkers = useMemo(
    () => buildRouteMapVehicleMarkers(vehicles, route, direction),
    [vehicles, route, direction],
  );
  const directionVehicleCount = useMemo(
    () => vehicles.filter((vehicle) => vehicle.direction === direction).length,
    [vehicles, direction],
  );
  const highlightedStopId = location.nearestStop?.stop.naptanId ?? null;
  const timingContext = {
    scheduleTimingPending,
    scheduleUnavailable,
  };
  const busListSummary = isLoadingLiveData
    ? "Bus list"
    : `Bus list (${vehicleMarkers.length})`;

  const handleStopSelect = (stop: NormalizedStop): void => {
    onStopSelect?.(stop);
  };

  const handleBusListSelect = (vehicle: EstimatedVehiclePosition): void => {
    onVehicleSelect(vehicle);
    setMapExpanded(true);
  };

  return (
    <div className="space-y-4 px-4">
      <DirectionSegmentedControl
        route={route}
        selectedDirection={direction}
        onChange={onDirectionChange}
        variant={isMobile ? "mobile" : "desktop"}
      />

      {mapAvailable ? (
        <div className="space-y-3">
          <div className="relative">
            <RouteLeafletMap
              route={route}
              direction={direction}
              vehicles={vehicles}
              selectedVehicleId={selectedVehicleId}
              loopLabelSettings={loopLabelSettings}
              scheduleTimingPending={scheduleTimingPending}
              scheduleUnavailable={scheduleUnavailable}
              onVehicleSelect={onVehicleSelect}
              userLocation={location.position}
              highlightedStopId={highlightedStopId}
              fitUserAndRouteSignal={location.fitUserAndRouteSignal}
              centerOnUserSignal={location.centerOnUserSignal}
              variant="preview"
              ariaLabel={`Map preview for route ${route.routeId}, ${direction} direction`}
              className="h-48 border border-zinc-200 dark:border-zinc-800"
            />
            {!mapExpanded ? (
              <button
                type="button"
                onClick={() => setMapExpanded(true)}
                aria-label={`Open larger map for route ${route.routeId}`}
                className="absolute inset-x-0 top-0 bottom-6 z-[500] cursor-zoom-in rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"
              />
            ) : null}
          </div>

          <MapLocationControls location={location} showFindMe={false} />

          <details className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-950">
            <summary className="cursor-pointer text-sm font-medium text-zinc-700 dark:text-zinc-200">
              {busListSummary}
            </summary>
            {isLoadingLiveData ? (
              <>
                <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">
                  Loading live buses…
                </p>
                <BusListSkeleton />
              </>
            ) : vehicleMarkers.length > 0 ? (
              <ul className="mt-2 space-y-1.5">
                {vehicleMarkers.map(({ vehicle }) => (
                  <MapVehicleListItem
                    key={vehicle.vehicleId}
                    vehicle={vehicle}
                    selected={selectedVehicleId === vehicle.vehicleId}
                    timingContext={timingContext}
                    onSelect={handleBusListSelect}
                  />
                ))}
              </ul>
            ) : liveDataError ? (
              <div className="mt-2 space-y-2">
                <p className="text-sm text-zinc-600 dark:text-zinc-300">
                  Could not load live buses.
                </p>
                {onRetryLiveData ? (
                  <button
                    type="button"
                    onClick={onRetryLiveData}
                    className="min-h-11 rounded-lg border border-zinc-300 px-3 text-sm font-medium text-zinc-700 dark:border-zinc-600 dark:text-zinc-200"
                  >
                    Retry
                  </button>
                ) : null}
              </div>
            ) : (
              <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">
                {directionVehicleCount > 0
                  ? "Live buses are available for this direction, but map positions aren't ready yet."
                  : "No live buses to show for this direction right now."}
              </p>
            )}
          </details>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50 px-4 py-8 text-center text-sm text-zinc-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300">
          {ROUTE_MAP_UNAVAILABLE_MESSAGE}
        </div>
      )}

      {mapExpanded && mapAvailable ? (
        <RouteMapModal
          route={route}
          direction={direction}
          vehicles={vehicles}
          selectedVehicleId={selectedVehicleId}
          loopLabelSettings={loopLabelSettings}
          onVehicleSelect={onVehicleSelect}
          onDirectionChange={onDirectionChange}
          onStopSelect={onStopSelect ? handleStopSelect : undefined}
          onClose={() => setMapExpanded(false)}
          isMobile={isMobile}
          location={location}
          highlightedStopId={highlightedStopId}
          scheduleTimingPending={scheduleTimingPending}
          scheduleUnavailable={scheduleUnavailable}
        />
      ) : null}

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        Geographic map view places estimated buses along available route
        geometry. Positions are estimated from TfL arrival predictions, not live
        GPS. Tap a stop to see live arrivals.
      </p>
    </div>
  );
});
