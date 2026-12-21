"use client";
import Script from "next/script";
import { useEffect, useSyncExternalStore } from "react";
import { browserAnalyticsAllowed, initializeAnalytics } from "@/lib/analytics";
import { GA4_MEASUREMENT_ID } from "@/lib/analytics-policy";
const subscribe = () => () => {};
export function StorefrontAnalytics() {
  const allowed = useSyncExternalStore(
    subscribe,
    browserAnalyticsAllowed,
    () => false,
  );
  useEffect(() => {
    if (allowed) initializeAnalytics();
  }, [allowed]);
  return allowed ? (
    <Script
      id="salted-ga4"
      src={`https://www.googletagmanager.com/gtag/js?id=${GA4_MEASUREMENT_ID}`}
    />
  ) : null;
}
