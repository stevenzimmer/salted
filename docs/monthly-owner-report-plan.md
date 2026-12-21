# Salted Focaccia monthly owner email

**Codex implementation brief · Proposed for January 1, 2027**

Build one private report that helps Angela answer four questions on the first of every month.

1. How much did the online bakery sell after refunds?
2. How many pickup dates did customers choose for the month, and which had the most paid orders?
3. Which product and size did people order most?
4. How much activity did the website and Google Search bring in?

| Delivery decision | Proposed behavior |
| --- | --- |
| Recipient | `feedme@saltedfocaccia.com` only, with no CC, BCC or subscriber lookup |
| Timing | Target 8 a.m. on the first in `America/Los_Angeles`, including holidays. Allow for scheduler delay. |
| First email | January 1, 2027 covering December 1–31, 2026. February 1 covers January. |
| Subject | Salted Focaccia \| December 2026 bakery report |
| Inbox preview | Your online sales, refunds and most popular bakes for December. Keep sales amounts out of the subject and preheader. |
| Required | Verified sales, refunds, paid orders, average order, items, pickup date count, busiest date or dates with order counts and shares, and product mix. Send even if verified activity is zero. |
| Optional | Prior-month comparison, winning size, photo, GA4 and Search Console. Missing optional data must never block the sales email. |
| Scope | Online storefront only. Exclude offline sales, unconverted special-order requests and unrelated Stripe payments. This is a sales summary, not a profit statement. |

[Responsive HTML prototype](monthly-owner-email.html) · [Desktop proof](monthly-owner-email.png) · [Mobile proof](monthly-owner-email-mobile.png)

The linked mockups predate the pickup summary. Follow section 3 for that addition. The design uses fictional numbers, a sample product mix and a local bakery photo for placement. The actual report must never use fixture values. The comparisons in the mockup illustrate a complete prior month. The first complete trading month is December 2026, so production omits the November comparison.

## Handoff to Codex

> Implement this brief in the Salted repository. Read AGENTS.md and the relevant installed Next.js guides first. Use the linked HTML and rendered proofs as the design reference. Build the required sales email and optional analytics adapters behind independent flags that default to enabled. Include migrations, synthetic previews, tests, an operator runbook and the schedule integration. Preserve checkout, payment processing, reminders, marketing preferences and all existing customer email behavior. Work locally with test data only. Do not push, deploy, change hosted secrets, write to live services, send mail or activate the schedule. Report verification results and remaining activation steps.

Read `docs/open-decisions.md`, `docs/commerce-architecture.md`, `docs/inventory-lifecycle.md`, `docs/phase-3-open-decisions.md`, `docs/order-emails.md`, `docs/pickup-reminders.md`, `docs/analytics.md` and `docs/deployment.md`. Review the local Next.js guide at `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md`. Use strict TypeScript, the App Router Node runtime, Drizzle, React Email and npm. Keep all reporting and credentials server-side.

## 1. Define a month and a trustworthy sales figure

**Use the month when each payment or refund posted to Stripe’s balance.** A December payment for January pickup belongs to December. A December refund of a November purchase reduces December sales. A January refund of a December purchase appears in January. This convention keeps each email stable and lets the owner compare the figures with Stripe balance activity. It can differ from bank deposits and from order or pickup dates.

This choice matters for the first report. In `src/db/schema.ts`, orders have no dedicated payment timestamp. `src/commerce/store.ts` updates the payment status for refunds but does not persist each refund amount or date. A checkout can start in one month and finish in another. The last update, reconciliation time, webhook processing time and pickup date are all unsuitable substitutes. The January report must work for orders paid **before** this feature shipped.

### Periods and sources

