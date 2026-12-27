"use client";

import dynamic from "next/dynamic";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { BusDetailsModal } from "@/components/BusDetailsModal";
import { AfterMidnightReplayBanner } from "@/components/AfterMidnightReplayBanner";
import { DirectionSegmentedControl } from "@/components/DirectionSegmentedControl";
import { ErrorState } from "@/components/ErrorState";
import { RouteCardActionBar } from "@/components/RouteCardActionBar";
import { RouteCardMoreMenu } from "@/components/RouteCardMoreMenu";
import { RouteCardSkeleton } from "@/components/LoadingSkeleton";
import { MobileBottomSheet } from "@/components/MobileBottomSheet";
import { RouteAlertBadges } from "@/components/RouteAlertBadges";
import { RouteAlertSettings } from "@/components/RouteAlertSettings";
import { RouteDiagram } from "@/components/RouteDiagram";
import { RouteHistoryPanel } from "@/components/RouteHistoryPanel";
import { ServiceHealthCard } from "@/components/ServiceHealthCard";
import { StatusChipRow } from "@/components/StatusChipRow";
import { useRouteHistoryRecorder } from "@/hooks/useRouteHistoryRecorder";
import { useRouteIntelligence } from "@/hooks/useRouteIntelligence";
import { RouteVisualModeToggle } from "@/components/RouteVisualModeToggle";
import { LiveRefreshStatus } from "@/components/LiveRefreshStatus";
import { SchematicRouteLoop } from "@/components/SchematicRouteLoop";
import { StatusBanner } from "@/components/StatusBanner";
import { StopArrivalsModal } from "@/components/StopArrivalsModal";
import { useLineStatus } from "@/hooks/useLineStatus";
import { useStopDisruptions } from "@/hooks/useStopDisruptions";
import { indexStopDisruptions } from "@/lib/tfl/disruptions";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import { useRouteHistory } from "@/hooks/useRouteHistory";
import { useSmoothBusMarkers } from "@/hooks/useSmoothBusMarkers";
import {
  LoopHeaderDestination,
  routeBadgeHeightClass,
} from "@/components/LoopHeaderDestination";
import { getRouteCardHeaderLabel } from "@/lib/directionLabels";
import { formatFriendlyError } from "@/lib/errors";
import {
  createRouteAlertPreferences,
  type DisplaySettings,
} from "@/lib/displaySettings";
import {
  evaluateRouteAlerts,
  type RouteAlertPreferences,
} from "@/lib/routeAlerts";
import { buildServiceHealthSummary } from "@/lib/serviceHealthSummary";
import { getDirectionLabel } from "@/lib/routePositioning";
import { toStopDetailTarget } from "@/lib/stopDetail";
import { enrichRouteTimingMetadata } from "@/lib/stopTimingMetadata";
import { buildRoutesSearchUrl } from "@/lib/routeUrl";
import type {
  ActiveRoute,
  EstimatedVehiclePosition,
  NormalizedStop,
  RouteDirection,
  RouteVisualMode,
} from "@/lib/tfl/types";
import type { VehicleSearchFocus } from "@/lib/vehicleSearch";

const RouteMapPanel = dynamic(
  () => import("@/components/RouteMapPanel").then((mod) => mod.RouteMapPanel),
  {
    ssr: false,
    loading: () => (
      <div className="px-4 py-8 text-sm text-zinc-500 dark:text-zinc-400">
        Loading map…
      </div>
    ),
  },
);

interface RouteCardProps {
  activeRoute: ActiveRoute;
  allActiveRoutes: ActiveRoute[];
  displaySettings: DisplaySettings;
  initialVisualMode?: RouteVisualMode;
  onRemove: (routeId: string) => void;
  isFavourite: boolean;
  onToggleFavourite: (route: Pick<ActiveRoute, "routeId" | "routeName">) => void;
  alertPreferences?: RouteAlertPreferences;
  onAlertPreferencesChange: (preferences: RouteAlertPreferences) => void;
  isExpanded: boolean;
  onExpandedChange: (routeId: string, expanded: boolean) => void;
  pendingVehicleFocus?: VehicleSearchFocus | null;
  onPendingVehicleFocusHandled?: () => void;
}

