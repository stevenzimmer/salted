"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CmsImage } from "@/components/cms/image";
import { Text } from "@/components/cms/text";
import { Button } from "@/components/ui/button";
import { hasText, hasImage, clean, interpolate } from "@/sanity/lib/content";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ShoppingBag,
  MapPin,
  Check,
  Trash2,
  Plus,
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { useCart } from "./cart-provider";
import { QuantitySelector } from "./quantity-selector";
import { CheckoutPayment } from "./checkout-payment";
import { PickupDatePicker } from "./pickup-date-picker";
import { resolveCart, cartSubtotal } from "@/lib/cart";
import { pickupDateForCart, validPickupDates } from "@/lib/availability";
import { money, pickupLabel } from "@/lib/format";
import { pickupConfig } from "@/data/pickup-config";
import {
  trackCartEvent,
  trackCheckoutEvent,
  type CheckoutStep,
} from "@/lib/analytics";

function focusHeading(element: HTMLHeadingElement | null) {
  element?.focus();
}

export function CartDrawer() {
  const {
    items,
    isDraftMode,
    products,
    commerce,
    schedule,
    open,
    setOpen,
    addItem,
    setQuantity,
    removeItem,
    restoreFocus,
  } = useCart();
  const [step, setStep] = useState<CheckoutStep>("bag");
  const [selectedDate, setSelectedDate] = useState<string>();
  const lines = resolveCart(items, products);
  const subtotal = cartSubtotal(items, products);
  const dates = validPickupDates(items, schedule);
  const selected = dates.find((date) => date.date === selectedDate);
  const itemCount = items.reduce((total, item) => total + item.quantity, 0);
  const visibleStep = items.length === 0 ? "bag" : step;
  const viewedBag = useRef(false);
  const beganCheckout = useRef(false);
  const lastViewedStep = useRef<CheckoutStep | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const wasUnavailable = useRef(false);
  const skipFocusRestore = useRef(false);
  const scrollToProductsAfterClose = useRef(false);

  // Synchronize analytics with the visible drawer, including cross-tab cart
  // changes. Refs prevent duplicate views on rerenders and Strict Mode replay.
  useEffect(() => {
    if (!open) {
      lastViewedStep.current = null;
      viewedBag.current = false;
      beganCheckout.current = false;
      wasUnavailable.current = false;
      return;
    }

    if (!viewedBag.current && visibleStep === "bag" && lines.length > 0) {
      viewedBag.current = true;
      trackCartEvent("view_cart", items, products);
    }
    if (lastViewedStep.current !== visibleStep) {
      trackCheckoutEvent("checkout_step_view", {
        step_name: visibleStep,
        item_count: itemCount,
        available_date_count: dates.length,
      });
      lastViewedStep.current = visibleStep;
    }

    const unavailable = visibleStep === "pickup" && dates.length === 0;
    if (unavailable && !wasUnavailable.current) {
      trackCheckoutEvent("pickup_dates_unavailable", {
        step_name: "pickup",
        item_count: itemCount,
        available_date_count: 0,
      });
    }
    wasUnavailable.current = unavailable;
  }, [open, visibleStep, itemCount, dates.length, items, products, lines.length]);

  function handleOpenChange(next: boolean) {
    if (!next && open) {
      trackCheckoutEvent("checkout_closed", {
        step_name: visibleStep,
        item_count: itemCount,
      });
    }
    setOpen(next);
    if (!next) setStep("bag");
  }

  function close() {
    handleOpenChange(false);
  }

  function closeForNavigation() {
    skipFocusRestore.current = true;
    setOpen(false);
    setStep("bag");
  }

  function findYourGoodStuff() {
    scrollToProductsAfterClose.current =
      window.location.pathname === "/" &&
      window.location.hash === "#products";
    closeForNavigation();
  }

  function goBack(toStep: CheckoutStep) {
    trackCheckoutEvent("checkout_back", {
      from_step: visibleStep,
      to_step: toStep,
      item_count: itemCount,
    });
    setStep(toStep);
  }

  function backToBag() {
    goBack("bag");
  }

  function backToPickup() {
    goBack("pickup");
  }

  function selectPickupDate(date: string | undefined) {
    setSelectedDate(date);
    if (
      date &&
      date !== selected?.date &&
      pickupDateForCart(items, schedule, date)
    ) {
      trackCheckoutEvent("pickup_date_selected", {
        pickup_date: date,
        item_count: itemCount,
        available_date_count: dates.length,
      });
    }
  }

  function continueToPayment() {
    if (selected && pickupDateForCart(items, schedule, selected.date))
      setStep("payment_preview");
  }

  const c = commerce?.cart;
  const upsell = commerce?.cartUpsell;
  const upsellProductRef = clean(upsell?.product?._ref);
  const upsellProduct = upsellProductRef
    ? products.find(
        (product) =>
          product._id.replace(/^drafts\./, "") === upsellProductRef &&
          product.active &&
          !items.some((item) => item.productId === product.id),
      )
    : undefined;
  const upsellVariant = upsellProduct?.variants.find(
    (variant) => variant.active !== false,
  );
  const heading =
    visibleStep === "bag"
      ? c?.bagHeading
      : visibleStep === "pickup"
        ? c?.pickupHeading
        : c?.paymentHeading;
  const description =
    visibleStep === "bag" ? c?.bagDescription : c?.pickupDescription;
  const visibleHeader = [c?.eyebrow, heading, description].some(hasText);
  const location = hasText(c?.city) || hasText(c?.hours) || hasText(c?.address);
  const locationLine = (
    <>
      {hasText(c?.hours) ? c.hours : null}
      {hasText(c?.hours) && hasText(c?.city) ? " · " : null}
      {hasText(c?.city) ? c.city : null}
    </>
  );
  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent
        className="cart-sheet"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (skipFocusRestore.current) skipFocusRestore.current = false;
          else restoreFocus();
          if (scrollToProductsAfterClose.current) {
            scrollToProductsAfterClose.current = false;
            requestAnimationFrame(() =>
              document.getElementById("products")?.scrollIntoView(),
            );
          }
        }}
      >
        <SheetHeader
          className={visibleHeader ? "cart-sheet-header" : "sr-only"}
        >
          <Text className="eyebrow" value={c?.eyebrow} />
          <SheetTitle className={hasText(heading) ? "cart-title" : "sr-only"}>
            {hasText(heading) ? heading : "Cart"}
          </SheetTitle>
          <SheetDescription
            className={hasText(description) ? undefined : "sr-only"}
          >
            {hasText(description) ? description : "Order preview"}
          </SheetDescription>
        </SheetHeader>
        {items.length === 0 ? (
          [c?.emptyHeading, c?.emptyBody, c?.emptyCta].some(hasText) ? (
            <div className="empty-cart">
              <ShoppingBag size={48} strokeWidth={1} aria-hidden="true" />
              <Text
                as="h3"
                className="whitespace-pre-line"
                value={c?.emptyHeading}
              />
              <Text value={c?.emptyBody} />
              {hasText(c?.emptyCta) ? (
                <Link
                  href="/#products"
                  className="button-primary"
                  onClick={findYourGoodStuff}
                >
                  {c.emptyCta}
                  <ArrowRight size={18} aria-hidden="true" />
                </Link>
              ) : null}
            </div>
          ) : null
        ) : step === "bag" ? (
          <>
            {items.length !== lines.length ? (
              <div className="checkout-notice" role="alert">
                Some items are no longer available. Remove them to continue.
                {items
                  .filter(
                    (item) =>
                      !lines.some(
                        (l) =>
                          l.productId === item.productId &&
                          l.variantId === item.variantId,
                      ),
                  )
                  .map((item) => (
                    <button
                      type="button"
                      className="text-button"
                      key={`${item.productId}:${item.variantId}`}
                      onClick={() => removeItem(item.productId, item.variantId)}
                    >
                      Remove {item.productId} / {item.variantId}
                    </button>
                  ))}
              </div>
            ) : null}
            <div className="cart-lines">
              {lines.map((line) => (
                <article
                  className="cart-line"
                  key={`${line.productId}:${line.variantId}`}
                >
                  {hasImage(line.product.image) ? (
                    <Link
                      href={`/products/${line.product.slug}`}
                      onClick={closeForNavigation}
                      className="cart-line-image"
                      aria-label={`View ${clean(line.product.name) || "product"}`}
                    >
                      <CmsImage
                        image={line.product.image}
                        aspectRatio={84 / 108}
                        documentType={line.product._type}
                        documentId={line.product._id}
                        path="image"
                        sizes="90px"
                      />
                    </Link>
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      {hasText(line.product.name) ? (
                        <h3>
                          <Link
                            href={`/products/${line.product.slug}`}
                            onClick={closeForNavigation}
                          >
                            {line.product.name}
                          </Link>
                        </h3>
                      ) : null}
                      <button
                        className="remove-item"
                        type="button"
                        aria-label={`Remove ${clean(line.product.name) || "product"}, ${clean(line.variant.label)}`}
                        onClick={() =>
                          removeItem(line.productId, line.variantId)
                        }
                      >
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {line.variant.label} · {money(line.variant.price)}{" "}
                      <Text as="span" value={c?.each} />
                    </p>
                    <div className="mt-4 flex items-center justify-between gap-3">
                      <QuantitySelector
                        label={`${clean(line.product.name)} ${clean(line.variant.label)} quantity`}
                        value={line.quantity}
                        onChange={(quantity) =>
                          setQuantity(line.productId, line.variantId, quantity)
                        }
                      />
                      <span className="text-sm font-medium">
                        {money(line.lineTotal)}
                      </span>
                    </div>
                  </div>
                </article>
              ))}
              {upsellProduct && upsellVariant ? (
                <article className="mt-auto flex shrink-0 items-start gap-4 border-t border-border py-5">
                  {hasImage(upsellProduct.image) ? (
                    <div className="relative aspect-[84/108] w-16 shrink-0">
                      <CmsImage
                        image={upsellProduct.image}
                        aspectRatio={84 / 108}
                        documentType={upsellProduct._type}
                        documentId={upsellProduct._id}
                        path="image"
                        sizes="64px"
                      />
                    </div>
                  ) : null}
                  <div className="min-w-0 flex-1">
                    {hasText(upsellProduct.name) ? (
                      <h3 className="text-base font-medium">
                        <Link
                          href={`/products/${upsellProduct.slug}`}
                          onClick={closeForNavigation}
                        >
                          {upsellProduct.name}
                        </Link>
                      </h3>
                    ) : null}
                    <Text
                      className="mt-1 text-sm leading-relaxed text-muted-foreground"
                      value={upsell?.blurb}
                    />
                    {clean(upsellVariant.label).trim() !==
                    clean(upsellProduct.name).trim() ? (
                      <Text
                        className="mt-1 text-xs text-muted-foreground"
                        value={upsellVariant.label}
                      />
                    ) : null}
                    <Button
                      type="button"
                      variant="outline"
                      className="mt-3"
                      aria-label={`Add ${clean(upsellProduct.name).trim() || "suggested product"}, ${clean(upsellVariant.label)}, ${money(upsellVariant.price)}`}
                      onClick={() => {
                        if (
                          addItem({
                            productId: upsellProduct.id,
                            variantId: upsellVariant.id,
                            quantity: 1,
                          })
                        ) {
                          summaryRef.current?.focus();
                        }
                      }}
                    >
                      <Plus aria-hidden="true" />
                      Add · {money(upsellVariant.price)}
                    </Button>
                  </div>
                </article>
              ) : null}
            </div>
            <div className="cart-summary" ref={summaryRef} tabIndex={-1}>
              <div className="subtotal-row">
                <Text as="span" value={c?.subtotal} />
                <span>{money(subtotal)}</span>
              </div>
              <Text value={c?.pickupHelper} />
              {isDraftMode ? (
                <Text className="cart-preview-note" value={c?.previewNote} />
              ) : null}
              {hasText(c?.checkout) ? (
                <button
                  type="button"
                  className="button-primary w-full"
                  onClick={() => {
                    if (!beganCheckout.current) {
                      beganCheckout.current = true;
                      trackCartEvent("begin_checkout", items, products);
                    }
                    setStep("pickup");
                  }}
                >
                  {c.checkout} — {money(subtotal)}
                  <ArrowRight size={17} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </>
        ) : step === "pickup" ? (
          <div className="checkout-scroll" key="pickup">
            {hasText(c?.backToBag) ? (
              <button
                type="button"
                onClick={backToBag}
                className="back-link m-0"
              >
                <ArrowLeft size={15} aria-hidden="true" />
                {c.backToBag}
              </button>
            ) : null}
            <h3
              className={
                hasText(c?.dateHeading)
                  ? "checkout-heading whitespace-pre-line"
                  : "sr-only"
              }
              tabIndex={-1}
              ref={focusHeading}
            >
              {hasText(c?.dateHeading) ? c.dateHeading : "Pickup date"}
            </h3>
            <Text
              className="text-sm leading-relaxed text-muted-foreground"
              value={c?.dateIntro}
            />
            <PickupDatePicker
              dates={dates}
              selected={selected?.date}
              onSelect={selectPickupDate}
              pickupCalendar={schedule.recurring}
              nextMonthNotice={c?.nextPickupMonthNotice}
            />
            {dates.length === 0 &&
            [c?.unavailableHeading, c?.unavailableBody, c?.editBag].some(
              hasText,
            ) ? (
              <div className="checkout-notice" role="status">
                <Text as="h4" value={c?.unavailableHeading} />
                <Text value={c?.unavailableBody} />
                {hasText(c?.editBag) ? (
                  <button
                    type="button"
                    className="inline-link mt-4"
                    onClick={backToBag}
                  >
                    {c.editBag}
                    <ArrowRight size={15} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            ) : null}
            {location || selected ? (
              <div className="pickup-summary">
                <MapPin size={20} strokeWidth={1.5} aria-hidden="true" />
                <div>
                  <Text
                    as="strong"
                    value={selected ? pickupLabel(selected.date) : c?.city}
                  />
                  {hasText(c?.city) || hasText(c?.hours) ? (
                    <p>{locationLine}</p>
                  ) : null}
                  <Text
                    value={
                      isDraftMode
                        ? c?.address
                        : commerce?.checkout?.pickupGuidance
                    }
                  />
                </div>
              </div>
            ) : null}
            {selected ? (
              <Text
                className="cutoff-note"
                value={interpolate(c?.cutoff, {
                  date: new Date(selected.orderCutoff).toLocaleDateString(
                    "en-US",
                    {
                      timeZone: pickupConfig.timezone,
                      weekday: "long",
                      month: "short",
                      day: "numeric",
                    },
                  ),
                })}
              />
            ) : null}
            <div className="subtotal-row mt-7">
              <Text as="span" value={c?.subtotal} />
              <span>{money(subtotal)}</span>
            </div>
            {!isDraftMode && selected ? (
              <CheckoutPayment
                key={JSON.stringify({ items, date: selected.date })}
                pickupDate={selected.date}
              />
            ) : null}
            {isDraftMode && hasText(c?.continue) ? (
              <button
                type="button"
                className="button-primary mt-5 w-full"
                disabled={!selected}
                onClick={continueToPayment}
              >
                {c.continue}
                <ArrowRight size={17} aria-hidden="true" />
              </button>
            ) : null}
            <Text
              className="draft-note mt-4 text-center"
              value={isDraftMode ? c?.paymentNote : undefined}
            />
          </div>
        ) : (
          <div className="checkout-scroll payment-preview" key="payment">
            {[c?.paymentPreviewHeading, c?.paymentPreviewBody].some(hasText) ? (
              <span className="confirmation-icon">
                <Check size={30} strokeWidth={1.3} aria-hidden="true" />
              </span>
            ) : null}
            <h3
              className={
                hasText(c?.paymentPreviewHeading)
                  ? "checkout-heading"
                  : "sr-only"
              }
              tabIndex={-1}
              ref={focusHeading}
            >
              {hasText(c?.paymentPreviewHeading)
                ? c.paymentPreviewHeading
                : "Payment preview"}
            </h3>
            <Text
              className="text-sm leading-relaxed"
              value={c?.paymentPreviewBody}
            />
            {selected ? (
              <div className="payment-details">
                <Text className="eyebrow" value={c?.paymentPickupLabel} />
                <strong>{pickupLabel(selected.date)}</strong>
                {hasText(c?.city) || hasText(c?.hours) ? (
                  <p>{locationLine}</p>
                ) : null}
                <div className="subtotal-row mt-5">
                  <Text as="span" value={c?.productSubtotal} />
                  <span>{money(subtotal)}</span>
                </div>
                <Text className="draft-note mt-3" value={c?.taxNote} />
              </div>
            ) : (
              <Text role="alert" value={c?.expiredDate} />
            )}
            {hasText(c?.confirmation) ? (
              <Link
                href={
                  selected
                    ? `/order/success?pickup=${selected.date}`
                    : "/order/success"
                }
                onClick={closeForNavigation}
                className="button-primary mt-6 w-full"
              >
                {c.confirmation}
                <ArrowUpRight size={17} aria-hidden="true" />
              </Link>
            ) : null}
            {hasText(c?.backToDates) ? (
              <button
                type="button"
                className="text-button"
                onClick={backToPickup}
              >
                {c.backToDates}
              </button>
            ) : null}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