1. In `src/reporting/period.ts`, derive a validated `YYYY-MM` key from an injected clock and the previous Pacific calendar month. Reuse `pacificToday` and the project's timezone. Obtain both local midnight boundaries independently, for example with parameterized PostgreSQL `AT TIME ZONE 'America/Los_Angeles'` on the first of the month and the first of the next. Use inclusive start and exclusive end. Never subtract 30 days or reuse a fixed offset.
2. The first financial range is `[2026-12-01T08:00:00Z, 2027-01-01T08:00:00Z)`. The synthetic November comparison starts at `2026-11-01T07:00:00Z` and covers the fall clock change. The first comparable production period is December 2026.
3. In `src/reporting/stripe-activity.ts`, inject a read-only Stripe reader. Page through **all** balance transactions using `created.gte` and `created.lt` in Unix seconds, up to 100 per page. Deduplicate on balance transaction ID. Read the signed **amount** in cents, never the fee-adjusted `net` or bank availability date. Include postings still pending settlement. Validate account, source mode and USD currency. Use the existing restricted reporting read key with only the necessary resources and verify its access in sandbox.
4. Classify by Stripe reporting category and source type. Include successful captured charges, their posted refunds and positive failed-refund reversals. Link refund sources to their original charge or PaymentIntent, even for older sales. Resolve expanded or string IDs, use bounded concurrency and cache source lookups per run. Exclude payouts, fees, transfers, disputes, reserve movements and unrelated adjustments. Flag an unclassified Salted payment or refund for review. Do not infer a refund from a status or subtract both a cumulative refund and its individual postings.
5. In `src/reporting/sales.ts`, batch-match PaymentIntent IDs to `orders.stripe_payment_intent_id` and `checkout_attempts.order_id`. Require a verified paid attempt, matching live Checkout Session IDs, and an order payment state of `paid`, `partially_refunded` or `refunded`. Reuse `checkoutSessionMode`. Cross-check available order metadata, currency and captured amount against the saved order. A subsequent refund, cancellation or fulfillment does not erase the original money movement. No revenue from pending or failed attempts, test Sessions, free checkouts or inquiries.
6. Treat positively identified non-storefront activity as out of scope. A missing order for a Salted-tagged intent, conflicting IDs, mismatched totals, duplicate captures, unresolved relevant source or incomplete page is a **blocking discrepancy**. Never silently turn an inconclusive result into zero. Confirm the intended account and mode even for an empty month. Do not invoke payment recovery or modify commerce state from this job.
7. Load just the needed order and line columns for matched charges. Keep charge and refund sums separate from the item join so a multi-line order counts once. Verify the sum of saved lines equals the order subtotal, and the total reflects the verified checkout discount. Preserve the current checkout conventions in `src/commerce/checkout-payment.ts`. Revisit the sales definition before enabling tax, tips, shipping or multiple currencies.
8. For each distinct paid order, join `orders.pickup_date_id` to `pickup_dates.id` and read `pickup_dates.date` as a Pacific calendar date. Preserve the stored date without converting it through UTC midnight. Require exactly one valid date per order and flag missing or conflicting dates as blocking discrepancies. Later edits to the Sanity calendar or legacy enabled flags must never change the reported bookings.

### Owner-facing calculations

| Measure | Rule |
| --- | --- |
| Payments | Sum posted charge amounts after discounts. Use integer USD cents throughout. |
| Refunds | Sum the absolute value of refund debits. Show any failed-refund credits separately as returned funds. |
| Net online sales | Payments − refunds + returned funds. Negative values are valid. Before payment fees, disputes, ingredients, labor and other costs. |
| Paid orders | Count distinct orders with positive matched charges in the month. Exclude zero-dollar promotional checkouts from all paid-order metrics. |
| Pickup dates | Among those paid orders, count distinct pickup dates in the report month. Count each order once regardless of quantity, line count or subsequent refund. Exclude dates with no qualifying orders. |
| Busiest pickup date | Group the qualifying orders by pickup date. Show every date with the highest order count in chronological order. For each, divide its count by all paid orders in the report month and round once to a whole percent for display. |
| Average order | Payments divided by paid orders, rounded once to cents. Omit when there are no paid orders. |
| Items ordered | Sum original `order_items.quantity` for those orders before refunds. Each size counts as one item per unit. A dollar refund alone cannot identify a returned item. |
| Bestseller | Group by stable `product_id` across sizes and sort by units descending. Use the latest purchased name snapshot in the month, with a stable ID tiebreaker. Show tied leaders as joint winners. |
| Best size | Group the winner’s units by `variant_id` and label with `variant_name_snapshot`. Show only for multiple ordered sizes with a clear leader. |
| Product share | Product units / total units, rounded for display. Show the top four plus a combined “Other products” line when needed. Use raw counts for calculations. |
| Change | Current net minus prior net. Show percentage change only against a positive, fully comparable month. Use the same calculation version and verified coverage. Never imply growth from a partial launch month. |

