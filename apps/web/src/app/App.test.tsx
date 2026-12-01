import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { AppRoutes } from "./App.js";

describe("CampusBridge starter app", () => {
  it("renders the product promise and role workspace links", () => {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(screen.getByText(/Never Miss a Placement Opportunity/i)).toBeInTheDocument();
    expect(screen.getByText(/Role Workspace Previews/i)).toBeInTheDocument();
    expect(screen.getByText(/College Onboarding Request/i)).toBeInTheDocument();
  });
});
