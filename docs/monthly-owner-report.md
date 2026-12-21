# Monthly bakery report operations

The private monthly job targets 8 a.m. Pacific on the first, including holidays, starting January 1, 2027. Delivery and both Google readers default to enabled. A new static schedule may start invoking the route on deployment. For a disabled rollout, explicitly set `MONTHLY_OWNER_REPORT_ENABLED=false` in Production. The report requires a Production storefront, valid credentials and the approved recipient.

## What the figures mean

Version 1 counts the signed **amount** of each [Stripe balance posting](https://docs.stripe.com/reports/reporting-categories) created in the previous Pacific calendar month, including pending settlement. December 2026 runs from December 1 at 08:00 UTC inclusive to January 1 at 08:00 UTC exclusive. November starts at 07:00 UTC. Reconcile by posting time, before Stripe fees. Ignore payout dates, reconciliation times and bank deposits.

Only captured, positive, verified storefront payments count as orders. The job matches PaymentIntents to paid attempts and saved orders, verifies the Checkout Session including the discount and checks the original lines. A later refund, cancellation or fulfillment preserves the sale. Refund debits reduce the month they posted in and failed-refund credits add funds back then. A verified empty month still sends. A month with only refunds can be negative. Incomplete or contradictory financial records stop delivery. Resolve discrepancies separately through existing commerce operations. This worker never repairs orders.

The average uses payments before refunds. Product mix uses original units across sizes. Each paid order contributes one saved Pacific pickup date. Only dates inside the sales month compete for busiest, with all ties listed. The denominator includes all paid orders, even those scheduled in another month. Reconcile inside plus outside to paid orders. No collection, conversion or profit is inferred. Review version 1 before introducing tax, tips, shipping, multiple currencies or other payment flows.

## Vercel environment variables

Add only `STRIPE_REPORTING_ACCOUNT_ID` to Production with the expected live Stripe account ID (`acct_…`).

These optional overrides have built-in defaults. They can be omitted for the approved rollout.

| Variable | Default | Override |
| --- | --- | --- |
| `MONTHLY_OWNER_REPORT_ENABLED` | `true` | `false` pauses delivery |
| `REPORTING_FIRST_FULL_MONTH` | `2026-12` | Verified first complete trading month in YYYY-MM |
| `OWNER_REPORT_GA4_ENABLED` | `true` | `false` omits GA4 |
| `OWNER_REPORT_GSC_ENABLED` | `true` | `false` omits Search Console |

Reuse these existing settings. If any are missing in the intended Vercel Production environment, add them there.

| Variable | Required value or purpose |
| --- | --- |
| `ORDER_NOTIFICATION_EMAIL`, `EMAIL_FROM` | Both must equal `feedme@saltedfocaccia.com` |
| `ADMIN_STRIPE_READ_KEY` | Live restricted read key for Stripe reporting, with access to account, balance, balance transactions, charges, refunds, PaymentIntents and Checkout Sessions |
| `RESEND_API_KEY` | Existing sender credentials |
| `CRON_SECRET` | Existing private secret of at least 32 characters |
| `DATABASE_URL` | Existing production pooled database connection |
| `NEXT_PUBLIC_SANITY_PROJECT_ID`, `NEXT_PUBLIC_SANITY_DATASET`, `NEXT_PUBLIC_SANITY_API_VERSION`, `SANITY_API_READ_TOKEN` (or `SANITY_API_TOKEN`) | Existing published catalog configuration used only for the optional product photo |
| `NEXT_PUBLIC_SITE_URL` | `https://saltedfocaccia.com` |
| `ADMIN_GA4_PROPERTY_ID`, `ADMIN_GA4_SERVICE_ACCOUNT_JSON` | Existing GA4 reporting settings, required when GA4 is enabled |
| `ADMIN_GSC_PROPERTY`, `ADMIN_GSC_SERVICE_ACCOUNT_JSON` | Existing Search Console reporting settings, required when Search Console is enabled |

Vercel supplies `VERCEL_ENV`. Operator commands use the existing `DATABASE_URL_UNPOOLED` for the production migration and `TEST_DATABASE_URL` for isolated QA. The monthly report requires no Sanity write token or CMS migration.

## Prepare privately

1. Use Node 24 and npm. Run `npm run email:preview` offline. Inspect `monthly-owner-report.html` and `monthly-owner-report.txt` in `/tmp/salted-email-preview`. [Desktop](monthly-owner-email.png) and [mobile](monthly-owner-email-mobile.png) proofs use synthetic figures and a placement photo. Check 320–620 px, long names, dark mode and images off. Only with separate authorization, verify Gmail, Apple Mail and Outlook using a controlled inbox outside this worker. Never send a live test to the owner.
2. Use a dedicated isolated `TEST_DATABASE_URL` separate from `DATABASE_URL`. Run `npm run db:migrate-test`, `npm run test:integration`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` and `git diff --check`. Provider tests are simulated. Verify the intended production project, branch, domain and account before any change. Only after approval, apply `0010_monthly_owner_reports.sql` with `npm run db:migrate` using the direct `DATABASE_URL_UNPOOLED`. Runtime uses pooled `DATABASE_URL`. Restrict report and payload access to operators.
3. Review the synthetic email preview in both formats. The private report's subject, preheader, headings and narrative wording are built into the React Email template. The reporting pipeline fills in the month, verified totals, pickup dates, saved product snapshots and analytics. It can render and deliver without CMS copy or any manual CMS edits. The only Sanity read is optional and uses an existing published product image when the sole bestseller has a unique match. If the catalog is unavailable or the image is missing, the report omits the photo.
4. Confirm the recipient, Pacific target and posting convention with the owner before December 31. December 2026 is the first complete trading month. The January 1 report omits the November comparison, and subsequent reports can compare against December or later months. A matching verified snapshot is preferred. An unavailable baseline omits the comparison. The synthetic preview includes a fictional comparison to illustrate the layout.
5. Reuse the dashboard's restricted `ADMIN_STRIPE_READ_KEY` and set the expected `STRIPE_REPORTING_ACCOUNT_ID`. Verify that the reporting key has read access in a sandbox to the account, balance, balance transactions, charges, refunds, PaymentIntents and Checkout Sessions. Grant no write permissions. Outside approved production use a sandbox reader and matching isolated sandbox orders only. Compare a closed-period dry run against the corresponding Stripe postings and saved line and pickup counts. Never log raw responses.
6. In the approved production project only, verify `VERCEL_ENV=production`, build-time `NEXT_PUBLIC_SITE_URL=https://saltedfocaccia.com`, a live restricted reporting key, the verified Resend domain, `RESEND_API_KEY`, and a private random `CRON_SECRET` of at least 32 characters. Both `EMAIL_FROM` and `ORDER_NOTIFICATION_EMAIL` must equal `feedme@saltedfocaccia.com`. Reply-to is fixed to that address. Disable provider tracking. For an approved active rollout, omit `MONTHLY_OWNER_REPORT_ENABLED` or set it to `true`. Set it explicitly to `false` if deploying for a disabled review.
7. Check both entries in Vercel Schedules, the 300-second Fluid function, unauthorized GET (401) and HEAD (405). See [deployment](deployment.md). An approved production deployment with the completed configuration enables the report by default. For a disabled review deployment, verify authenticated GET (200, skipped) and remove the explicit false override in the approved active rollout before January 1. The scheduler can arrive late on the first. There is no automatic backfill.

### Optional Google sources

Both readers are enabled by default. Verify each dashboard configuration before the rollout. Use an explicit false override if a source needs to be paused. Reuse the dashboard's separate service accounts for GA4 and Search Console. Each JSON credential uses the existing `client_email` and `private_key` fields. Protect the JSON server-side. The server exchanges signed assertions for short-lived tokens with the corresponding read-only scope. Both sources share a 12-second budget.

- For GA4 (enabled by default), enable Analytics Data API and reuse numeric `ADMIN_GA4_PROPERTY_ID` and `ADMIN_GA4_SERVICE_ACCOUNT_JSON` with GA4 Viewer access. Verify [property timezone and coverage](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/ResponseMetaData), traffic settings and internal traffic exclusions. Compare sessions and add_to_cart counts filtered to the exact apex host. Data ends three Pacific calendar days before the run or at month end, whichever is earlier. It can change later.
- For Search Console (enabled by default), enable Search Console API and reuse `ADMIN_GSC_SERVICE_ACCOUNT_JSON` with access to the verified property and `ADMIN_GSC_PROPERTY` set to the verified `https://saltedfocaccia.com/` or `sc-domain:saltedfocaccia.com`. Confirm the intended scope. Compare web clicks and impressions through the last supported date before [incomplete data](https://developers.google.com/webmaster-tools/v1/searchanalytics/query). Missing daily rows do not establish zero traffic.

An unavailable channel disappears. Never send another copy just to update these metrics.

## First-of-month check and recovery

Assign the on-duty operator to check Vercel failures at run time and verify acceptance **by 10 a.m. Pacific on the first**, starting January 1. Inspect status only in private Postgres, substituting the expected first day of the report month.

```sql
SELECT state, attempts, first_attempt_at, lease_until, accepted_at, failure_code
FROM monthly_owner_reports WHERE month = DATE '2026-12-01';
```

Count a missing row, failed invocation, expired lease or absent acceptance as an incident. Inspect the Vercel run and Resend history for `salted-owner-month/2026-12`. Escalate unresolved results to the operator responsible for commerce. Confirm exactly one provider acceptance and separately check delivery or bounce. Reconcile the December figures and pickup distribution using the definition above.

- `npm run report:monthly -- --month 2026-12 --dry-run` reads configured sources only for a closed eligible month. Dry run is the default. It writes private files outside the repository, creates no claim and sends nothing. Delete sensitive output after review. Use `email:preview` for offline fixtures.
- A `build` failure before a provider attempt can be rebuilt after correcting the source or subject. Wait for any six-minute lease to expire. The work budget is 240 seconds. A skipped call can also mean another worker is active.
- Only an authorized production operator may run `npm run report:monthly -- --month 2026-12 --recover`. This can send one eligible month, including a missed launch. It requires the same production and recipient gates and cannot force a duplicate. Never depend on scheduler retries.
- For an `unknown` result, verify provider history first. Retries within 23 hours of the first attempt use the identical frozen email and key within [Resend’s retention window](https://resend.com/docs/dashboard/emails/idempotency-keys). At 23 hours, or on invalid saved data, stop for manual review. Never reset an ambiguous or accepted row. If acceptance is confirmed, have an authorized operator reconcile the provider ID and timestamp under change control. If absent, document definitive evidence and seek explicit recovery approval. A bounce is a separate incident.
- To pause, disable only `monthly-owner-report` in Schedules and redeploy with `MONTHLY_OWNER_REPORT_ENABLED=false`. Check in-flight work, record unresolved incidents, retain the table and delivery history, and leave pickup reminders running.