**Cross-month pickups.** The pickup summary describes the choices made on the same paid orders as the sales headline. A December payment for January pickup counts toward December sales and the December paid-order denominator. It cannot make January a December pickup date. A November payment for December pickup is outside December’s paid orders. Reconcile the sum of in-month pickup counts plus orders scheduled outside the month to total paid orders.

Build a pure, versioned `MonthlyOwnerReport` aggregate in `src/reporting/summary.ts`. Include period, totals, pickup summary, product ranking, prior-period coverage, optional channel metrics with separate ranges and generation timestamp. Store the distinct pickup date count, the list of leading dates and their shared maximum order count. Derive the displayed share from the stored counts. No customer fields, provider payloads or identifiers belong in the rendered model. Prefer the prior verified snapshot. If absent, compute the comparison with the same read-only pipeline only when coverage is confirmed. A failed baseline drops the comparison alone. Format via `money()` in `src/lib/format.ts` and locale-aware counts.

**Special cases.** With no charges, use “No paid online orders this month,” show refunds if any, and omit the winner, table and average. A refund-only month can show a negative headline. A tie should never produce an arbitrary single favorite. If the sales source fails, retain a recoverable internal failure and alert the operator. Never send fabricated totals.

## 2. Add optional website insights

Keep the first-of-month delivery even when Google is behind. Use short independent timeouts and `Promise.allSettled`. Return a typed result per source with coverage dates, a reason for omission and only the aggregate metrics. Give both requests together a small fixed budget, for example 12 seconds. Never delay the send to wait for another day of data.

| Source | Query and presentation |
| --- | --- |
| Google Analytics 4 | Use the Analytics Data API `runReport` with the numeric property ID. Verify Pacific property time. Filter `hostName` to the approved production domain, excluding local, preview and staging traffic. Request `sessions` for visits. In a separate request use `eventCount` filtered to `eventName = add_to_cart` with the same host and dates. Label these add-to-bag actions. |
| Search Console | Use `searchAnalytics.query` for the verified Salted property, web search only. Request a date breakdown with `dataState: all` to inspect `first_incomplete_date`. Request totals with `dataState: final` through the last supported complete date, with no query or page grouping. Display impressions and clicks. Avoid raw queries and URLs. |

- For GA4, conservatively end at the earlier of month end and the Pacific run date minus three calendar days. On January 1 this gives December 1–29. Verify source coverage and label the dates. GA4 can revise recent data. For Search Console, stop before the first incomplete date and at the last supported finalized day. Missing daily rows can also mean no traffic. If coverage is uncertain, omit the metric. Never assume a missing response is zero.
- Keep each source’s dates visible. Omit an unavailable source and collapse the whole section when neither returns usable data. Avoid month-over-month Google comparisons until both periods have equivalent coverage. No catch-up email when Google settles. The site currently sends no GA4 purchase event. Never infer sales, checkout conversion or buyers by combining these counts.
- Reuse the existing read-only Google service accounts for GA4 Viewer access and the verified Search Console property, respectively. Enable both reporting APIs where used. Request only `analytics.readonly` and `webmasters.readonly`. Prefer short-lived credentials. Keep credentials and token exchange server-only. Validate the GA property, host filter, internal traffic settings and Search Console site identifier against their dashboards. The public measurement ID cannot substitute for reporting credentials.

## 3. Render an email Angela can scan on a phone

Create `src/emails/monthly-owner-report.tsx` using React Email and a separate text rendering. Keep the layout and calculations in code. Use the report model as the only source of facts. No generated commentary or speculation about why sales changed.

1. Use the existing PNG wordmark, date, cream background, copper rules and high-contrast type. Place net sales and the optional month comparison first. Follow with paid orders, items ordered, average order and a visible payments-to-sales calculation.
   - Place a centered pickup summary directly below the sales calculation and above the bestseller. Use a small copper label for the number of dates, a serif heading for the weekday and date, and a sentence showing the order count, total paid orders and share. Include the same facts in plain text.
   - For ties, name all leading dates and show the count and share **per date**. Use singular wording for one date. With zero qualifying dates, show zero dates and omit the busiest date and percentage. If all paid orders were for another month, explain that briefly. Never claim a scheduled pickup was collected.
   - Keep narrative wording for ties and empty states in the template and derive all counts and dates from the report. Refresh the HTML prototype and both proofs with the synthetic fixture in section 5 when implementing.
