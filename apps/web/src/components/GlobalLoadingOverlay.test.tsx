import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest, checkEmailAvailability } from "../lib/api.js";
import { GlobalLoadingOverlay } from "./GlobalLoadingOverlay.js";
import { DashboardSkeleton, DataLoadingView } from "./ui/primitives.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("GlobalLoadingOverlay & DataLoadingView", () => {
  it("shows top progress bar during active requests without blurring or blocking the app", async () => {
    let resolveFetch!: (value: Response) => void;
    vi.spyOn(globalThis, "fetch").mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );

    render(<GlobalLoadingOverlay />);
    expect(screen.queryByRole("progressbar", { name: "Syncing CampusSphere data" })).not.toBeInTheDocument();

    let pending!: Promise<{ data: { ok: boolean } }>;
    act(() => {
      pending = apiRequest<{ data: { ok: boolean } }>("/api/v1/drives");
    });

    await waitFor(() => {
      expect(screen.getByRole("progressbar", { name: "Syncing CampusSphere data" })).toBeInTheDocument();
    });

    await act(async () => {
      resolveFetch(
        new Response(JSON.stringify({ data: { ok: true } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );
      await pending;
    });

    await waitFor(() => {
      expect(screen.queryByRole("progressbar", { name: "Syncing CampusSphere data" })).not.toBeInTheDocument();
    });
  });

  it("does not show the progress bar for silent email availability checks", async () => {
    let resolveFetch!: (value: Response) => void;
    vi.spyOn(globalThis, "fetch").mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );

    render(<GlobalLoadingOverlay />);
    const pending = checkEmailAvailability("student@college.edu");

    expect(screen.queryByRole("progressbar", { name: "Syncing CampusSphere data" })).not.toBeInTheDocument();

    resolveFetch(
      new Response(JSON.stringify({ data: { available: true, conflict: null } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    await pending;
  });

  it("renders a single centered data loader inside DashboardSkeleton and DataLoadingView", () => {
    const { rerender } = render(<DataLoadingView label="Loading placement drives..." />);
    expect(screen.getByRole("status", { name: "Loading placement drives..." })).toBeInTheDocument();
    expect(screen.queryByText("Fetching records")).not.toBeInTheDocument();

    rerender(<DashboardSkeleton label="Loading placement cell overview..." />);
    expect(screen.getByRole("status", { name: "Loading placement cell overview..." })).toBeInTheDocument();
  });
});
