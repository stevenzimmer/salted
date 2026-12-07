# Pickup dates and ordering deadlines

Fridays are available by default and editors can publish extra dates on any day of the week. Each pickup closes to new orders two calendar days earlier at 11:59 pm Pacific. Pickup stays 2–6 pm Pacific. Published active products and sizes form the menu without stock caps. Customers can build a bag independently of pickup eligibility, subject to the existing 20-unit-per-line limit.

Product cards and detail pages initially show the product's main CMS image with no size selected. Customers must select an active size before adding to their bag. Selecting a size shows its optional image; missing or invalid size images use the product's main image. Cleared main images leave no initial image box. Size selection and add-to-bag remain independent of pickup-date availability.

**Commerce Copy → Product → Select size tooltip** controls guidance on disabled Add to bag and quantity controls while a size awaits selection. Run `npm run cms:migrate-size-tooltip` once to initialize missing wording; it preserves existing or cleared copy and editor drafts. Clearing the field removes these tooltips. Add to bag buttons for products with no active sizes use the existing Sold out wording. Quantity limits after selecting a size do not show size-selection guidance.

## Content manager workflow

Open **Studio → Pickup Info**. Add a date under **Extra pickup dates** and publish to offer it. Use **Pickup blackout dates** to close a default Friday or an extra date to new orders. If a date appears in both lists, the blackout wins. Clear a blackout and publish to restore a default Friday or a date still listed as extra. Draft changes take effect when published.

The pickup calendar shows one month at a time. Once the last eligible pickup in that month reaches its Pacific cutoff, the next month with an open pickup date is released automatically. Blackouts and extra dates can move the release time. Customers cannot navigate between months. Checkout enforces the same release rule.

**Commerce Copy → Cart → Next pickup month notice** controls the message below the calendar. Use `{month}`, `{date}`, and `{time}` for the next pickup month and its Pacific opening date and time. Clearing the field hides the message.

The announcement bar and **Pickup Info** page show the deadline for the earliest pickup that still accepts orders. The bar visibility switch is in **Site Settings → Announcement bar**. An open tab refreshes its storefront data at the cutoff. Checkout validates the current published schedule and active catalog before creating a new attempt. If a date closes after a customer opens the calendar, checkout rejects the date and preserves the bag.

## Transactional ownership and rollout

Sanity owns the pickup calendar and active catalog. Postgres owns orders and their saved pickup details. New checkout validates the current published catalog, prices and calendar, inserts the chosen date if absent, and locks its details inside the order transaction. Concurrent first checkouts share one date.

Apply the Drizzle migration that drops the Friday-only pickup constraint before deploying the code that accepts extra dates. The migration preserves saved dates, orders, hours and cutoffs. Before publishing extra dates, clear the legacy Wednesday deadline from **Pickup Info → When → Body** and review Friday-specific instructions on the pickup page, homepage and in checkout. Keep any general pickup guidance in the editorial fields. The old announcement message is retained in Sanity as a hidden field.

Manual `commerce:pickup open/close` writes are retired and return guidance to Studio. `npm run commerce:pickup -- list` only inspects stored order dates; it is not the offered calendar. This rule supersedes the earlier manual-Friday launch decision.

A blackout affects new checkout creation after its published read. Sanity publication and Postgres transactions are separate systems; an already-created payable Session/retry keeps its original commitment. Verified payments, refunds and legacy reserved-hold recovery keep their existing lifecycle. No network calls run inside database transactions. Checkout uses Stripe in the configured key mode.

## Verification

`npm test` covers default Fridays, extra dates, blackout precedence, whole-cart activation, and exact Pacific cutoffs across DST. `npm run test:integration` uses a separate migrated `TEST_DATABASE_URL` to check lazy date creation, including extra dates, and preservation of saved commitments. Stripe envelopes in this suite are synthetic.

The mobile browser regression in `tests/e2e/pickup-blackouts.spec.ts` checks that the calendar displays the released month, blocks month navigation, and switches to the next month when the final cutoff passes while the drawer is open. It also checks that the browser makes no availability API requests on focus, after the former polling interval, or after a simulated checkout rejection. `tests/e2e/variant-selection.spec.ts` checks size selection and bag quantities before choosing a pickup date. These tests do not change shared CMS content or create payments. Unit tests cover exact monthly rollover and months without pickups.

The opt-in `MANUAL_MENU_QA=true` payment suite retains its filename for compatibility, but now chooses default-open Fridays. Run it only against an isolated test server/database and official Stripe CLI forwarding. It creates real sandbox payments; it is separate from synthetic integration evidence. No payment creation or webhook delivery is implied by passing the default-open browser test.

## Historical evidence

The following results document the superseded manual-opening revision. Its operator opening/closing instructions are no longer current.

## Executed verification — November 7, 2026

- Migration `0004_typical_darwin.sql` passed on isolated Neon QA before application to the configured app database. Existing dates remain `sanity_legacy` pending explicit manual adoption; no application Friday was opened automatically.
- All 84 unit tests and 24 real-Postgres integration tests passed. The database suite includes 12 simultaneous uncapped orders with no stock/hold rows, closure locking, retries/rollback, unchanged legacy counters and legacy hold settlement/release, plus consent and unsubscribe regressions.
- Real browser payment: 20 units of Classic Focaccia / 8×8 completed hosted sandbox Checkout and returned to a verified confirmation showing `2–6pm PT` and an empty cart. Postgres recorded paid/confirmed with `inventory_mode=uncapped`, the correct integer-cent total and item quantity, zero inventory rows and zero reservations for that pickup/order.
- Official Stripe CLI forwarded `checkout.session.completed`, event `evt_1UZNNIETB3yZeGSHEbBd70Oh`, to the isolated port-3001 app with HTTP 200. The matching event ID was stored once in Postgres. This is actual webhook evidence, separate from synthetic integration envelopes.
- The manual-closure browser case passed on its corrected rerun (`1 passed (13.8s)`): fresh availability removed the payment control, the server rejected the closed Friday and the bag stayed saved. The initial assertion expected a disabled button; the preserved UI correctly displays the existing empty-calendar state and omits the payment control.
- The private CLI was also exercised end to end on a QA fixture: `pickup open 2026-11-20` returned enabled/uncapped; the actual availability API returned HTTP 200 with that Friday and explicit null stock. `pickup close` returned disabled and the API immediately omitted it. All four temporary QA Fridays ended closed; paid test orders were retained.
- Lint, typecheck and production build passed. Schema/type generation reports 14 queries / 38 schema types; the weekly-menu query/type are removed. The private pickup command listed only date/window/cutoff/source state, without customer details.
- The copy migration updated the exact old seeded cancellation label in two published/draft documents, preserving custom/cleared content and draft state. No CMS menu/catalog documents were changed or deleted. No website push/deployment, live Stripe changes, marketing sends or Phase 4 work were performed.
- Temporary port-3001 app/Stripe CLI processes were stopped and the normal-origin `npm run build` passed afterward. The existing port-3000 development server/listener, saved checkout-off flag and original webhook signing secret were preserved.
