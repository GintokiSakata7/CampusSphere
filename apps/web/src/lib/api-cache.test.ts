import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  apiRequest,
  apiRequestCached,
  clearApiCache,
  peekCachedApiResponse,
  saveStoredSession,
  type StoredSession,
} from "./api.js";

const sessionA: StoredSession = {
  token: "tok-a",
  expires_at: new Date(Date.now() + 60_000).toISOString(),
  user: { id: "u-a", email: "a@alpha.edu.in", full_name: "TPO Alpha" },
  role: "tpo",
  membership: {
    id: "m-a",
    tenant_id: "t-a",
    tenant_name: "Alpha",
    tenant_slug: "alpha",
    role: "tpo",
    is_primary_owner: true,
  },
  coordinator_scopes: [],
};

const sessionB: StoredSession = {
  ...sessionA,
  token: "tok-b",
  user: { id: "u-b", email: "b@beta.edu.in", full_name: "TPO Beta" },
  membership: {
    id: "m-b",
    tenant_id: "t-b",
    tenant_name: "Beta",
    tenant_slug: "beta",
    role: "tpo",
    is_primary_owner: true,
  },
};

describe("API SWR cache, request deduplication & tenant isolation", () => {
  beforeEach(() => {
    localStorage.clear();
    clearApiCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    clearApiCache();
  });

  it("deduplicates concurrent GET calls and isolates cached responses strictly per session/tenant", async () => {
    saveStoredSession(sessionA);

    let fetchCount = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      fetchCount += 1;
      return new Response(JSON.stringify({ data: [{ id: `item-${fetchCount}` }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const [r1, r2] = await Promise.all([
      apiRequest<{ data: Array<{ id: string }> }>("/api/v1/drives"),
      apiRequest<{ data: Array<{ id: string }> }>("/api/v1/drives"),
    ]);

    expect(fetchCount).toBe(1);
    expect(r1).toEqual(r2);

    const peeked = peekCachedApiResponse<{ data: Array<{ id: string }> }>("/api/v1/drives", 60_000, 30_000);
    expect(peeked?.data.data[0]?.id).toBe("item-1");
    expect(peeked?.isStale).toBe(false);

    const cachedHit = await apiRequestCached<{ data: Array<{ id: string }> }>("/api/v1/drives", 60_000);
    expect(cachedHit.data[0]?.id).toBe("item-1");
    expect(fetchCount).toBe(1);

    // Switching tenant/session clears cache and never leaks prior tenant's data
    saveStoredSession(sessionB);
    expect(peekCachedApiResponse("/api/v1/drives", 60_000, 30_000)).toBeNull();

    // Mutations invalidate cached GET responses
    saveStoredSession(sessionA);
    await apiRequest("/api/v1/drives");
    expect(peekCachedApiResponse("/api/v1/drives", 60_000, 30_000)).not.toBeNull();
    await apiRequest("/api/v1/drives", { method: "POST", body: JSON.stringify({ title: "New" }) });
    expect(peekCachedApiResponse("/api/v1/drives", 60_000, 30_000)).toBeNull();
  });
});
