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

The Operations tables were applied to the existing Inventory Management project as migration `operations_v1_additive_tables` on January 1, 2027, after explicit owner approval. Supabase staging branches are unavailable on the current plan, so the exact migration was tested in a disposable PostgreSQL 17.5 instance (PGlite 0.3.14), using a minimal mirror of the relevant live schema, membership policy and household lookup function, with synthetic identities. Tests covered own-household writes, cross-household read/update denial, foreign-key isolation, duplicate-order rejection, anonymous denial and empty claims. This is a local SQL isolation test; it does not replicate the entire Supabase Auth or Data API service.

After application, live metadata confirmed all four tables exist with RLS, authenticated household-specific policies and no anonymous SELECT or INSERT grants. Recipe and inventory counts remained 9 and 99 respectively; Operations order count was 0. The existing recipe and inventory tables were not modified by the migration. Real sign-in, Data API access and first Shopify import still need end-to-end verification. Keep all further development on the preview branch until that verification is complete.


## Shopify configuration

The preview's Shopify endpoint is owner-authenticated and server-side only. For a merchant-owned app created in the Shopify Dev Dashboard, install it in the merchant's store with only read access to orders and product metadata (`read_orders`, `read_products`). Configure the preview branch's Vercel environment with:

- `SHOPIFY_SHOP_DOMAIN`: `thejoeskitchen.myshopify.com` (verified through Shopify).
- `SHOPIFY_API_VERSION`: `2026-10` (supported stable version).
- `SHOPIFY_CLIENT_ID` and `SHOPIFY_CLIENT_SECRET`: credentials from the installed merchant-owned app. Enter them in Vercel, not Git, client JavaScript, or chat.

The domain and version have been set for the Operations preview branch. The two app credentials still need to be added. The endpoint exchanges the credentials for a short-lived Shopify token on the server and caches it until five minutes before expiry; existing `SHOPIFY_ADMIN_ACCESS_TOKEN` is supported for legacy installed apps. Shopify's ChatGPT connector is a separate authorization and cannot be reused as a runtime credential. No customer contact information is requested. See [Shopify client credentials grant](https://shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant) and [Dev Dashboard app creation](https://shopify.dev/docs/apps/build/dev-dashboard/create-apps-using-dev-dashboard).

Catalog and recent order records were checked read-only through the connected store. Existing meal-prep/catering types and tags are used directly. Verified non-food service fee lines and stamp-card tokens are excluded, while event dishes and reward food remain reviewable. Custom untyped menu items may be classified by the operator; their classification persists through sync as long as the source group remains unclassified. If a source group is later reclassified in Shopify, its new source group is reviewed under normal source rules. The default order view shows actionable orders, with history available via All orders.

The API performs a manual refresh, not a scheduled synchronization. Future work should add verified idempotent webhooks, source reconciliation outside the import window and a review workflow for partial fulfillment; use a transaction/queue for full reliability of large sync operations. This implementation uses sequential, retryable per-order upserts and does not guarantee an atomic batch.


## Verification

Run `node --test tests/operations.test.mjs tests/operations-api.test.cjs`. These cover planning, timezone, eligibility, scaling and representative API authorization/configuration cases. The existing UI is intentionally kept separate at `/` during development. Before merging, review the preview, test real login and Data API access, configure Shopify, validate imported order dates, review the first recipe links and verify notification previews. The local PostgreSQL 17 tenant-isolation tests have passed. Never enable automatic notifications without an explicit approval and idempotency policy.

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

### Level 2 customer access

Bulk imports still exclude personal contact data. For Shopify orders, kitchen owners can reveal order-specific recipient name, order email, contact phone and delivery address in Orders or Fulfillment. The endpoint verifies the session, owner membership in the verified Joe’s Kitchen household, and the order's local household-scoped record before querying Shopify. Details are not written to Operations storage, local storage or logs; they are retrieved on demand with no-store responses. The recipient name comes from the shipping address, not an unrelated billing address. Missing or redacted fields are not inferred. No messages are sent and no Shopify records are changed. Live permission validation requires an authenticated owner to open a real order's details; passing mocked tests does not prove grant availability.