2. Lead the product section with the winner’s name, units, share and most popular size. Use the ranked table to show the remaining mix. Render unit counts and percentages as text. The decorative bars scale to the top count and may disappear in older mail clients.
3. Include the lavender website panel only when supported by real data. End with the sales window, Pacific basis and expenses caveat. Remove the sample banner only in production. Never send the reference HTML.
4. Keep the private report's subject, preheader, headings and narrative text in the React Email template. Derive interpolated month, year, counts, dates and product names from the validated report model. Keep sales figures out of the inbox subject and preheader. No report-specific Sanity schema fields, CMS migration or editable email copy are needed.
5. Use a narrow published product image query in `src/sanity/lib/queries.ts` following `src/commerce/catalog.ts` for server reads. It only reads existing product fields and is optional. Run `npm run typegen` and include both generated files. Keep financial data and delivery state exclusively in Postgres. No reports or email addresses belong in the public storefront response.
6. A photo is optional. Only use a published image matched to the winning product ID. Use an empty alt for a redundant decorative photo and collapse the photo column when absent, tied or unmatched. Never substitute the sample Instagram photo for a different bake. In production use absolute HTTPS image URLs and the existing `/images/brand/email-wordmark.png`. All meaning must survive blocked images.
7. Use a fluid 620 px table layout with inline styles, semantic data headers, legible text, light/dark contrast checks and no JavaScript, forms or tracking pixels. The HTML file is a browser design reference. Recreate it with email-safe markup. Include all numbers, dates and qualifications in plain text. Keep HTML comfortably below 100 KB. No customer names, emails, addresses, order links, receipts, signed URLs or pickup directions.

## 4. Schedule and deliver once

Add this entry **inside the existing `schedules` object** in `vercel.json`. Keep `fluid: true` and the daily 9 a.m. pickup job unchanged. A static schedule can become active on deployment. The application-level send flag defaults to enabled for the approved Production rollout. Use an explicit false override for a disabled deployment.

```json
{
  "monthly-owner-report": {
    "schedule": "0 8 1 * *",
    "timezone": "America/Los_Angeles",
    "path": "/api/cron/monthly-owner-report",
    "requestMethod": "GET"
  }
}
```

- Add `src/app/api/cron/monthly-owner-report/route.ts` and `src/reporting/cron.ts`. Mirror `src/commerce/pickup-reminder-cron.ts` and its Node route. Require an exact, timing-safe bearer check against a private `CRON_SECRET` of at least 32 characters **before all data access**. Return private, no-store responses. Reject unsupported methods, including an implicit HEAD invocation that could otherwise trigger GET. Never accept a month or recipient from the HTTP request.
- Require `VERCEL_ENV=production`, a verified production storefront origin, a live reporting reader and enabled monthly delivery (`MONTHLY_OWNER_REPORT_ENABLED` defaults to `true`). Admit scheduled runs only on the first at or after 8 a.m. Pacific, starting January 1, 2027. Resolve the previous month once. Ignore early or out-of-window calls and flag missed occurrences for private recovery. Use a 240-second work budget within the existing 300-second function pattern. Treat 8 a.m. as the target. Vercel can deliver later.
- In `src/db/schema.ts`, add a separate `monthly_owner_reports` table. Use a UUID primary key, required first-of-month date with a unique constraint, state, schema version, aggregate JSON, frozen email payload, first provider-attempt timestamp, attempt count, lease ID/expiry, provider ID, accepted timestamp, sanitized failure code and timestamps. Require provider ID and timestamp for accepted state. Validate stored JSON on read. Generate an additive Drizzle migration with `npm run db:generate`. No order or reminder table changes.
- In `src/reporting/delivery.ts`, atomically insert or lock the month, skip accepted rows and valid leases, and claim a time-limited lease. A conflicting worker must exit without sending. Use a lease longer than the work budget or renew it. Keep all provider calls and rendering outside transactions. Recheck lease ownership on every write. An expired worker cannot overwrite a later result.
- Calculate and validate the report, render once, then persist the immutable aggregate, subject, sender, recipient, HTML, text and first-attempt time before contacting Resend. Reuse `EmailPayload`, `emailPayloadInput` and `sendTransactionalEmail` from `src/commerce/email-types.ts` and `src/commerce/email.tsx`. Set the exact approved mailbox as recipient and use the verified sender and approved reply-to. Reuse `ORDER_NOTIFICATION_EMAIL` only when it exactly matches the approved mailbox.
- Use one stable Resend idempotency key, e.g. `salted-owner-month/2026-12`, on every attempt. Within the safe retry window, reuse the **identical saved payload** even after template changes, product edits or late Google data. Recheck the recipient allowlist on retries. Mark accepted only after a valid provider response. Acceptance and inbox delivery are separate outcomes.
- For a known pre-send failure, release the lease for safe rebuild. For an ambiguous provider timeout, retry the same key and payload only within 23 hours of first attempt. Thereafter require manual review in Resend before any action. Never automatically reset a sent or ambiguous row. Do not rely on HTTP scheduler retries.
- Return only generic status/counts. Use 401 for invalid auth, 503 for incomplete or review-required runs and 200 for successful or explicitly skipped runs. Keep amounts, addresses, secrets, raw provider errors and rendered bodies out of logs. Configure an operator check for failed runs and a missing acceptance by 10 a.m. Pacific on the first. Use existing monitoring or a documented manual check, without adding another sending job.
- No public preview, arbitrary recipient, force-send endpoint or automatic backfill. Leave scheduled reconciliation, payment recovery, rate-limit cleanup, customer notifications and marketing preferences untouched.

