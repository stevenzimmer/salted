# Salted Focaccia engineering conventions

- Use strict TypeScript and the Next.js App Router. Prefer React Server Components; add Client Components only for interaction or browser APIs.
- Use Tailwind CSS, shared CSS design tokens, and shadcn accessible primitives. Preserve the editorial cream/copper/charcoal design, with restrained accent colors.
- Build mobile first. Target WCAG AA with semantic HTML, descriptive labels, keyboard controls, visible focus, adequate contrast, and reduced-motion support.
- Sanity is authoritative for editorial content; keep it separate from presentation and never reintroduce hard-coded production copy. Mark draft recipes, reviews, ingredients, allergens, policies, and business copy clearly. Never invent final dietary, safety, sourcing, or founder claims.
- Keep uncertain rules configurable. See `docs/open-decisions.md` before introducing business assumptions.
- Prices are integer US cents. Never derive prices from browser-provided amounts in future production flows.
- A pickup date belongs to an entire order, never a cart line. One order has exactly one pickup date. Separate pickup dates require separate orders.
- Check complete-cart availability against published active products/sizes, default-open future Fridays, published extra pickup dates, blackout dates, and Pacific cutoffs. Launch stock is uncapped; an explicit uncapped offering is distinct from a missing/unavailable offering.
- Phase 1 must not create real orders, payments, inventory reservations, messages, or special-order submissions.
- Sanity owns editorial content. Postgres owns transactional orders, inventory, reservations, and delivery state. Never use Sanity as transactional order storage.
- Verified Stripe webhook events and server-side reconciliation are authoritative for payment completion. A redirect or local confirmation is never proof of payment.
- Validate external inputs and stored browser data. Never expose secrets through `NEXT_PUBLIC_*`, client imports, logs, or committed environment files.
- Avoid unnecessary dependencies and broad Client Component boundaries. Use npm and retain the lockfile.
- Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` for substantial changes. Test cart and availability rules when they change.
- Phase 3 commerce defaults to Stripe Checkout. Use sandbox keys outside approved production. Draft Mode keeps the local preview flow. Do not deploy, activate live payments, alter live Stripe resources, or begin Phase 4 without an explicit request.
- Read `docs/deployment.md` before deployment work. Pushes to Vercel-connected branches can trigger deployments; require an explicit request to push or deploy.
- Keep `.vercel/` gitignored; its project configuration belongs to the local working directory.

## Sanity CMS conventions

- Model fixed editorial slots and curated singleton documents. Never introduce a generic page builder or reorderable page sections. Layout, page route patterns, fixed section CTA destinations, styling, and application behavior remain code-owned. Site navigation is the explicit exception: editors own separate header and footer lists with editable labels, links, and item order, with a maximum of seven items per menu. Storage + reheating is a regular sortable footer item.
- Use centralized `defineQuery` GROQ queries, `sanityFetch` from `defineLive`, and generated query types. Regenerate and commit `schema.json` and `sanity.types.ts` after schema/query changes.
- Preserve Visual Editing source mapping in displayed text. Use stega-aware `hasText`, `hasCopy`, `hasPortableTextContent`, `hasImage`, and item checks. Clean only for presence checks, structural comparisons, metadata, URLs, analytics, and accessible names.
- Visible CMS fields remain optional. Cleared text removes the element, empty optional sections remove their wrappers, and removed images leave no empty aspect box or hard-coded fallback. Keep accessible programmatic labels when visible form/control labels are cleared.
- Meaningful images require editable alt text; decorative images use empty alt. Annotate images with document ID, document type and exact field path through the supported Visual Editing API.
- Keep Studio in its separate root layout. Do not mount website `SanityLive` or `VisualEditing` there. Mount Visual Editing on website routes only in Draft Mode.
- Protect Draft Mode with `defineEnableDraftMode`; never add an arbitrary public enable route. Keep `SANITY_API_READ_TOKEN` and the `SANITY_API_TOKEN` compatibility alias server-only. Do not pass an Editor token as a browser token.
- Sanity must never own transactional orders, inventory, reservations, payments, or delivery state. Active product/size switches define the launch menu on every eligible pickup date; do not introduce mock stock as a storefront fallback.
- Seed data is a migration artifact only, never a frontend fallback. Preserve existing documents and editor drafts on reruns. Temporary QA drafts must be cleaned up without modifying editorial documents.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Phase 3 commerce conventions

- Read `docs/commerce-architecture.md`, `docs/inventory-lifecycle.md` and `docs/phase-3-open-decisions.md` before changing checkout or inventory.
- Launch uses active published products/sizes with no stock caps. Fridays open by default and editors publish extra pickup dates in Pickup Info. Blackouts override either source. The cutoff is 11:59 pm Pacific two calendar days before pickup. Do not reintroduce manual date opening, CMS weekly menus or planned allocations; see docs/manual-menu-launch.md.
- Size radios are disabled only when that variant's CMS active flag is false. Keep size selection/defaults independent of pickup-date availability; retain inactive sizes for disabled display but exclude them from cart acceptance and starting prices.
- Add-to-bag and cart quantity controls follow active products/sizes and the per-line quantity guard, not pickup availability or legacy stock. Customers can build a bag independently of pickup eligibility; the calendar and server checkout still require complete-cart availability and cutoff validation.
- Persist validated catalog price/name snapshots. Browser prices are review hints only; never a source for Stripe amounts.
- Create the selected pickup row lazily and lock its immutable details during new checkout creation and serialize guest retries. New attempts explicitly use inventory_mode=uncapped and create no holds. Preserve the inventory lifecycle of legacy reserved attempts, including deterministic inventory locks. Keep Stripe/network calls outside transactions; persist Session parameters and reuse idempotency keys.
- Never release holds by timestamp or navigation alone. Confirm Stripe expiration or definitive creation failure/absence; paid orders never release inventory.
- Payment recovery and expired request-bucket cleanup run only through private operator commands. Do not add scheduled jobs or public maintenance endpoints without an explicit request; verified webhooks handle normal payment notifications.
- Success redirects are read-only. Require the browser capability and verified local/Stripe paid state; never expose contact details or clear a different/newer cart.
- Use `npm run db:generate` and committed Drizzle migrations; test on an isolated branch before application. Direct migration URL and pooled application URL have separate roles.
- Run `npm run test:integration` with a separate TEST_DATABASE_URL when transactional logic changes. Synthetic Stripe envelopes do not prove real webhook delivery; report CLI/browser evidence separately.
- Keep operator CSVs and all credentials out of git. Never publish customer-data endpoints without proper authentication.
- Newsletter opt-in is optional and unchecked. Capture only against the current published CMS wording, persist its evidence on the checkout order, and preserve it under retries/webhooks. Historical opt-in is not current subscriber status; never restore an unsubscribe from an old order. This phase sends no marketing emails.
- `/unsubscribe` saves current preferences in `marketing_subscriptions`, separately from order evidence. Keep responses identical for known/unknown addresses, require explicit POST confirmation for signed links, and keep tokens/emails out of analytics and server logs. Future senders must check current status immediately before delivery. Late/duplicate payments cannot override a newer withdrawal; only a later affirmative checkout may resubscribe. See `docs/unsubscribe.md`.

## Phase 5 search conventions

- Build search metadata from published Sanity content with stega removed. Keep document titles and visible text optional where the CMS requires it. Add no hard-coded replacement for cleared visible copy.
- Keep the canonical origin `https://saltedfocaccia.com` independent of the deployment origin used by checkout. Indexing requires approval and `SEO_INDEXING_ENABLED=true` on the production apex. Staging, preview, Draft Mode and private routes remain nonindexable.
- Keep sitemap eligibility aligned with metadata, published route availability and CMS hide switches. Keep public crawler assets reachable. Preserve the production domain’s existing named crawler restrictions. Change model-training preferences only with explicit business approval.
- Structured data must reflect published facts and visible content. Keep private pickup addresses, checkout capabilities and customer details out of search and analytics. Derive product offers from current pickup availability and verified published prices. Use recipe markup only for reviewed, complete recipes.
- Review [SEO launch steps](docs/seo-launch-checklist.md) before any search activation. Run the SEO browser suite against a local production build when search behavior changes.
