export const GA4_MEASUREMENT_ID = "G-FF1JFYJLTV";
export const GA4_ORIGIN = "https://saltedfocaccia.com";

export function productionAnalytics(env = process.env): boolean {
  return (
    env.NODE_ENV === "production" &&
    env.VERCEL_ENV === "production" &&
    env.NEXT_PUBLIC_SITE_URL === GA4_ORIGIN
  );
}
