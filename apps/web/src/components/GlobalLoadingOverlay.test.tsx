import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GlobalLoadingOverlay } from "./GlobalLoadingOverlay.js";
import { DashboardSkeleton, DataLoadingView } from "./ui/primitives.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("GlobalLoadingOverlay & DataLoadingView", () => {
  it("does not render a top progress bar banner above the app", () => {
    render(<GlobalLoadingOverlay />);
    expect(screen.queryByRole("progressbar", { name: "Syncing CampusSphere data" })).not.toBeInTheDocument();
  });

  it("renders a single centered data loader inside DashboardSkeleton and DataLoadingView", () => {
    const { rerender } = render(<DataLoadingView label="Loading placement drives..." />);
    expect(screen.getByRole("status", { name: "Loading placement drives..." })).toBeInTheDocument();
    expect(screen.queryByText("Fetching records")).not.toBeInTheDocument();

    rerender(<DashboardSkeleton label="Loading placement cell overview..." />);
    expect(screen.getByRole("status", { name: "Loading placement cell overview..." })).toBeInTheDocument();
  });
});
