import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRouteIntelligence } from "@/hooks/useRouteIntelligence";
import { resetRouteTrackingStore } from "@/hooks/usePredictionTracking";
import type {
  NormalizedRoute,
  NormalizedVehiclePrediction,
} from "@/lib/tfl/types";

const route: NormalizedRoute = {
  routeId: "337",
  routeName: "337",
  outbound: [
    { id: "1", name: "Stop A", naptanId: "490000001A", isTimingPoint: false },
    { id: "2", name: "Stop B", naptanId: "490000002B", isTimingPoint: false },
  ],
  inbound: [
    { id: "3", name: "Stop C", naptanId: "490000003C", isTimingPoint: false },
  ],
};

function prediction(
  overrides: Partial<NormalizedVehiclePrediction> = {},
): NormalizedVehiclePrediction {
  return {
    id: "pred-1",
    routeId: "337",
    routeNumber: "337",
    naptanId: "490000001A",
    stopName: "Stop A",
    destinationName: "Richmond",
    direction: "outbound",
    timeToStation: 180,
    expectedArrival: "2026-06-11T12:00:00Z",
    vehicleId: "BUS1",
    vehicleRegistration: "LV24EUH",
    tripId: "trip-1",
    baseVersion: "20260101",
    ...overrides,
  };
}

const harness = vi.hoisted(() => {
  return {
    arrivals: {
      data: undefined as
        | { routeId: string; predictions: NormalizedVehiclePrediction[]; fetchedAt: string }
        | undefined,
      dataUpdatedAt: 0,
      isError: false,
      isFetching: false,
      isLoading: true,
      isRefetching: false,
      refetch: vi.fn(),
    },
    sequence: {
      data: undefined as NormalizedRoute | undefined,
      isLoading: true,
      isError: false,
      error: null,
      refetch: vi.fn(),
    },
    schedule: {
      data: {
        schedule: null,
        selection: { selectedBaseVersion: null },
      },
      isError: false,
      isPending: false,
      isFetching: false,
      status: "success",
      dataUpdatedAt: 1,
      refetch: vi.fn(),
    },
    runningDetails: new Map(),
    holdIntelligence: null as Promise<void> | null,
    releaseIntelligence: null as (() => void) | null,
    failIntelligence: false,
  };
});

vi.mock("@/hooks/useRouteSequence", () => ({
  useRouteSequence: () => harness.sequence,
}));

vi.mock("@/hooks/useLineArrivals", () => ({
  useLineArrivals: () => harness.arrivals,
}));

vi.mock("@/hooks/useRouteSchedule", () => ({
  useRouteSchedule: () => harness.schedule,
  getRouteScheduleFromQuery: () => undefined,
  getRouteScheduleSelectionFromQuery: () => harness.schedule.data.selection,
}));

vi.mock("@/hooks/useRouteTimetable", () => ({
  useRouteTimetable: () => ({
    timetables: {},
    isLoading: false,
  }),
}));

vi.mock("@/lib/ibusRouteSchedules", () => ({
  loadIbusManifestClient: async () => {
    if (harness.holdIntelligence) {
      await harness.holdIntelligence;
    }
    if (harness.failIntelligence) {
      throw new Error("intelligence failed");
    }
    return { baseVersion: "20260101", activeBaseVersionFromXml: "20260101" };
  },
}));

vi.mock("@/lib/ibusLookup", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ibusLookup")>(
    "@/lib/ibusLookup",
  );
  return {
    ...actual,
    resolveLiveRunningDetailsForPredictions: async () => {
      if (harness.holdIntelligence) {
        await harness.holdIntelligence;
      }
      if (harness.failIntelligence) {
        throw new Error("intelligence failed");
      }
      return harness.runningDetails;
    },
  };
});

function holdIntelligence(): void {
  harness.holdIntelligence = new Promise((resolve) => {
    harness.releaseIntelligence = resolve;
  });
}

function releaseIntelligence(): void {
  harness.releaseIntelligence?.();
  harness.holdIntelligence = null;
  harness.releaseIntelligence = null;
}

function createWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  };
}

