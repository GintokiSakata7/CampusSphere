import { useEffect, useState } from "react";
import { getActiveApiRequestCount, subscribeActiveApiRequests } from "../lib/api.js";

export function GlobalLoadingOverlay() {
  const [activeCount, setActiveCount] = useState(getActiveApiRequestCount);

  useEffect(() => {
    return subscribeActiveApiRequests(setActiveCount);
  }, []);

  if (activeCount <= 0) return null;

  return (
    <div
      role="progressbar"
      aria-label="Syncing CampusSphere data"
      aria-busy="true"
      className="fixed top-0 left-0 right-0 z-[75] h-[3px] bg-emerald-100/80 overflow-hidden pointer-events-none"
    >
      <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-[#04786E] via-[#00B87C] to-[#1FE04D] animate-cb-progress" />
    </div>
  );
}
