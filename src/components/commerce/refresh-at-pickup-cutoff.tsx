"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

const MAX_TIMEOUT_MS = 2_147_483_647;

export function RefreshAtPickupCutoff({ cutoff }: { cutoff: string }) {
  const router = useRouter();

  useEffect(() => {
    const deadline = Date.parse(cutoff);
    let timer: ReturnType<typeof setTimeout>;
    function scheduleRefresh() {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        router.refresh();
        return;
      }
      timer = setTimeout(scheduleRefresh, Math.min(remaining, MAX_TIMEOUT_MS));
    }
    scheduleRefresh();
    return () => clearTimeout(timer);
  }, [cutoff, router]);

  return null;
}