describe("useRouteIntelligence placeholder reconciliation", () => {
  beforeEach(() => {
    resetRouteTrackingStore("337");
    harness.failIntelligence = false;
    harness.runningDetails = new Map([
      [
        "BUS1",
        {
          runningNo: "204",
          blockNo: "12",
          fleetNo: "LTZ1077",
        },
      ],
    ]);
    harness.sequence = {
      data: route,
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    };
    harness.arrivals = {
      data: {
        routeId: "337",
        predictions: [prediction()],
        fetchedAt: "2026-06-11T12:00:00Z",
      },
      dataUpdatedAt: 1_000,
      isError: false,
      isFetching: false,
      isLoading: false,
      isRefetching: false,
      refetch: vi.fn(),
    };
    holdIntelligence();
  });

  afterEach(() => {
    releaseIntelligence();
  });

  it("shows provisional buses before the first intelligence result", async () => {
    const view = renderHook(() => useRouteIntelligence("337"), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(view.result.current.vehicles.map((vehicle) => vehicle.vehicleId)).toEqual(
        ["BUS1"],
      );
    });
    expect(view.result.current.loadingState.scheduleTimingPending).toBe(true);
    expect(view.result.current.vehicles[0]?.ibusRunningNo).toBeUndefined();
  });

  it("keeps latest live vehicles during placeholder refresh and then applies authoritative intelligence", async () => {
    const view = renderHook(() => useRouteIntelligence("337"), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(view.result.current.vehicles).toHaveLength(1);
    });

    releaseIntelligence();
    await waitFor(() => {
      expect(view.result.current.vehicles[0]?.ibusRunningNo).toBe("204");
    });
    expect(view.result.current.loadingState.scheduleTimingPending).toBe(false);

    holdIntelligence();
    harness.runningDetails = new Map([
      ["BUS1", { runningNo: "204", blockNo: "12", fleetNo: "LTZ1077" }],
      ["BUS2", { runningNo: "205", blockNo: "13", fleetNo: "LTZ1078" }],
    ]);
    act(() => {
      harness.arrivals = {
        ...harness.arrivals,
        data: {
          routeId: "337",
          predictions: [
            prediction({ naptanId: "490000002B", stopName: "Stop B", timeToStation: 60 }),
            prediction({
              id: "pred-2",
              vehicleId: "BUS2",
              vehicleRegistration: "LV24NEW",
              tripId: "trip-2",
            }),
          ],
          fetchedAt: "2026-06-11T12:00:30Z",
        },
        dataUpdatedAt: 31_000,
      };
      view.rerender();
    });

    await waitFor(() => {
      expect(
        view.result.current.vehicles.map((vehicle) => vehicle.vehicleId).sort(),
      ).toEqual(["BUS1", "BUS2"]);
    });
    const moved = view.result.current.vehicles.find(
      (vehicle) => vehicle.vehicleId === "BUS1",
    );
    const added = view.result.current.vehicles.find(
      (vehicle) => vehicle.vehicleId === "BUS2",
    );
    expect(moved?.nextStop?.naptanId ?? moved?.nextPrediction.naptanId).toBe(
      "490000002B",
    );
    expect(moved?.ibusRunningNo).toBe("204");
    expect(added?.ibusRunningNo).toBeUndefined();
    expect(view.result.current.loadingState.isBackgroundRefresh).toBe(true);
    expect(view.result.current.loadingState.scheduleTimingPending).toBe(true);

    releaseIntelligence();
    await waitFor(() => {
      expect(
        view.result.current.vehicles.find((vehicle) => vehicle.vehicleId === "BUS2")
          ?.ibusRunningNo,
      ).toBe("205");
    });
    expect(view.result.current.loadingState.scheduleTimingPending).toBe(false);
  });

  it("does not keep previous journey enrichment after a trip change or intelligence failure", async () => {
    const view = renderHook(() => useRouteIntelligence("337"), {
      wrapper: createWrapper(),
    });
    releaseIntelligence();
    await waitFor(() => {
      expect(view.result.current.vehicles[0]?.ibusRunningNo).toBe("204");
    });

    holdIntelligence();
    act(() => {
      harness.arrivals = {
        ...harness.arrivals,
        data: {
          routeId: "337",
          predictions: [prediction({ tripId: "trip-9" })],
          fetchedAt: "2026-06-11T12:00:30Z",
        },
        dataUpdatedAt: 31_000,
      };
      view.rerender();
    });

    await waitFor(() => {
      expect(view.result.current.vehicles[0]?.tripId).toBe("trip-9");
    });
    expect(view.result.current.vehicles[0]?.ibusRunningNo).toBeUndefined();

    harness.failIntelligence = true;
    releaseIntelligence();
    await waitFor(() => {
      expect(view.result.current.loadingState.phase).toBe("partial-unavailable");
    });
    expect(view.result.current.vehicles.map((vehicle) => vehicle.vehicleId)).toEqual(
      ["BUS1"],
    );
    expect(view.result.current.vehicles[0]?.ibusRunningNo).toBeUndefined();
    expect(view.result.current.loadingState.scheduleTimingPending).toBe(false);
  });
});
