import { draftMode, headers } from "next/headers";
import { StorefrontAnalytics } from "./storefront-analytics";
import { productionAnalytics } from "@/lib/analytics-policy";
import { DraftVisualEditing } from "@/components/cms/draft-visual-editing";
import { editorialFont, displayFont } from "@/lib/fonts";
import { storefrontNextPickup, storefrontSchedule } from "@/commerce/schedule";
import { CartProvider } from "@/components/commerce/cart-provider";
import { RefreshAtPickupCutoff } from "@/components/commerce/refresh-at-pickup-cutoff";
import { AnnouncementBar } from "@/components/layout/announcement-bar";
import { SiteHeader } from "@/components/layout/site-header";
import { SiteFooter } from "@/components/layout/site-footer";
import { SanityLive } from "@/sanity/lib/live";
import { getGlobalContent } from "@/sanity/lib/data";
import { isSanityConfigured } from "@/sanity/env";
import { DisableDraftMode } from "@/components/cms/disable-draft-mode";

export async function StorefrontShell({
  children,
  analytics = false,
}: {
  children: React.ReactNode;
  analytics?: boolean;
}) {
  const [
    { settings, commerce, products },
    { isEnabled: draft },
    schedule,
    pickup,
  ] = await Promise.all([
    getGlobalContent(),
    draftMode(),
    storefrontSchedule(),
    storefrontNextPickup(),
  ]);
  const requestHeaders = await headers();
  const track =
    analytics &&
    !draft &&
    productionAnalytics() &&
    requestHeaders.get("host") === "saltedfocaccia.com" &&
    requestHeaders.get("dnt") !== "1" &&
    requestHeaders.get("sec-gpc") !== "1";
  return (
    <html
      data-ga4={track ? "enabled" : undefined}
      lang="en"
      data-scroll-behavior="smooth"
      className={`${editorialFont.variable} ${displayFont.variable}`}
    >
      <body>
        {track ? <StorefrontAnalytics /> : null}
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <CartProvider
          schedule={schedule}
          isDraftMode={draft}
          products={products}
          commerce={commerce}
          settings={settings}
        >
          <AnnouncementBar settings={settings} pickup={pickup} />
          {pickup ? (
            <RefreshAtPickupCutoff cutoff={pickup.orderCutoff} />
          ) : null}
          <SiteHeader settings={settings} />
          <main id="main" tabIndex={-1}>
            {children}
          </main>
          <SiteFooter settings={settings} />
        </CartProvider>
        {isSanityConfigured ? <SanityLive /> : null}
        {draft ? (
          <>
            <DraftVisualEditing />
            <DisableDraftMode />
          </>
        ) : null}
      </body>
    </html>
  );
}
