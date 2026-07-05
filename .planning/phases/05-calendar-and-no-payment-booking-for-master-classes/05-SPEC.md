# Phase 05: Calendar and No-Payment Booking for Master Classes — Specification

**Created:** 2026-07-05
**Ambiguity score:** 0.14 (gate: ≤ 0.20)
**Requirements:** 10 locked

## Goal

Add a public, mobile-first **month-calendar booking page** (linked from Daria's Instagram bio) where a visitor picks a dated master class, sees its time and short details, and reserves 1+ seats **without payment** by giving a name and one contact (WhatsApp or Instagram) — backed by a Supabase database that atomically prevents overbooking, a custom admin page for Daria to manage events and seats, and a Telegram alert to Daria on each booking. The Astro site remains **fully static** (no SSR adapter).

## Background

The site (`wife-website`, Astro 6 + Tailwind 4, deployed to `floralabeducation.com.ua`) is currently **100% static** with **no backend, no database, and nothing booking-related** — phases 01–04 delivered the marketing site (home + three master-class pages). There is no `/calendar` route, no Supabase dependency, no admin. Existing dynamic behavior is limited to client-side GA4/Clarity analytics.

A 13-agent build-vs-buy research pass (this session; report artifact + decision matrix produced) evaluated 36 options across SaaS scheduling, event-ticketing, Ukraine/CIS booking tools, no-code form+backend combos, and custom stacks. **Decision: build custom on Supabase** — it clears every constraint hosted tools fail (brand control, localization, no monthly cap, free group-seat capacity, static-site compatibility) at $0/mo for ~12–20h of work.

**Audience correction discovered during spec:** the calendar's target audience is the **local Romanian audience plus international visitors**, and **master classes are conducted in English** — so the calendar UI is **English + Romanian**, not Ukrainian (unlike the rest of the `lang="uk"` site). This is scoped to the calendar feature.

The primary deliverables that do NOT exist yet: a Supabase project + schema + RLS + atomic booking RPC, a static `/calendar` page with live availability, a custom `/admin` page, and Telegram notification + keep-alive plumbing.

## Requirements

1. **Supabase backend (schema + RLS)**: A Supabase Postgres project holding events and bookings with row-level security enforced.
   - Current: No database, no Supabase project, no `@supabase/supabase-js` dependency.
   - Target: `events` table (id, title, description, date, start_time, end_time/duration optional, location optional, image_url optional, total_seats, seats_taken default 0, published flag, created_at) and `bookings` table (id, event_id FK, name, contact_method enum `whatsapp|instagram`, contact_value, seats, created_at). RLS ON: public (anon key) may `SELECT` only published events; `bookings` is **not** publicly selectable; public cannot directly `INSERT/UPDATE/DELETE` either table; the authenticated admin has full access.
   - Acceptance: With the anon key, `SELECT * FROM bookings` returns 0 rows / permission denied; a direct anon `INSERT` into `bookings` or `events` is rejected; published events are readable by anon.

2. **Atomic booking RPC (`book_seat`)**: Booking goes through a single transactional function that cannot overbook.
   - Current: No booking mechanism exists.
   - Target: `book_seat(event_id, name, contact_method, contact_value, seats)` — a `SECURITY DEFINER` function that, in one transaction, `SELECT ... FOR UPDATE` locks the event row, verifies `seats_taken + seats <= total_seats` (and event is published + not past), inserts the booking, increments `seats_taken`, and returns remaining seats; rejects (raises/returns error) and rolls back if capacity would be exceeded.
   - Acceptance: Two concurrent `book_seat` calls for the last remaining seat → exactly one succeeds, one is rejected; `seats_taken` never exceeds `total_seats` in the DB under this test.

3. **Public month-calendar page (`/calendar`)**: A static Astro page rendering a browsable month grid of upcoming master classes.
   - Current: No `/calendar` route exists.
   - Target: `/calendar` shows the current month as a grid (weekday headers, prev/next month navigation); dates that have ≥1 published, non-past event are visually marked; tapping a marked date reveals that date's event(s). Availability data is loaded client-side via `@supabase/supabase-js` with the anon key. Mobile-first, brand-styled.
   - Acceptance: The page builds to static HTML in `dist/`; on load it fetches events with the anon key and marks dates with events; prev/next navigation changes the displayed month; empty dates are non-interactive.

4. **Event detail + minimal booking form**: Selecting an event shows its details and a low-friction booking form.
   - Current: No event detail or booking UI exists.
   - Target: The detail view shows title, date, start time (and end/duration if set), short description, location (if set), and **remaining seats**. A booking form collects exactly: **name** (required), **contact method** toggle `WhatsApp | Instagram` (required), **contact value** (required, validated per method — phone vs handle), **seats** (integer, min 1, max = remaining). No email, no comment fields. Submit calls `book_seat`; on success shows a localized confirmation ("Daria will contact you via {contact}"); on failure (race lost / full) shows a localized error and refreshes remaining seats.
   - Acceptance: Submitting a valid form with seats ≤ remaining decrements remaining and shows the success state; the form has no email or comment field; seats input cannot exceed remaining.

5. **Bilingual UI chrome, English-only event content**: The interface is localized EN/RO; event text is English only.
   - Current: No i18n; site chrome elsewhere is Ukrainian.
   - Target: All calendar/booking/UI chrome (month/weekday names, buttons, labels, form fields, validation/error/success messages, seat-count strings, admin-facing public strings) exist in **English and Romanian**. Default language auto-detects from `navigator.language` (starts with `ro` → Romanian, else English); a visible toggle switches language and the choice persists (localStorage). **Event-specific content (title/description/location) is stored and displayed in English only** — no Romanian event-content fields.
   - Acceptance: With a `ro*` browser locale the chrome renders Romanian; otherwise English; toggling flips all chrome strings and survives reload; event titles/descriptions render identically regardless of chrome language (English source).

6. **Availability & sold-out states**: The UI reflects live seat availability and blocks overbooking at the surface.
   - Current: N/A.
   - Target: Each event surface shows remaining seats derived from `total_seats − seats_taken`; when remaining = 0 the event shows a localized "fully booked" state and the booking submit is disabled; past events are not bookable and are excluded from the upcoming view.
   - Acceptance: An event with remaining = 0 renders the sold-out state with submit disabled; an event whose date is in the past does not appear as bookable in the calendar.

7. **Custom admin page (`/admin`)**: A password-protected page for Daria to manage events, seats, and view bookings.
   - Current: No admin exists.
   - Target: `/admin` requires Supabase Auth (email+password, single user); once logged in, Daria can create an event (all fields incl. total_seats), edit an event, delete/cancel an event, and view each event's bookings (name, contact method + value, seats, timestamp) plus taken/remaining counts. Editing `total_seats` below current `seats_taken` is rejected. Admin UI is English-only.
   - Acceptance: Unauthenticated access to `/admin` cannot read bookings or mutate events; after login, creating an event makes it appear on `/calendar`; a booking made on `/calendar` appears in that event's admin bookings list; setting `total_seats` below `seats_taken` is rejected.

8. **Telegram notification on new booking**: Daria is alerted immediately when someone books.
   - Current: No notifications.
   - Target: A new booking (via `book_seat`) triggers a Telegram message to Daria's chat via a bot, containing event title, date/time, booker name, contact method + value, seats booked, and remaining seats. Implemented with a Supabase DB webhook / Edge Function → Telegram Bot API (no secrets in the client).
   - Acceptance: Completing a booking on `/calendar` results in a Telegram message to the configured chat with the listed fields; the bot token / service credentials are not present in any client-shipped asset.

9. **Static-site preservation + Instagram in-app browser compatibility**: The build stays static and the public flow works in the IG WebView.
   - Current: Fully static build; untested in IG WebView (no such feature yet).
   - Target: No SSR adapter is added; `astro build` still emits static HTML for all routes including `/calendar`. The public booking flow uses a first-party page + anon-key `fetch` (bearer token, not cookies) with no login/popup/redirect, and completes end-to-end inside Instagram's in-app browser on iOS and Android.
   - Acceptance: `dist/` contains static `calendar/index.html` and no `_worker.js`/server entry is introduced; a manual real-device test (iOS + Android, opened from an Instagram bio link) completes a booking, documented with a pass note before launch.

10. **Free-tier keep-alive**: The project does not silently pause on the free tier.
    - Current: N/A.
    - Target: A scheduled weekly job (e.g., GitHub Actions cron) pings the Supabase project to prevent the ~7-day inactivity pause; the schedule is enabled and documented.
    - Acceptance: A committed, enabled scheduled workflow issues a lightweight authenticated request to Supabase on a weekly cadence.

## Boundaries

**In scope:**
- Supabase project: `events` + `bookings` tables, RLS policies, `book_seat` atomic RPC, `seats_taken` maintenance.
- Public static `/calendar` page: month-grid, EN/RO chrome with auto-detect + persistent toggle, event detail, minimal booking form, live availability, sold-out/past states.
- Custom `/admin` page: Supabase Auth login (single user), event CRUD, seat adjustment guardrail, per-event bookings view (English-only admin UI).
- Telegram notification to Daria on new booking (DB webhook / Edge Function).
- Weekly keep-alive cron.
- Client config for Supabase URL + anon key (public, safe under RLS).

**Out of scope:**
- Payment / pricing / checkout — the feature is explicitly no-payment.
- Bilingual event content — event title/description/location are English-only (Daria's choice, lower admin friction).
- Email to booker + email field — no email is collected; Daria confirms via WhatsApp/Instagram.
- Per-attendee data (individual names for each seat) — one contact per booking.
- Booker self-service cancel/reschedule + waitlist when full — Daria handles manually via the contact.
- Recurring/repeating events — each event is created individually.
- Automated reminders to bookers, calendar sync/iCal export, multi-admin roles — future backlog.
- Redesign of the rest of the (Ukrainian) site — the calendar is an additive feature.

## Constraints

- **Static Astro preserved**: no SSR adapter; all dynamic behavior is client-side Supabase JS + the `book_seat` RPC + a serverless Edge Function/webhook for Telegram only.
- **$0 cost**: Supabase free tier, Telegram Bot API, and GitHub Actions cron are all free.
- **Security**: the anon key is public by design and safe only with correct RLS; the `service_role` key and Telegram bot token must never ship in client assets; `bookings` (contacts) are never publicly readable; writes to `bookings` happen only through `book_seat`.
- **Concurrency**: capacity enforced atomically (`SECURITY DEFINER` + `SELECT ... FOR UPDATE`); no overbooking under simultaneous last-seat requests.
- **Mobile-first** and must function inside the Instagram in-app browser (iOS + Android).
- **Brand**: dark green `#003B1C`, lime `#7cab06`, pink CTA `#E63380`, cream `#FEFDF9`, Tenor Sans heading font — consistent with the existing site.
- **Time**: event date/time are local wall-clock (Romania) entered by Daria and displayed as-is; no cross-timezone conversion in v1.
- **External prerequisites** (owner-provided before execution can finish): a created Supabase project (URL + anon key), a Supabase Auth admin user for Daria, and a Telegram bot token + Daria's chat id.

## Acceptance Criteria

- [ ] `/calendar` builds to static HTML and renders a month grid; dates with ≥1 published, non-past event are marked; tapping a marked date shows the event's title, date, start time, description, location (if set), and remaining seats.
- [ ] UI chrome auto-selects Romanian when `navigator.language` starts with `ro`, else English; a visible toggle switches language and the choice persists across reloads.
- [ ] Event content (title/description/location) is English-only; no Romanian event-content fields exist in the schema or UI.
- [ ] The booking form collects only name (required), contact method `WhatsApp|Instagram` (required), contact value (required), and seats (integer ≥1, ≤ remaining) — no email, no comment.
- [ ] A valid booking with seats ≤ remaining decrements remaining and shows a localized success message.
- [ ] When remaining = 0, the event shows a localized "fully booked" state and submit is disabled; past events are not bookable.
- [ ] Two concurrent `book_seat` calls for the last remaining seat → exactly one success, one rejection; DB `seats_taken` never exceeds `total_seats`.
- [ ] With the anon key, `bookings` rows are not selectable and cannot be inserted directly; a booking is created only via the `book_seat` RPC.
- [ ] `/admin` requires Supabase Auth login; unauthenticated visitors cannot read bookings or mutate events; the admin can create/edit/delete events and view per-event bookings (name, contact, seats).
- [ ] Editing an event's `total_seats` below its current `seats_taken` is rejected; `total_seats ≥ seats_taken` always holds.
- [ ] A new booking sends a Telegram message to Daria with event title, date/time, name, contact, seats, and remaining; no bot token/service key appears in client-shipped assets.
- [ ] `astro build` adds no SSR adapter/server entry; `dist/` remains static; the public page works with only the anon key.
- [ ] Manual: the `/calendar` booking flow completes end-to-end inside the Instagram in-app browser on iOS and Android (via the bio link), documented with a pass note before launch.
- [ ] A committed, enabled weekly cron pings Supabase to prevent free-tier inactivity pause.

## Ambiguity Report

| Dimension          | Score | Min  | Status | Notes                                                        |
|--------------------|-------|------|--------|--------------------------------------------------------------|
| Goal Clarity       | 0.90  | 0.75 | ✓      | Flow, stack, and audience/language all pinned                |
| Boundary Clarity   | 0.85  | 0.70 | ✓      | Explicit out-of-scope (payment, bilingual content, cancel)   |
| Constraint Clarity | 0.82  | 0.65 | ✓      | Static-preserved, $0, RLS, atomic concurrency, IG WebView    |
| Acceptance Criteria| 0.85  | 0.70 | ✓      | 14 pass/fail checks incl. concurrency + RLS + WebView        |
| **Ambiguity**      | 0.14  | ≤0.20| ✓      | Gate passed                                                  |

Status: ✓ = met minimum, ⚠ = below minimum (planner treats as assumption)

## Interview Log

| Round | Perspective     | Question summary                        | Decision locked                                                        |
|-------|-----------------|-----------------------------------------|-----------------------------------------------------------------------|
| 0     | Pre-research    | Build vs buy?                           | Build custom on Supabase (site stays static); Luma runner-up          |
| 0     | Pre-research    | Admin surface for non-technical owner?  | Custom password-protected admin page (Supabase Auth), not Studio      |
| 1     | Simplifier      | Calendar UX?                            | Month-grid calendar (not list of cards)                               |
| 1     | Failure Analyst | Booking model?                          | Instant seat reservation (atomic), Daria contacts after; no-show risk accepted |
| 1     | Simplifier      | Booking form fields?                    | Minimal — name + one contact (WhatsApp/Instagram) + seats; no email/comment |
| 1     | Boundary Keeper | Languages?                              | EN + RO (audience = local Romanian + visitors; classes in English), NOT Ukrainian |
| 2     | Seed Closer     | Default language?                       | Auto-detect (`ro*`→RO, else EN), persistent toggle                    |
| 2     | Seed Closer     | Event content languages?                | English-only event content; only UI chrome is bilingual               |

---

*Phase: 05-calendar-and-no-payment-booking-for-master-classes*
*Spec created: 2026-07-05*
*Next step: /gsd:discuss-phase 5 — implementation decisions (schema DDL, RPC/RLS design, calendar component, admin auth flow, Telegram function, cron)*