### Server configuration

| Name | Purpose |
| --- | --- |
| `MONTHLY_OWNER_REPORT_ENABLED` | Defaults to true. Set false to pause delivery. Production restrictions still apply. |
| `ORDER_NOTIFICATION_EMAIL` (existing) | Require the single approved address. Reject missing values, lists, alternate recipients and header injection. |
| `ADMIN_STRIPE_READ_KEY` (existing), `STRIPE_REPORTING_ACCOUNT_ID` | Shared restricted reporting reader and expected account. Sandbox only outside authorized production. Never mutate Stripe. |
| `REPORTING_FIRST_FULL_MONTH` | Defaults to 2026-12, the first complete month of online trading. The January 1 report omits a November comparison. |
| `OWNER_REPORT_GA4_ENABLED`, `ADMIN_GA4_PROPERTY_ID`, `ADMIN_GA4_SERVICE_ACCOUNT_JSON` | Enabled by default using existing GA4 reporting credentials and numeric property ID. |
| `OWNER_REPORT_GSC_ENABLED`, `ADMIN_GSC_PROPERTY`, `ADMIN_GSC_SERVICE_ACCOUNT_JSON` | Enabled by default using existing Search Console credentials and verified property identifier. |
| Existing configuration | Reuse `DATABASE_URL`, protected Google credentials if enabled, Sanity read settings, `CRON_SECRET`, `EMAIL_FROM`, `RESEND_API_KEY` and the approved site origin. No new public secrets. |

### Private commands to implement

| Command | Expected result |
| --- | --- |
| `npm run email:preview` | Extend `scripts/preview-order-email.tsx` to render sample HTML and text into the existing temporary preview folder. Offline fixtures only. |
| `npm run report:monthly -- --month 2026-12 --dry-run` | Validate a closed period, read the configured sources and render privately outside the repository. No email, outbox claim or production mutation. Default to dry-run. |
| `npm run report:monthly -- --month 2026-12 --recover` | Authorized operator only. Recover one eligible missed or failed month, gated by live configuration, stored state, lease, review window and recipient allowlist. No bypass for accepted sends. |

Require a strict month format and reject future, incomplete and pre-December-2026 periods for delivery. Test simulation belongs in injected fixtures. Never expose a clock override in the hosted route. Create private previews with restrictive file permissions, and keep any live artifacts out of git.

## 5. Verify, then activate separately

**Reference fixture.** Set the clock to January 1, 2027 at 8 a.m. Pacific. Use 70 paid orders, 140 units, $2,240 charged, $56 refunded and $1,950 prior net sales. Expect $2,184 net, $32 average and an increase of $234 or 12%. Product counts of 56, 42, 24 and 18 yield 40%, 30%, 17% and 13%. The winner includes 34 squares. Sample GA4 covers Dec 1–29 with 840 sessions and 168 add-to-bag events. Search Console covers Dec 1–28 with 2,400 impressions and 96 clicks.