type SheetType = "service" | "history" | "alerts" | "routeInfo" | null;

export const RouteCard = memo(function RouteCard({
  activeRoute,
  allActiveRoutes,
  displaySettings,
  initialVisualMode,
  onRemove,
  isFavourite,
  onToggleFavourite,
  alertPreferences,
  onAlertPreferencesChange,
  isExpanded,
  onExpandedChange,
  pendingVehicleFocus = null,
  onPendingVehicleFocusHandled,
}: RouteCardProps): React.ReactElement {
  const isMobile = useMediaQuery("(max-width: 639px)");
  const isOnline = useOnlineStatus();
  const [visualMode, setVisualMode] = useState<RouteVisualMode>(
    initialVisualMode ?? displaySettings.defaultVisualMode,
  );
  const [selectedDirection, setSelectedDirection] =
    useState<RouteDirection>("outbound");
  const [selectedStop, setSelectedStop] = useState<NormalizedStop | null>(null);
  const [selectedVehicle, setSelectedVehicle] =
    useState<EstimatedVehiclePosition | null>(null);
  const [matchedVehicleNote, setMatchedVehicleNote] = useState<string | null>(
    null,
  );
  const handledVehicleFocusRequestIdRef = useRef<string | null>(null);
  const initiatedVehicleFocusRequestIdRef = useRef<string | null>(null);
  const [openSheet, setOpenSheet] = useState<SheetType>(null);
  const {
    route,
    sequenceQuery,
    arrivalsQuery,
    intelligence,
    vehicles: intelligenceVehicles,
    loadingState,
    retryIntelligence,
  } = useRouteIntelligence(activeRoute.routeId, {
    includeScheduleMatching: isExpanded,
    fetchTimetable: false,
    showScheduleGhosts: displaySettings.showScheduleGhosts,
    includeLowConfidenceScheduleGhosts:
      displaySettings.showAdvancedDiagnostics,
    enrichLiveIbusDetails:
      isExpanded || displaySettings.showAdvancedDiagnostics,
    collectRegistrationDiagnostics: displaySettings.showAdvancedDiagnostics,
    showRegistrationEnabled: displaySettings.showBusRegistrationOnLoop,
  });
  const statusQuery = useLineStatus(activeRoute.routeId, isExpanded);
  const displayRoute = useMemo(
    () => (route ? enrichRouteTimingMetadata(route) : null),
    [route],
  );

  const routeStopIds = useMemo(() => {
    if (!displayRoute) {
      return [];
    }

    const seen = new Set<string>();
    const ids: string[] = [];

    for (const stop of [...displayRoute.inbound, ...displayRoute.outbound]) {
      if (seen.has(stop.naptanId)) {
        continue;
      }
      seen.add(stop.naptanId);
      ids.push(stop.naptanId);
    }

    return ids;
  }, [displayRoute]);
  const stopDisruptionsQuery = useStopDisruptions(
    isExpanded ? routeStopIds : [],
  );
  const stopDisruptionsByNaptanId = useMemo(
    () => indexStopDisruptions(stopDisruptionsQuery.data ?? []),
    [stopDisruptionsQuery.data],
  );
  const { dailyStats, hydrated: historyHydrated } = useRouteHistory(
    activeRoute.routeId,
    isExpanded,
  );

  const vehicles = intelligenceVehicles;
  const prefersReducedMotion = usePrefersReducedMotion();
  const { displayPositions, movementDecisions } = useSmoothBusMarkers(
    activeRoute.routeId,
    vehicles,
    {
      smoothBusMovementEnabled:
        isExpanded &&
        visualMode === "loop" &&
        displaySettings.smoothBusMovement,
      prefersReducedMotion,
    },
  );
  const serviceHealth = intelligence?.metrics;

  const preferences =
    alertPreferences ??
    createRouteAlertPreferences(
      activeRoute.routeId,
      displaySettings.globalAlertDefaults,
    );

  const isLoadingLiveData = loadingState.isInitialLiveLoading;
  const scheduleTimingPending = loadingState.scheduleTimingPending;
  const scheduleUnavailable = loadingState.scheduleUnavailable;

  const userAlerts = useMemo(() => {
    if (isLoadingLiveData || !serviceHealth) {
      return [];
    }
    return evaluateRouteAlerts(serviceHealth, preferences);
  }, [serviceHealth, preferences, isLoadingLiveData]);

  const statusChips = useMemo(() => {
    if (isLoadingLiveData) {
      return [
        {
          id: "loading",
          label: "Loading live buses…",
          variant: "info" as const,
        },
      ];
    }
    if (arrivalsQuery.isError && arrivalsQuery.data === undefined) {
      return [];
    }
    if (!serviceHealth) {
      const liveCount = vehicles.filter(
        (vehicle) => !vehicle.isScheduledGhostCandidate,
      ).length;
      return [
        {
          id: "live-count",
          label: liveCount === 1 ? "1 bus" : `${liveCount} buses`,
          variant: liveCount > 0 ? ("good" as const) : ("muted" as const),
        },
      ];
    }
    const summary = buildServiceHealthSummary(serviceHealth, {
      isFetching: arrivalsQuery.isFetching,
      isStale: serviceHealth.isDataStale,
      isInitialLoading: false,
    });
    return summary.chips.map((chip) => ({
      id: chip.id,
      label: chip.label,
      variant: chip.variant,
      showLiveDot: chip.id === "live",
    }));
  }, [
    serviceHealth,
    arrivalsQuery.isFetching,
    arrivalsQuery.isError,
    arrivalsQuery.data,
    isLoadingLiveData,
    vehicles,
  ]);

  useRouteHistoryRecorder(
    activeRoute.routeId,
    route?.routeName ?? activeRoute.routeName,
    intelligence,
    arrivalsQuery.dataUpdatedAt,
  );

  const selectedVehicleWithConfidence = useMemo(() => {
    if (!selectedVehicle) {
      return null;
    }
    return (
      vehicles.find(
        (vehicle) => vehicle.vehicleId === selectedVehicle.vehicleId,
      ) ?? selectedVehicle
    );
  }, [selectedVehicle, vehicles]);

  const selectedMovementDecision = selectedVehicleWithConfidence
    ? movementDecisions[selectedVehicleWithConfidence.vehicleId]
    : undefined;

  useEffect(() => {
    if (!pendingVehicleFocus) {
      return;
    }

    if (
      handledVehicleFocusRequestIdRef.current === pendingVehicleFocus.requestId
    ) {
      return;
    }

    if (
      initiatedVehicleFocusRequestIdRef.current !== pendingVehicleFocus.requestId
    ) {
      initiatedVehicleFocusRequestIdRef.current = pendingVehicleFocus.requestId;
      onExpandedChange(activeRoute.routeId, true);

      if (pendingVehicleFocus.direction) {
        setSelectedDirection(pendingVehicleFocus.direction);
      }

      document
        .getElementById(`route-card-${activeRoute.routeId}`)
        ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }

    if (!pendingVehicleFocus.vehicleId) {
      setMatchedVehicleNote(pendingVehicleFocus.note);
      handledVehicleFocusRequestIdRef.current = pendingVehicleFocus.requestId;
      onPendingVehicleFocusHandled?.();
      return;
    }

    const matchedVehicle = vehicles.find(
      (vehicle) => vehicle.vehicleId === pendingVehicleFocus.vehicleId,
    );

    if (matchedVehicle) {
      setSelectedVehicle(matchedVehicle);
      setMatchedVehicleNote(null);
      handledVehicleFocusRequestIdRef.current = pendingVehicleFocus.requestId;
      onPendingVehicleFocusHandled?.();
      return;
    }

    setMatchedVehicleNote(pendingVehicleFocus.note);

    const timeoutId = window.setTimeout(() => {
      setMatchedVehicleNote(
        `${pendingVehicleFocus.note} — bus may have moved off feed.`,
      );
      handledVehicleFocusRequestIdRef.current = pendingVehicleFocus.requestId;
      onPendingVehicleFocusHandled?.();
    }, 15_000);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [
    activeRoute.routeId,
    onExpandedChange,
    onPendingVehicleFocusHandled,
    pendingVehicleFocus,
    vehicles,
  ]);

  const historySummary =
    historyHydrated && dailyStats.snapshotCount > 0
      ? `${dailyStats.snapshotCount} today`
      : undefined;

  const activeRouteIds = useMemo(
    () => allActiveRoutes.map((item) => item.routeId),
    [allActiveRoutes],
  );
  const shareUrl =
    typeof window !== "undefined"
      ? new URL(
          buildRoutesSearchUrl(
            activeRouteIds,
            visualMode,
          ),
          window.location.origin,
        ).toString()
      : buildRoutesSearchUrl(
          activeRouteIds,
          visualMode,
        );

  const loopLabelSettings = useMemo(
    () => ({
      showRegistration: displaySettings.showBusRegistrationOnLoop,
      showFleetNumber: displaySettings.showBusFleetNumberOnLoop,
      showRunningNumber: displaySettings.showBusRunningNumberOnLoop,
    }),
    [
      displaySettings.showBusFleetNumberOnLoop,
      displaySettings.showBusRegistrationOnLoop,
      displaySettings.showBusRunningNumberOnLoop,
    ],
  );

  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      window.prompt("Copy this link:", shareUrl);
    }
  };

  const handleHeaderActivate = useCallback(() => {
    onExpandedChange(activeRoute.routeId, !isExpanded);
  }, [activeRoute.routeId, isExpanded, onExpandedChange]);

  const handleHeaderKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onExpandedChange(activeRoute.routeId, !isExpanded);
    }
  }, [activeRoute.routeId, isExpanded, onExpandedChange]);

  const handleLiveRefresh = useCallback(() => {
    void arrivalsQuery.refetch();
  }, [arrivalsQuery]);

  if (sequenceQuery.isLoading) {
    return <RouteCardSkeleton />;
  }

  if (sequenceQuery.isError || !route) {
    const friendly = formatFriendlyError(sequenceQuery.error, {
      isOffline: !isOnline,
    });
    return (
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
        <ErrorState
          title={friendly.title}
          message={friendly.message}
          action={friendly.action}
          onRetry={() => {
            void sequenceQuery.refetch();
          }}
        />
        <button
          type="button"
          onClick={() => onRemove(activeRoute.routeId)}
          className="mt-3 min-h-11 text-sm text-zinc-500 underline"
        >
          Remove route
        </button>
      </div>
    );
  }

  const listHeaderDestination = getRouteCardHeaderLabel(displayRoute ?? route, {
    visualMode: "list",
    selectedDirection,
    variant: isMobile ? "mobile" : "desktop",
  });

  const showHistoryInline = displaySettings.showHistoryInline;
  const showServiceInline = displaySettings.showServiceDetailsInline;

  return (
    <>
      <article
        id={`route-card-${activeRoute.routeId}`}
        className="min-h-[220px] min-w-0 overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
      >
        <header
          className="sticky top-0 z-20 cursor-pointer border-b border-zinc-200 bg-white/95 px-4 py-4 backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/95"
          onClick={handleHeaderActivate}
          onKeyDown={handleHeaderKeyDown}
          role="button"
          tabIndex={0}
          aria-expanded={isExpanded}
        >
          <div
            className={`flex gap-2 ${
              visualMode === "loop" ? "items-center" : "items-start"
            }`}
          >
            <span
              className={`flex ${routeBadgeHeightClass} shrink-0 items-center rounded-xl bg-red-600 px-3 text-lg font-bold text-white shadow-sm sm:px-4 sm:text-xl`}
            >
              {activeRoute.routeId}
            </span>
            <div className="min-w-0 flex-1">
              {visualMode === "loop" ? (
                <LoopHeaderDestination route={displayRoute ?? route} />
              ) : (
                <p className="truncate text-sm font-semibold text-zinc-900 sm:text-base dark:text-zinc-100">
                  {listHeaderDestination}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onToggleFavourite({
                  routeId: activeRoute.routeId,
                  routeName: route.routeName,
                });
              }}
              aria-label={
                isFavourite ? "Remove from favourites" : "Add to favourites"
              }
              className={`flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-lg ${
                isFavourite
                  ? "text-amber-500"
                  : "text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              }`}
            >
              {isFavourite ? "★" : "☆"}
            </button>
            <div onClick={(event) => event.stopPropagation()}>
              <RouteCardMoreMenu
                isExpanded={isExpanded}
                onToggleExpanded={() =>
                  onExpandedChange(activeRoute.routeId, !isExpanded)
                }
              isFavourite={isFavourite}
              onToggleFavourite={() =>
                onToggleFavourite({
                  routeId: activeRoute.routeId,
                  routeName: route.routeName,
                })
              }
              onRemove={() => onRemove(activeRoute.routeId)}
              onShare={() => {
                void handleShare();
              }}
              onOpenAlerts={() => setOpenSheet("alerts")}
              onOpenRouteInfo={() => setOpenSheet("routeInfo")}
              />
            </div>
          </div>

          <div className="mt-2">
            <StatusChipRow chips={statusChips} />
          </div>

          {userAlerts.length > 0 ? (
            <div className="mt-2">
              <RouteAlertBadges alerts={userAlerts} compact />
            </div>
          ) : null}

          {matchedVehicleNote ? (
            <p className="mt-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100">
              {matchedVehicleNote}
            </p>
          ) : null}

          <div className="mt-2 pt-0.5">
            <LiveRefreshStatus
              routeId={activeRoute.routeId}
              dataUpdatedAt={arrivalsQuery.dataUpdatedAt}
              isFetching={arrivalsQuery.isFetching}
              isRefetching={arrivalsQuery.isRefetching}
              isError={arrivalsQuery.isError}
              compact={isMobile}
              isInitialLoading={loadingState.isInitialLiveLoading}
              initialLoadingMessage={loadingState.statusMessage}
              supplementalStatusMessage={
                !loadingState.isInitialLiveLoading &&
                !loadingState.isBackgroundRefresh
                  ? loadingState.statusMessage
                  : null
              }
              onRefresh={handleLiveRefresh}
            />
          </div>
        </header>

        {arrivalsQuery.data?.replay ? (
          <AfterMidnightReplayBanner {...arrivalsQuery.data.replay} />
        ) : null}

        {isExpanded ? (
          <div
            className={
              visualMode === "loop"
                ? "space-y-3 sm:space-y-4"
                : visualMode === "map"
                  ? "space-y-4"
                  : "space-y-4 p-4"
            }
          >
            <div
              className={
                visualMode === "loop" ? "space-y-3 px-3 pt-3 sm:px-4 sm:pt-4" : ""
              }
            >
              <StatusBanner status={statusQuery.data} />

              {arrivalsQuery.isError ? (
                <ErrorState
                  title={
                    formatFriendlyError(arrivalsQuery.error, {
                      isOffline: !isOnline,
                    }).title
                  }
                  message={
                    formatFriendlyError(arrivalsQuery.error, {
                      isOffline: !isOnline,
                    }).message
                  }
                  action={
                    formatFriendlyError(arrivalsQuery.error, {
                      isOffline: !isOnline,
                    }).action
                  }
                  onRetry={() => {
                    void arrivalsQuery.refetch();
                  }}
                />
              ) : null}
              {loadingState.phase === "partial-unavailable" ? (
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Live buses are shown, but some vehicle or schedule details
                  could not be loaded.
                </p>
              ) : null}
            </div>

            {visualMode === "loop" ? (
              <div className="loop-diagram-surface">
                <SchematicRouteLoop
                  route={displayRoute ?? route}
                  vehicles={vehicles}
                  displayPositions={displayPositions}
                  movementDecisions={movementDecisions}
                  showAdvancedDiagnostics={displaySettings.showAdvancedDiagnostics}
                  showTimingPoints={displaySettings.showTimingPoints}
                  scheduleGhostDiagnostics={intelligence?.scheduleGhostDiagnostics}
                  ghostComparisonSummary={intelligence?.ghostComparisonSummary}
                  ghostRunDiagnostics={intelligence?.ghostRunDiagnostics}
                  scheduleTimingDiagnostics={
                    intelligence?.scheduleTimingDiagnostics
                  }
                  liveBusScheduleDiagnostics={
                    intelligence?.liveBusScheduleDiagnostics
                  }
                  registrationDiagnostics={intelligence?.registrationDiagnostics}
                  loopLabelSettings={loopLabelSettings}
                  stopDisruptionsByNaptanId={stopDisruptionsByNaptanId}
                  onStopSelect={setSelectedStop}
                  onBusSelect={setSelectedVehicle}
                  selectedStopId={selectedStop?.naptanId ?? null}
                  selectedVehicleId={selectedVehicle?.vehicleId ?? null}
                  isLoadingLiveData={isLoadingLiveData}
                  scheduleTimingPending={scheduleTimingPending}
                />
              </div>
            ) : visualMode === "map" && route ? (
              <RouteMapPanel
                route={displayRoute ?? route}
                direction={selectedDirection}
                onDirectionChange={setSelectedDirection}
                vehicles={vehicles}
                selectedVehicleId={selectedVehicle?.vehicleId ?? null}
                loopLabelSettings={loopLabelSettings}
                onVehicleSelect={setSelectedVehicle}
                onStopSelect={setSelectedStop}
                isMobile={isMobile}
                isLoadingLiveData={isLoadingLiveData}
                scheduleTimingPending={scheduleTimingPending}
                scheduleUnavailable={scheduleUnavailable}
                liveDataError={arrivalsQuery.isError}
                onRetryLiveData={() => {
                  void arrivalsQuery.refetch();
                  retryIntelligence();
                }}
              />
            ) : (
              <div className="px-4">
                <DirectionSegmentedControl
                  route={displayRoute ?? route}
                  selectedDirection={selectedDirection}
                  onChange={setSelectedDirection}
                  variant={isMobile ? "mobile" : "desktop"}
                />
                <div className="mt-4">
                  <h3 className="mb-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {getDirectionLabel(displayRoute ?? route, selectedDirection)}
                  </h3>
                  <RouteDiagram
                    key={`${activeRoute.routeId}-${selectedDirection}`}
                    route={displayRoute ?? route}
                    direction={selectedDirection}
                    predictions={arrivalsQuery.data?.predictions ?? []}
                    vehicles={vehicles}
                    stopDisruptionsByNaptanId={stopDisruptionsByNaptanId}
                    showTimingPoints={displaySettings.showTimingPoints}
                    isLoadingLiveData={isLoadingLiveData}
                    scheduleTimingPending={scheduleTimingPending}
                    onStopSelect={setSelectedStop}
                  />
                </div>
              </div>
            )}

            <div
              className={`space-y-3 ${
                visualMode === "loop" ? "px-3 sm:px-4" : visualMode === "map" ? "px-4" : ""
              }`}
            >
              <RouteVisualModeToggle mode={visualMode} onChange={setVisualMode} />

              <RouteCardActionBar
                onServiceDetails={() => setOpenSheet("service")}
                onHistory={() => setOpenSheet("history")}
                onAlerts={() => setOpenSheet("alerts")}
                historySummary={historySummary}
              />

              {showServiceInline && serviceHealth ? (
                <ServiceHealthCard
                  route={route}
                  metrics={serviceHealth}
                  compact={visualMode === "loop"}
                  variant="full"
                />
              ) : null}

              {showHistoryInline ? (
                <RouteHistoryPanel routeId={activeRoute.routeId} />
              ) : null}
            </div>

            <p
              className={`text-xs text-zinc-500 sm:text-sm dark:text-zinc-400 ${
                visualMode === "loop" ? "px-3 pb-3 sm:px-4 sm:pb-4" : "px-4 pb-4"
              }`}
            >
              Positions and schedule status are estimated.
            </p>
          </div>
        ) : (
          <div className="border-t border-zinc-200 px-4 py-3 text-sm text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
            Tap this route header to expand or collapse the live loop, stop
            list, and service details. You can also use the ⋯ menu.
          </div>
        )}
      </article>

      {openSheet === "service" && serviceHealth ? (
        <MobileBottomSheet
          title="Service details"
          titleId="service-details-title"
          onClose={() => setOpenSheet(null)}
        >
          <ServiceHealthCard
            route={route}
            metrics={serviceHealth}
            variant="full"
          />
        </MobileBottomSheet>
      ) : null}

      {openSheet === "history" ? (
        <MobileBottomSheet
          title="Local history"
          titleId="route-history-title"
          onClose={() => setOpenSheet(null)}
        >
          <RouteHistoryPanel
            routeId={activeRoute.routeId}
            defaultExpanded
            showHeader={false}
          />
        </MobileBottomSheet>
      ) : null}

      {openSheet === "alerts" ? (
        <MobileBottomSheet
          title="Alert settings"
          titleId="route-alerts-title"
          onClose={() => setOpenSheet(null)}
        >
          <RouteAlertSettings
            preferences={preferences}
            onChange={(next) => onAlertPreferencesChange(next)}
          />
        </MobileBottomSheet>
      ) : null}

      {openSheet === "routeInfo" ? (
        <MobileBottomSheet
          title="Route info"
          titleId="route-info-title"
          onClose={() => setOpenSheet(null)}
        >
          <div className="space-y-3 text-sm text-zinc-600 dark:text-zinc-300">
            <p>
              <strong className="text-zinc-900 dark:text-zinc-100">
                Route {activeRoute.routeId}
              </strong>{" "}
              — {route.routeName}
            </p>
            <div>
              <p className="font-medium text-zinc-900 dark:text-zinc-100">
                Outbound
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {getDirectionLabel(displayRoute ?? route, "outbound")}
              </p>
            </div>
            <div>
              <p className="font-medium text-zinc-900 dark:text-zinc-100">
                Inbound
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {getDirectionLabel(displayRoute ?? route, "inbound")}
              </p>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Predictions refresh roughly every 30 seconds while the app is
              open.
            </p>
          </div>
        </MobileBottomSheet>
      ) : null}

      <StopArrivalsModal
        stop={selectedStop ? toStopDetailTarget(selectedStop) : null}
        stopDisruption={
          selectedStop
            ? stopDisruptionsByNaptanId.get(selectedStop.naptanId)
            : undefined
        }
        activeRouteIds={activeRouteIds}
        highlightRouteId={activeRoute.routeId}
        vehicles={vehicles}
        onClose={() => setSelectedStop(null)}
      />

      <BusDetailsModal
        vehicle={selectedVehicleWithConfidence}
        movementDecision={
          displaySettings.showAdvancedDiagnostics
            ? selectedMovementDecision
            : undefined
        }
        showAdvancedDiagnostics={displaySettings.showAdvancedDiagnostics}
        scheduleTimingPending={scheduleTimingPending}
        scheduleUnavailable={scheduleUnavailable}
        onClose={() => setSelectedVehicle(null)}
      />
    </>
  );
});