### January recipe guide integration

Guide quantities are held in household-scoped existing recipe-version and ingredient records as draft snapshots; no proprietary ingredients or guide notes are embedded in the repository or static frontend. The Production screen matches the exact meal prep product title and variant (blank variant means Regular), shows draft quantities, and expands source notes and measurement exceptions on demand. Wraps scale in wraps per plate; non-linear batch references remain at the recorded batch size; unresolved versions have no scaled preview. Catering tray amounts are not inferred. The original current-version pointers, recipe status, inventory and Shopify orders are not changed. No draft contributes to the purchasing list without an approved published recipe and explicit link. The source guide remains available in its original uploaded file; reusable base recipes, spice kits and prep dependencies need a separate approval and implementation step.

### Shared prep and stock planning

Seven reusable draft components have been added in the existing private recipe database. The component planner aggregates exact matched meal-prep demand across guide variants, separates uncertain/nonlinear Jollof batch demand, and keeps optional spice jar scoop requirements distinct from individual spices. Prepared and raw stock checks use the existing household-scoped `operations_stock_checks` table with separate stable component/unit keys for each plan date; Production and Shopping share the same check for the same date. Existing inventory package counts are visible as references only; they are not converted or deducted. The raw goat and fresh spinach conversions come from the private guide, and broth is shown as a whole-reference-batch option. Tripe conversion and goat stock yield remain unknown. No catering tray yield is assumed, no recipe is automatically published, and no draft component is exported as a final shopping quantity. The original recipe guide remains the authority for source notes and unresolved choices.

### Order-driven preparation schedule

Home shows up to three pending actions for the selected meal-prep delivery cycle (or the next pending day). Production offers an expandable plan grouped around Thursday cutoff, Friday review and shopping, Sunday prep and Monday cooking/packing. Only confirmed, eligible meal-prep orders for the selected date drive the checklist; catering remains separate. Recipe and stock actions resolve from existing data, while manual checkmarks are saved in the existing household-scoped operations_tasks table under schedule-specific keys. Material changes to the relevant roster, dish demand or component shortage reopen associated manual tasks. Previous checklist records are retained. The schedule is advisory: it does not approve recipes, infer storage or cooking durations, change fulfillment status, send messages, or require a database migration.

### Inventory-aware purchasing

Shopping reads the existing inventory's preferred stores, par targets, recorded quantity, count source, last verification and storage location; it does not maintain a second inventory database. Confirmed ingredient shortages are grouped by preferred store, unchecked requirements are separated, and copying a complete shopping list preserves store headings. A linked recorded quantity can be confirmed with one tap only when both units are exactly the same physical measurement unit; package/count units, conversions and name-only matches are never deducted automatically. Confirmations remain date-scoped Operations stock checks. The collapsed pantry/supply section shows recorded below-par candidates separately, with count provenance and warnings about overlap with order demand; it is not combined with the final shopping list. Refresh reloads existing inventory references without overwriting plan-specific checks. Draft component amounts remain separate. No inventory adjustments, purchase logs, prices, par levels or existing shopping sessions are modified.

### Single-workspace stock and demand planning

Shopping now has a Stock subview with searchable existing inventory, a needs-check filter (below par, not physically counted, or a physical count older than seven days), and an expandable per-item physical count. An explicit save invokes the existing household-scoped `apply_inventory_adjustment` RPC in absolute physical-count mode, which creates the original inventory transaction and updates the original inventory record; no duplicate database is introduced. No test writes were made against the user's inventory. The app reloads existing stock after a successful RPC receipt. An inventory physical count newer than an approved ingredient's plan-specific stock check makes that check pending again, while separate prepared component checks remain independent. A matching measurement unit can be confirmed without retyping from Shopping. Package counts are not treated as usable recipe quantities.

