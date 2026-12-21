import { after, NextResponse } from "next/server";
import { checkoutInput } from "@/commerce/validation";
import { beginCheckout } from "@/commerce/checkout";
import {
  apiError,
  limitCheckoutRequests,
  attachOwner,
  ownerCapability,
  readJson,
  requireCheckoutRequest,
} from "@/commerce/http";
import { draftMode } from "next/headers";
import { productionAnalytics, GA4_ORIGIN } from "@/lib/analytics-policy";
import { checkoutPaymentComplete } from "@/commerce/checkout-payment";
import { deliverPaymentAnalytics } from "@/commerce/analytics-delivery";
import { siteOrigin, stripeMode } from "@/commerce/config";
export const runtime = "nodejs";
export async function POST(request: Request) {
  let token: string | undefined;
  try {
    requireCheckoutRequest(request);
    const input = checkoutInput.parse(await readJson(request));
    if (
      !productionAnalytics() ||
      request.headers.get("origin") !== GA4_ORIGIN ||
      request.headers.get("dnt") === "1" ||
      request.headers.get("sec-gpc") === "1" ||
      (await draftMode()).isEnabled ||
      stripeMode() !== "live"
    )
      delete input.analytics;
    const cookieId = request.headers
      .get("cookie")
      ?.match(/(?:^|;\s*)_ga=GA\d+\.\d+\.(\d+\.\d+)(?:;|$)/)?.[1];
    if (input.analytics?.clientId !== cookieId) delete input.analytics;
    const owner = await ownerCapability(true);
    if (!owner) throw new Error("Could not establish checkout owner");
    token = owner.token;
    await limitCheckoutRequests(request, owner.ownerHash);
    const result = await beginCheckout(input, owner.ownerHash);
    if (result.session?.livemode && checkoutPaymentComplete(result.session)) {
      const sessionId = result.session.id;
      after(() => deliverPaymentAnalytics({ sessionId }));
    }
    const response =
      "prices" in result
        ? NextResponse.json(
            { code: "price_changed", prices: result.prices },
            { status: 409 },
          )
        : NextResponse.json({
            analyticsEligible: result.session.livemode,
            checkoutUrl:
              result.session.url ??
              `${siteOrigin()}/order/success?session_id=${result.session.id}`,
          });
    response.headers.set("Cache-Control", "no-store");
    return attachOwner(response, token);
  } catch (error) {
    const response = apiError(error);
    return token ? attachOwner(response, token) : response;
  }
}