**Synthetic pickup example.** Assign the 70 paid orders to Dec 4 (10), Dec 11 (18), Dec 15 (26) and Dec 24 (16). Both email formats should convey the following.

> **4 December pickup dates**
>
> Tuesday, Dec 15 was the busiest.
>
> Customers chose that date for **26 of 70 paid orders (37%)**.

| Test area | Acceptance criteria |
| --- | --- |
| Dates | December rollover, February including leap years, both DST changes, exact boundaries, a January pickup paid in December, early and delayed runs. |
| Pickups | Verify one order per date assignment even with multiple lines or refunds. Cover extra dates, later calendar edits, unused dates, zero-dollar checkouts, cross-month payments, missing date records, no bookings, one date and ties. Check weekday, count, denominator, rounded share and chronological tie order in HTML and text. |
| Money | Multi-item and multi-size orders, discounted and fully discounted baskets, fulfilled and later-refunded payments, partial and multiple refunds, cross-month refunds, failed refund reversals, negative totals, empty month, unrelated activity, mode mismatches, pagination and interrupted reads. |
| Products and channels | Changed names and retired products, joint winners, zero denominators, absent and incomplete prior month, missing image, escaped text, no CMS copy dependency, missing credentials, source timeouts, uncertain coverage and one or both Google sections omitted. |
| Delivery | Unauthorized GET and HEAD, disabled flag, Preview, wrong origin or recipient, concurrent workers, crash before send, lost provider response, lease takeover, frozen payload reuse, expired ambiguity, duplicate invocation after acceptance. No sensitive response or log contents. |
| Regression | `tests/pickup-reminders.test.ts` currently asserts equality of the entire schedule map. Assert each named job’s complete settings and the exact two-key set. Retain the existing Fluid and no-legacy-crons checks. Verify other commerce behavior is unchanged. |

1. **Build locally.** Add unit tests under `tests/*.test.ts` and isolated concurrency tests under `tests/*.integration.ts`. Use Node 24, npm and the existing lockfile. Use a dedicated `TEST_DATABASE_URL`, run `npm run db:migrate-test` and `npm run test:integration`, then `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run email:preview` and `git diff --check`. Test the optional Google paths with mocked data. Simulate sends by default.
2. **Review before December 31.** Confirm recipient, Pacific send hour, posted-sales definition and December as the first complete trading month. Check both rendered formats, images off, long names, negative currency and 320–620 px widths. With separate authorization, use a controlled test inbox for Gmail, Apple Mail and Outlook. Review a closed period or test fixtures against matching Stripe activity, Postgres quantities and Google reports. Never send a live test to Angela.
3. **Activate only on explicit approval.** Confirm the intended production project, account and domain. Apply the tested migration using the direct database URL, review the email preview, configure private credentials and verify the reporting sources. Deploy with explicit authorization before January 1. Delivery defaults to enabled. For a disabled review deployment, set the monthly flag explicitly to false and remove that override in the approved active rollout. Verify both schedules, protected route and production configuration. Set an optional channel flag to false if a source needs to be paused.
4. **January 1 check.** Confirm the December row, one Resend acceptance and delivery status. Compare the headline and refunds against matching Stripe activity for the exact Pacific window. Group those paid orders by their saved Postgres pickup dates and verify the date count, busiest dates, order counts and shares. If a job is missing or incomplete, inspect delivery state and provider history before private recovery. Never send a second report solely to refresh Google numbers.
5. **Pause or roll back.** Disable only the monthly schedule in Vercel and switch off its application flag. Check in-flight work. Keep delivery history for deduplication, leave pickup reminders active and document any unresolved acceptance or bounce. If launch misses January 1, recover December explicitly once after approval.

### Provider references

- [Vercel schedule timing, environments and duplicate runs](https://vercel.com/docs/schedules/concepts)
- [Resend idempotency and 24-hour retention](https://resend.com/docs/dashboard/emails/idempotency-keys)
- [Stripe balance transaction list](https://docs.stripe.com/api/balance_transactions/list), [transaction types](https://docs.stripe.com/reports/balance-transaction-types) and [reporting categories](https://docs.stripe.com/reports/reporting-categories)
- [GA4 Data API](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runReport) and [data freshness](https://support.google.com/analytics/answer/11198161?hl=en)
- [Search Console query and incomplete date metadata](https://developers.google.com/webmaster-tools/v1/searchanalytics/query)
