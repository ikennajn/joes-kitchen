# Joe’s Kitchen OS — Operations V1 development branch

## Review in a preview deployment

Open `/operations/index.html?demo=1` to explore the approved layout with fictional data. Demo actions remain in memory; reload resets them. The existing `/` inventory and recipe app is unchanged. `/operations/index.html` requires the existing Supabase kitchen account and will not inject demonstration records into the database.

## What is implemented

- Pacific-time order-cycle calculation: Thursday 11:59 PM through the end of the minute closes the coming Monday's intake. Orders placed from Friday midnight onward default to the subsequent Monday. Overrides remain available. No storefront checkout rule changes.
- Shopify read-only importer: paid, unfulfilled, non-test records, separated at the line level into meal prep, catering and unclassified groups. Shopify source eligibility is distinct from operator confirmation; canceled/refunded/fulfilled/partially-fulfilled records do not silently count as demand. Catering dates require explicit review. No customer contact data is fetched. The order window is the most recent 59 days; older open orders need separate review. Requests with incomplete line pagination return an error instead of silently undercounting.
- Capture external bookings with multiple items, notes, event date and confirmation. Store only in household-scoped operations tables.
- Link ordered variants to existing published recipes and explicitly confirm the quantity of recipe yield units per purchased unit. Calculate requirements without assuming tray sizes or cross-unit conversions. Unmapped items make the purchasing list incomplete rather than inventing quantities.
- 14-day purchasing horizon combines confirmed commitments; current inventory counts are references, not automatically assumed to represent usable ingredient weights. Persist stock estimates for a plan date, and block shopping-list export if requirements or stock checks are incomplete.
- Kitchen task checklists, workflow status and message previews. No customer message delivery, actual Shopify fulfillment mutation, automatic stock depletion, calendar integration, or forecasting yet.

## Database readiness and rollout

The restored existing project was verified read-only for required table/column and recipe composite-key compatibility. The SQL in `operations/schema.sql` is a **candidate additive migration**, not an applied migration. Before deployment with real data, create a versioned migration from it using the Supabase CLI, test in a staging database that mirrors the existing schema, review household isolation and anonymous access, and verify migration/table grants. Do not run the candidate directly against production as a substitute for staging verification. No existing tables are modified or deleted. The four Operations tables have household-scoped RLS and authenticated grants, based on the existing `current_household_id()` boundary. The proposed schema needs live migration and security tests before production activation.

## Shopify configuration

The preview's Shopify endpoint is owner-authenticated and server-side only. The deployment needs a merchant-authorized Admin API token with `read_orders`, the canonical `*.myshopify.com` domain, and a supported Admin API version configured as `SHOPIFY_ADMIN_ACCESS_TOKEN`, `SHOPIFY_SHOP_DOMAIN`, and `SHOPIFY_API_VERSION`. Set secrets in the hosting provider's environment settings, not Git, browser JavaScript, or chat. Configure preview scope first. The connected ChatGPT Shopify authorization is not an application runtime token. No credentials have been configured by this change. The API performs a manual refresh, not a scheduled synchronization. Future work should add verified idempotent webhooks, source reconciliation outside the import window and a review workflow for partial fulfillment; use a transaction/queue for full reliability of large sync operations. This implementation uses sequential, retryable per-order upserts and does not guarantee an atomic batch.

## Verification

Run `node --test tests/operations.test.mjs tests/operations-api.test.cjs`. These cover planning, timezone, eligibility, scaling and representative API authorization/configuration cases. The existing UI is intentionally kept separate at `/` during development. Before merging, review the preview, test login against staging, perform tenant-isolation tests, test the migration in staging, configure Shopify, validate imported order dates, review the first recipe links and verify notification previews. Never enable automatic notifications without an explicit approval and idempotency policy.

## Product design contract — progressive disclosure

Joe’s Kitchen Operations should feel like a personal productivity app, not a dense administration dashboard.

- Preserve the approved dark palette, serif page headings, compact navigation and mobile bottom tab bar. Do not introduce alternate accent colors or crowded navigation.
- Show the outcome or next action before configuration. Keep the home view centered on the next delivery, exceptions requiring attention and upcoming bookings.
- Use compact, scannable summaries. Open one order's details or fulfillment controls on demand; show the actual order lines inside the disclosure, not in every list row.
- Capture the minimum information for a new booking. Hide optional notes and channel information until needed; reveal menu capture when a booking is confirmed.
- Make recipe mapping an exception workflow, not a recurring data-entry requirement. Show the missing links and reveal the selected mapping form on demand.
- Lead the shopping view with what to purchase and what still needs checking. Group covered items into a collapsed section, reveal inventory references and editable stock quantities per ingredient.
- Never hide incomplete calculations, errors, missing required information, or the fact that customer messages have not been sent. Summarize these in plain language near the action they affect.
- Reuse the existing business data and saved defaults. Only request information that cannot be calculated or retrieved reliably.
- Ship smaller, usable steps. Do not add metrics, charts, settings, or a new tab just because the data is available.

Test demo-mode disclosure rendering with `node --test tests/operations-ui.test.mjs`; verify actual appearance and interaction on a phone and desktop separately before release.
