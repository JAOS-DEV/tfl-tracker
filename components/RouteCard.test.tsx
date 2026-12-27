import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RouteCard } from "@/components/RouteCard";
import { DEFAULT_DISPLAY_SETTINGS } from "@/lib/displaySettings";
import type { NormalizedRoute } from "@/lib/tfl/types";

const route: NormalizedRoute = vi.hoisted(() => ({
  routeId: "337",
  routeName: "337",
  outbound: [
    {
      id: "1",
      name: "Stop A",
      naptanId: "490000001A",
      isTimingPoint: false,
    },
    {
      id: "2",
      name: "Richmond Bus Station",
      naptanId: "490000002B",
      isTimingPoint: false,
    },
  ],
  inbound: [
    {
      id: "2",
      name: "Richmond Bus Station",
      naptanId: "490000002B",
      isTimingPoint: false,
    },
    {
      id: "1",
      name: "Stop A",
      naptanId: "490000001A",
      isTimingPoint: false,
    },
  ],
}));

vi.mock("@/hooks/useRouteIntelligence", () => ({
  useRouteIntelligence: () => ({
    route,
    sequenceQuery: {
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    },
    arrivalsQuery: {
      data: { predictions: [] },
      isError: false,
      isFetching: false,
      isRefetching: false,
      dataUpdatedAt: Date.now(),
      error: null,
      refetch: vi.fn(),
    },
    intelligence: null,
    vehicles: [],
    loadingState: {
      phase: "ready",
      isInitialLiveLoading: false,
      isBackgroundRefresh: false,
      scheduleTimingPending: false,
      scheduleUnavailable: false,
      statusMessage: null,
    },
    retryIntelligence: vi.fn(),
  }),
}));

vi.mock("@/hooks/useLineStatus", () => ({
  useLineStatus: () => ({ data: undefined }),
}));

vi.mock("@/hooks/useStopDisruptions", () => ({
  useStopDisruptions: () => ({ data: [] }),
}));

vi.mock("@/hooks/useRouteHistory", () => ({
  useRouteHistory: () => ({
    dailyStats: { snapshotCount: 0 },
    hydrated: true,
  }),
}));

vi.mock("@/hooks/useSmoothBusMarkers", () => ({
  useSmoothBusMarkers: () => ({
    displayPositions: {},
    movementDecisions: {},
  }),
}));

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => false,
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => true,
}));

vi.mock("@/hooks/usePrefersReducedMotion", () => ({
  usePrefersReducedMotion: () => false,
}));

vi.mock("@/hooks/useRouteHistoryRecorder", () => ({
  useRouteHistoryRecorder: () => undefined,
}));

vi.mock("@/components/RouteMapPanel", () => ({
  RouteMapPanel: () => <div>Map panel</div>,
}));

vi.mock("@/components/SchematicRouteLoop", () => ({
  SchematicRouteLoop: () => <div>Loop panel</div>,
}));

function renderWithQueryClient(ui: React.ReactElement): void {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function renderRouteCard(routeId: string): void {
  renderWithQueryClient(
    <RouteCard
      activeRoute={{ routeId, routeName: routeId, addedAt: 1 }}
      allActiveRoutes={[{ routeId, routeName: routeId, addedAt: 1 }]}
      displaySettings={DEFAULT_DISPLAY_SETTINGS}
      onRemove={vi.fn()}
      isFavourite={false}
      onToggleFavourite={vi.fn()}
      onAlertPreferencesChange={vi.fn()}
      isExpanded
      onExpandedChange={vi.fn()}
    />,
  );
}

describe("RouteCard visual mode", () => {
  afterEach(() => {
    cleanup();
  });

  it("defaults to Map and can switch that card to Loop", async () => {
    renderRouteCard("337");

    expect(await screen.findByText("Map panel")).toBeInTheDocument();
    expect(screen.queryByText("Loop panel")).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Map" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    fireEvent.click(screen.getByRole("tab", { name: "Loop" }));

    expect(await screen.findByText("Loop panel")).toBeInTheDocument();
    expect(screen.queryByText("Map panel")).not.toBeInTheDocument();
  });

  it("lets a second card keep a different in-session view", async () => {
    renderWithQueryClient(
      <>
        <RouteCard
          activeRoute={{ routeId: "337", routeName: "337", addedAt: 1 }}
          allActiveRoutes={[
            { routeId: "337", routeName: "337", addedAt: 1 },
            { routeId: "14", routeName: "14", addedAt: 2 },
          ]}
          displaySettings={DEFAULT_DISPLAY_SETTINGS}
          onRemove={vi.fn()}
          isFavourite={false}
          onToggleFavourite={vi.fn()}
          onAlertPreferencesChange={vi.fn()}
          isExpanded
          onExpandedChange={vi.fn()}
        />
        <RouteCard
          activeRoute={{ routeId: "14", routeName: "14", addedAt: 2 }}
          allActiveRoutes={[
            { routeId: "337", routeName: "337", addedAt: 1 },
            { routeId: "14", routeName: "14", addedAt: 2 },
          ]}
          displaySettings={DEFAULT_DISPLAY_SETTINGS}
          onRemove={vi.fn()}
          isFavourite={false}
          onToggleFavourite={vi.fn()}
          onAlertPreferencesChange={vi.fn()}
          isExpanded
          onExpandedChange={vi.fn()}
        />
      </>,
    );

    const cards = await screen.findAllByRole("article");
    expect(cards).toHaveLength(2);

    const firstCardTabs = cards[0]!.querySelectorAll('[role="tab"]');
    fireEvent.click(firstCardTabs[1]!);

    expect(screen.getAllByText("Loop panel")).toHaveLength(1);
    expect(screen.getAllByText("Map panel")).toHaveLength(1);
  });
});