The collapsed Plan ahead section uses imported paid/fulfilled Shopify meal prep orders and explicitly completed eligible meals in the last eight delivery cycles, shows observed weeks and recurring dish portions per observed week, and excludes cancelled, refunded, future, catering and unresolved orders. Missing weeks are unknown, not zero; this is descriptive demand, not an automated forecast. No par target, purchase, inventory deduction or recipe is changed by the demand view. Advanced receipt processing, inventory settings, recipe authoring and historical backfill remain future integration work. The older app remains available during transition but the routine count workflow is now within Operations.

### Mobile receipt capture

Shopping exposes one Scan receipt action; a dedicated capture screen uses the phone camera or photo picker. It reuses the legacy authenticated `/api/receipt-ocr` endpoint, household-prefixed private receipts bucket, original shopping sessions, receipt drafts, learned aliases and transactional `confirm_receipt_review` RPC. An existing active run is reused, or one is created only when scanning; runs are not closed automatically. Exact name and store alias suggestions do not approve a line. The single-item review requires explicit confirmation of the inventory item, package count and per-package price, or skip. Final confirmation requires reviewed decisions, a store and purchase date; the existing function writes inventory and purchase log atomically. No saved prices are changed. Existing draft progress is persisted per item; image hashes detect exact repeated scans among recent receipts but not different photos of the same paper. New-item creation, session completion and manual receipt entry are not implemented in this first mobile workflow. Demo uses fixture OCR and does not call any live API. No live OCR or inventory confirmation has been performed during testing.

### Kitchen voice foundation and recipe library

Production has a searchable recipe library backed by existing current versions and explicitly labeled guide draft variants. Published recipe quantities can be previewed at a selected recorded yield; guide linear variants use the guide's portion factor, while reference batches and unresolved variants are not automatically scaled. Steps are read in process and step order, with a focused single-step cooking guide and browser speech playback. Original recipe versions, publication state and ingredient quantities remain unchanged. Full recipe editing/creation, persistent cooking sessions and timers are separate future work.

The app-wide microphone utility opens a focused Ask your kitchen screen. It uses opt-in browser speech recognition and optional browser speech synthesis; typed commands remain available when microphone permissions or browser support are missing. Direct commands are parsed locally first, supporting today's tasks, Monday shopping, recorded stock, recipe lookup/scaling and explicit-unit physical count proposals. Ambiguous names are presented for selection, quantities are neither inferred nor converted, and draft/unknown recipe amounts are not treated as approved. Unsupported commands are handled locally without execution. External cloud AI interpretation is deliberately not enabled pending explicit authorization to transmit operator transcripts to the configured provider. No transcript or recipe contents are sent to a separate model by Operations. The user must explicitly confirm an inventory count; the existing audited inventory RPC handles the actual update. No customer communications or changes to order status are available through voice.

This is a push-to-talk voice foundation, not continuous real-time conversational audio. Browser speech support and microphone permissions vary; the browser may use an external recognition/synthesis service. Voice input, device audio need authenticated iPhone testing. The preview has no new database schema. No live business records were modified in automated tests.

### Non-AI workflow consolidation

Orders can capture and edit external meal prep or catering bookings, including explicit variants and quantities. Exact, unambiguous historic menu/variant keys in the same order type and unit are reused; unmatched items require a recipe link. Meal prep defaults to the next intake delivery date; catering requires an explicit date. Fulfillment includes both the selected Monday's meal prep and upcoming catering (14-day window plus overdue open commitments). Per-line packing checkboxes persist in existing Operations task rows, keyed by order, line identity, quantity and fulfillment date; changed line quantities and dates need new checks. Packing and fulfillment status remain separate actions, and Shopify/customer communications are not sent automatically.

Stock items can record purchase additions, usage or waste in their recorded unit, following explicit before/after review. The existing inventory adjustment RPC records the audited delta; this does not create a spend or receipt entry. Recipe library supports a new measured recipe draft, single-ingredient and cooking-step revisions for eligible existing versions, and a separate publication confirmation using the existing versioned Operations recipe persistence. The legacy technical draft metadata is reused; these screens do not invoke a model. Reference guide snapshots are not silently converted or overwritten. No new tables, migrations or cross-household data sharing are required. All edits were exercised against demo fixtures only; live account behavior needs operator testing.
