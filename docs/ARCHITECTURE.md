# Nada Karate — Architecture

## What is this

A mobile-first web portal for managing karate athletes. Coaches and athletes use it to manage training schedules, track session attendance, log grades/belt progression, and maintain competition records.

Domain: nadakarate.com

## Stack

| Layer | Technology | Version |
|---|---|---|
| Frontend | React + TypeScript | 18.x |
| Build tool | Vite | 5.x |
| Styling | Tailwind CSS | 3.x |
| Backend | Express.js (Node) | 4.x |
| Database | PostgreSQL | 14+ |
| Process manager | PM2 | latest |
| Reverse proxy | Nginx | 1.24+ |
| SSL | Certbot (Let's Encrypt) | latest |
| Hosting | AWS Lightsail (Ubuntu) | 22.04 |

## Design Principles

- **Mobile-first** — primary use is on phones at the dojo. All layouts must work on 375px+ screens. Touch-friendly tap targets (min 44px). Bottom navigation, not sidebar.
- **Readable at arm's length** — 14px is the smallest text (12px only on tab labels and badges), in two inks: stone-900 to read, stone-600 beside it. `app/tests/local/readable-text.spec.ts` measures size and contrast on the main screens; CLAUDE.md ("UI convention: text") has the rules.
- **Offline-aware** — athletes check schedules with patchy gym WiFi. The app is an installable PWA with a service worker caching schedules (see "PWA" below).
- **Fast** — quick glance at today's schedule, tap to mark attendance. Minimal clicks for common actions.

## Folder Structure

```
/
├── api/                        # Express backend
│   ├── package.json
│   ├── ecosystem.config.js     # PM2 config
│   ├── .env                    # DB credentials, secrets (not committed)
│   ├── .env.example            # Template for .env
│   ├── scripts/
│   │   └── migrate.js          # Database migration script
│   ├── test/                   # API tests (npm test)
│   └── src/
│       ├── index.js            # Express entry point (port 3001)
│       ├── db/
│       │   └── pool.js         # PostgreSQL connection pool
│       ├── middleware/
│       │   └── auth.js         # Authentication middleware
│       └── routes/
│           ├── index.js        # Route registry
│           ├── health.js       # GET /api/health
│           └── ...             # Feature routes
│
├── app/                        # React frontend (mobile-first)
│   ├── package.json
│   ├── index.html
│   ├── vite.config.ts
│   ├── tailwind.config.js
│   ├── postcss.config.js
│   ├── tsconfig.json
│   └── src/
│       ├── main.tsx            # React entry point
│       ├── App.tsx              # Router + bottom nav layout
│       ├── index.css           # Tailwind directives + design tokens
│       ├── hooks/
│       │   └── useApi.ts       # Fetch wrapper
│       ├── components/
│       │   └── ui.tsx          # Shared UI (Modal, Toast, Badge, etc.)
│       └── pages/
│           └── ...             # Page components
│
├── scripts/
│   ├── release.sh              # Puts one commit live, on the server
│   └── smoke-test.sh           # Read-only checks of a running site
├── .github/
│   └── workflows/
│       └── deploy.yml          # CI/CD pipeline
└── docs/
    └── ARCHITECTURE.md          # This file
```

## Domain Model

### Core entities

- **Associations** — national/regional governing bodies. Name, description, contact info. A club affiliates with at most one association
- **Clubs** — individual dojos. Name, location, contact info, optional link to one association. Athletes and coaches can belong to multiple clubs (many-to-many); a person's associations are derived from their club(s)' association, not tracked directly
- **Athletes** — name, date of birth, contact, emergency contact, belt/grade, join date, photo, medical notes, active/inactive status
- **Coaches** — name, contact, qualifications, role (admin-managed list, e.g. head coach / assistant), karate style(s), can also be athletes
- **Classes** — recurring schedule slots (e.g. "Juniors Mon/Wed 5-6pm", "Adults Tue/Thu 7-8:30pm"). Class type (kata, kumite, general, fitness), age group, location, max capacity
- **Sessions** — individual instances of a class on a specific date. Can be cancelled, rescheduled, or have a substitute coach
- **Attendance** — which athletes attended which session. Checked in by coach or self-check-in
- **Grades/Belts** — belt progression history per athlete. Date graded, grading body, examiner, pass/fail, next grade due
- **Competitions** — events with date, location, category. Links to athletes entered, results (gold/silver/bronze/participation)
- **Training Plans** — optional: coach assigns focus areas, drills, or kata to individual athletes or groups

Suggested table prefix: `nk_`

### Suggested initial tables

```
nk_associations
nk_clubs                (association_id, nullable)
nk_athlete_clubs        (athlete_id + club_id, many-to-many)
nk_coach_clubs          (coach_id + club_id, many-to-many)
nk_athletes
nk_coaches
nk_classes              (recurring schedule definitions)
nk_sessions             (individual class instances)
nk_attendance           (athlete_id + session_id)
nk_grades               (belt progression per athlete)
nk_competitions
nk_competition_entries  (athlete + competition + category + result)
nk_announcements        (news/notices for athletes)
nk_settings             (app config, club name, etc.)
nk_users                (auth accounts: email/password, role, status)
nk_parent_athletes      (parent user_id <-> athlete_id, many-to-many)
nk_coach_associations   (coach_id + association_id: association-admin grants)
```

`nk_coach_clubs` also carries an `is_admin` boolean (club-admin grant per
coach per club); `nk_coach_associations` existing as a row **is** the
association-admin grant, no flag needed.

### Clubs & Associations API — scoped admin

Read access (`GET` list/detail) is open to any `admin` or `coach` — same
as athletes/coaches — so reference pickers (e.g. a club's association
selector) always see the full list. Write access is scoped:

- `POST` (create) and `DELETE` on both clubs and associations: **admin
  only**, unconditionally.
- `PATCH /api/admin/clubs/:id`: admin, or the coach holding `is_admin` on
  that club in `nk_coach_clubs` (resolved via `req.user.coach_id`).
- `GET/PUT /api/admin/clubs/:id/athletes` and `.../coaches`: same admin-
  or-club-admin check — a club-admin coach can add/remove membership.
- `PATCH /api/admin/clubs/:id/coaches/:coachId {is_admin}`: **admin
  only** — granting/revoking another coach's club-admin status isn't
  something a club-admin coach can do to avoid privilege escalation.
- `PATCH /api/admin/associations/:id`: admin, or the coach with a row in
  `nk_coach_associations` for that association.
- `GET/PUT /api/admin/associations/:id/admins`: **admin only** — manages
  the `nk_coach_associations` grants.
- Resolution logic lives in `api/src/utils/permissions.js`
  (`isClubAdmin`, `isAssociationAdmin`).

Frontend: `/admin/clubs` and `/admin/associations` are reachable by
`role === 'coach'` or any `is_admin` account (`RequireAuth roles={["coach"]}`
in `App.tsx` — the `is_admin` bypass lives in `RequireAuth` itself), but
the "+" create button, delete button, the coach club-admin ★ toggle, and
the association's "Coach admins" picker only render when
`useAuth().user.is_admin` — a coach viewing a club they administer sees
an editable club with membership management, no create/delete, no
admin-granting controls.

A user account is linked to "this is that athlete/coach" via
`nk_users.athlete_id`/`.coach_id`, set from the admin Users page's detail
drawer (`PATCH /api/admin/users/:id`, already existing). A coach's
club/association admin rights only resolve once their account is linked
this way.

### Athletes & Coaches API

- `GET /api/athletes?q=` (name search), `POST`, `GET/PATCH /:id` — `admin`
  and `coach` roles. `DELETE /:id` is admin-only (extra inline check,
  since it's more destructive than the other operations here).
- `GET /api/admin/coaches`, `GET /api/admin/coaches/:id` — `admin` and
  `coach` roles (read-open, same shape as clubs/associations, so the
  coach/athlete pickers on those pages work for coach viewers too).
  `POST`/`PATCH`/`DELETE` are admin-only (inline check). `athlete_id`
  optionally links a coach who is also an athlete.
- The "Athletes" bottom-nav tab shows the full manager UI to `admin`/`coach`
  roles. A user acting as `athlete` doesn't get this tab at all (see the
  Frontend Conventions bottom-nav note) — their own linked athlete record
  is still reachable read-only at `/athletes` (`AthleteSelfProfile`,
  `app/src/components/AthleteSelfProfile.tsx`, shared with `Profile.tsx`)
  — athletes can't edit their own profile. Coaches and referees *can*
  self-edit (see "Referee profiles" above) via `StaffSelfProfile`
  (`app/src/components/StaffSelfProfile.tsx`), rendered on `Profile.tsx`.
  Everyone else (`parent`, no role) sees a placeholder ("ask your coach").
- `nk_athletes`, `nk_coaches`, and `nk_referees` each carry a `photo_url`,
  editable via the shared `MediaField` (`kind="image"`) in the create/
  edit drawer (or the self-edit view, for coaches/referees). `nk_users`
  also carries its own account-level `photo_url` (edited on `Profile.tsx`'s
  generic "Account" section) — distinct from the active entity profile's
  photo. Anywhere a person's photo is displayed instead of edited (list
  rows, self-profile headers, the bottom nav), use `Avatar` (`ui.tsx`) —
  it renders the photo if set, otherwise a circle with the name's
  initials.

### Scheduling API

Athlete-planned itinerary events — competitions, squad sessions,
training, travel, time off, seminars, training camps — each optionally
spanning multiple days and containing a day-by-day sequence of smaller
items (e.g. a competition event might contain: travel day, training
day, rest day, morning warm-up, the competition itself, retrospective,
return travel). This is unrelated to the `nk_classes`/`nk_sessions`
tables further up (a still-unbuilt *recurring weekly class* concept for
coach-run attendance) — this is personal athlete itinerary planning.

- `nk_events` (`title`, `event_type`, `start_date`, `end_date`,
  `start_time`, `end_time` — both optional, unlike the required times
  on `nk_event_items` — `location`, `notes`, `training_module_id`) —
  `event_type` is one of `competition`,
  `squad_session`, `training`, `travel`, `time_off`, `seminar`,
  `training_camp`. `training_module_id` is only meaningful (and only
  editable in the UI) when `event_type === 'training'` — it lets a
  simple single-session event link a module directly, without needing
  to break it down into nested itinerary items first. `nk_event_athletes`
  (many-to-many) attaches one or more athletes — personal events have
  one, squad-level events have several. `nk_event_items` are the nested
  itinerary rows under an event (`item_type`, `title`, `item_date`,
  `start_time`, `end_time` — both required — `notes`, `training_module_id`,
  `kata_id`) — `item_type` reuses the same vocabulary plus
  `rest`, `other`, and `kata_performance` for things that don't fit the
  top-level list (e.g. an "active rest day" or a single kata
  run-through). `item.notes` here is a general note about the task
  itself (e.g. "bring your own equipment"), separate from the per-athlete
  progress notes below.
- **Per-athlete completion/notes**: `nk_event_item_athlete_status`
  (`item_id`, `athlete_id`, `status`, `notes`, `updated_at`, PK on the
  pair) tracks one three-way status (`pending`/`completed`/`failed`) +
  one notes field per (item, athlete) — a squad-session item assigned to
  several athletes needs each of them flagged and annotated
  independently, not one shared value for the whole item, and a task
  can be explicitly flagged failed, not just left unchecked.
  `GET /api/events/:id` and `/:id/items` attach an `athlete_status` array
  to every item, scoped to what the requester is allowed to see: an
  athlete only gets their own entry, an admin/coach gets the full event
  roster (each entry also carries `can_edit`, true for admins, for
  coaches sharing a club with that athlete, and for the athlete on their
  own row). `PATCH /api/events/:id/items/:itemId/athletes/:athleteId`
  (presence-based `{status?, notes?}`) upserts a row, gated by the same
  rule. In `Schedule.tsx`'s `ItemsSection`, the collapsed row's leading
  control is the current user's own status button (tap toggles
  pending/completed; ✓ green or ✗ red once set) when they're one of the
  event's athletes, or a read-only `completed/total` fraction (red if
  any failed) otherwise; expanding a row always reveals an
  `AthleteStatusList`: for somebody's own mark two buttons in words, Done
  and Missed; for a coach one row per person with ✓/✗, disabled per-row
  when `can_edit` is false. A note opens on "Add a note" (an icon in a coach's
  row, there from the start so that a mark moves nobody else's row), or by
  itself when there is one. This is interactive regardless of the item's
  edit/read-only mode, same as before. The same model applies one level up, to the
  **event itself** (`nk_event_athlete_status`, same `status` column,
  `PATCH /api/events/:id/athletes/:athleteId`) — a simple single-block
  event with no itemized itinerary (the common case for a personal
  schedule entry, e.g. a "rest day") still needs its own per-athlete
  status/notes; `EventDetail` renders the same `AthleteStatusList` for
  `event.athlete_status`, always visible above the Itinerary section
  regardless of edit mode.
  **An athlete has one mark per event**, and that's it: the schedule row
  (`my_status`), the opened event and the coach's list all read
  `nk_event_athlete_status`, with or without an itinerary. Items are a
  checklist next to it. Marking the last one marks the event too, done if
  any of them was done (`markEventAfterLastItem`), but only when the event
  has no mark yet: one that somebody set changes only by hand. The row's
  swipe sets the event's mark and all its items.
  `nk_event_item_athlete_status.completed` (the original boolean column)
  is intentionally never dropped, even though the app no longer reads or
  writes it — an already-shipped migration statement unconditionally
  re-adds `nk_event_items.completed` and, whenever that column exists,
  backfills into `nk_event_item_athlete_status.completed` as an INSERT
  target; dropping that column would break that statement on every database
  that hasn't noted it as applied yet. If you ever touch this migration,
  keep that column around.
- **Swipe-to-flag gesture**: `SwipeableRow` (pointer events, same
  approach as the Day view's drag-to-move) wraps a row and calls
  `onSwipeComplete`/`onSwipeFailed` once the horizontal drag passes
  `SWIPE_THRESHOLD`, with a colored hint (green ✓ / red ✗) fading in
  behind the row as you drag — the hint divs are positioned on the side
  the drag actually uncovers (dragging left slides the row's content
  left, exposing its *right* edge, so the green ✓/complete hint lives at
  `right-0`; dragging right exposes the *left* edge, so red ✗/failed
  lives at `left-0`) — swapped this way after finding the hints
  rendered on the wrong, permanently-covered side otherwise. It's used
  in two places: itinerary item rows (swipes that one item's status for
  the current athlete via the existing per-item endpoint), and top-level
  event rows in the Schedule List view (swipes ALL of that event's
  itinerary items — or the event's own status if it has none — via the
  bulk `PATCH /api/events/:id/status` endpoint, athlete-only, self
  only). Only enabled when the viewer is one of the event's assigned
  athletes (`item.athlete_status`'s own entry, or the list's
  `event.my_status` non-null) — coaches/admins get the read-only
  fraction/badge instead, never a swipeable row, since a bulk swipe on
  someone else's behalf isn't a supported gesture; dragging still
  tracks for them (`disabled` no longer blocks `onPointerDown`), growing
  a neutral "Only athletes can swipe" message behind the row instead of
  the ✓/✗ hint (`DISABLED_SWIPE_MAX`, wider and un-thresholded since
  there's no action to trigger), and releasing never calls
  `onSwipeComplete`/`onSwipeFailed`.
- **The state of an itinerary row** is its ✓/✗ circle (the assigned
  athlete's own) or its completed/total fraction (everyone else). The
  row itself has no tint, so that name and amount stay easy to read.
  `GET /api/events` attaches `my_status` to each event for athlete
  viewers only (`attachMyEventStatus`): their own mark for it.
  `ScheduleManager`'s
  `updateEventInList` merges (rather than replaces) incoming event
  objects, since the event-detail endpoints don't send this
  list-only field and a plain replace would blank it out after
  any unrelated edit made from the drawer.
- **Recurring items**: available on every item type (training,
  competition, kata_performance, rest, etc — the form and endpoint never
  special-case `item_type`). `POST /api/events/:id/items` accepts an
  optional `repeat`:
  ```
  {
    freq: 'daily' | 'weekly' | 'monthly',
    interval?: number,       // "every N days/weeks/months", default 1
    weekdays?: number[],     // 0-6, weekly only; defaults to item_date's weekday
    day_of_month?: number,   // 1-31, monthly only; defaults to item_date's day
    end: { type: 'until', date } | { type: 'count', count },
  }
  ```
  `resolveOccurrenceDates` (`events.js`) expands this into one
  independent `nk_event_items` row per occurrence date (capped at 60).
  Weekly walks day-by-day, filtering to the selected weekdays and to
  weeks that are a multiple of `interval` weeks from the start date (so
  "every 2 weeks on Mon/Wed" lands correctly). Monthly walks month-by-
  month at `day_of_month`, silently skipping months too short for that
  day (e.g. day 31 in April) rather than erroring or shifting the date.
  The end condition is either a hard `until` date or a fixed `count` of
  occurrences — exactly one of the two, not both. Every item generated
  from one `repeat` request shares a server-generated `recurrence_id`
  (UUID, `nk_event_items.recurrence_id`, null for manually-created
  items) so they can later be identified/deleted as a series — there's
  otherwise no ongoing series/recurrence-rule link, so each occurrence
  is independently edited or deleted like a manually-created item (this
  is how "move this one occurrence" and "delete just this occurrence"
  work with no special-casing).
- **Duplicating/repeating an existing item**: an already-created
  itinerary item's expanded edit view has a "Duplicate / repeat" button
  (`duplicateItem` in `ItemsSection`, `Schedule.tsx`) that copies its
  current fields (title, type, date, times, notes, training module/kata)
  into the same inline add-item form used for brand-new items, with
  `repeat` reset to "Does not repeat" — collapsing the original item and
  opening the primed form. Submitting as-is creates a single independent
  copy (a plain duplicate); setting the form's existing Repeats picker
  before submitting reuses the same `repeat` expansion as new items,
  which is how an already-created item is turned into a recurring
  series after the fact — there's no separate "make recurring" endpoint,
  since duplicate + repeat covers both asks with the add-item form's
  existing machinery.
- **Deleting a series**: `DELETE /api/events/:id/items/:itemId/series`
  looks up that item's `recurrence_id` and deletes every item sharing
  it (400 if the item isn't part of a series). In the item's expanded
  edit view, a "Delete series" button (`DeleteButton` with
  `label="Delete series"`, alongside the ordinary per-item delete
  relabeled `label="Delete this occurrence"` when the item has a
  `recurrence_id`) only renders when 2+ items still share that id —
  `DeleteButton` (`ui.tsx`) grew an optional `label` prop for this, so
  the two adjacent delete buttons read distinctly instead of both
  showing the default "🗑 Delete".
- **Date/time field layout**: on both event and itinerary-item forms,
  a date field and its associated time field are always placed in a
  `grid grid-cols-2` row together (Start date next to Start time, End
  date next to End time; an item's single Date next to its Start time,
  with End time on its own row below) rather than grouping all dates
  together and all times together — so the two fields describing one
  moment are visually paired.
- **Schedule.tsx view modes**: a `List`/`Day`/`Week`/`Month` segmented
  control (all client-side, no new endpoints) sits above the event list
  in `ScheduleManager`. All four operate on the same `events` array —
  there's no separate "calendar" data source.
  - **Header: one icon-only bar (title/tabs/search/filter), "+" as a
    floating button.** The page used to stack a "Schedule" title row
    (with the `AddButton` at its right), a search row (with a type-filter
    icon at its trailing edge), and a separate edge-to-edge tab strip
    where the active tab was rendered as a solid red parallelogram. All
    of that collapsed into one merged top bar, through a few rounds of
    iteration:
    - A permanent red "SCHEDULE" wedge (`clip-path` parallelogram, the
      same slant the tab strip used to style whichever tab was active)
      reads as a brand label rather than a tab - it went through text →
      icon as every other label in the bar moved to icon-only (see
      next point), landing on an `sr-only` "Schedule" span for screen
      readers since there's no visible text left to announce it.
    - The four view-mode tabs (List/Day/Week/Month) are icon-only
      (`VIEW_MODE_ICONS`, `NavIcon` wrapper) rather than words - no
      Unicode emoji distinguishes "day" from "week" from "month"
      cleanly, so these are hand-rolled inline SVGs (list → hamburger
      lines, day → an empty square, week → a 3-column box, month → a
      calendar glyph with header ticks), each with an `aria-label`
      (`"${mode} view"`) replacing the lost visible text. The active tab
      gets a `bg-stone-100` pill instead of the bold-text treatment
      words could use.
    - A filter icon sits at the bar's trailing edge - also a hand-rolled
      inline SVG funnel (`polygon points="22 3 2 3 10 12.46 10 19 14 21
      14 12.46 22 3"`), since no matching emoji exists either. It opens a
      `Drawer` with a "Hide completed" checkbox (`hideCompleted`, filters
      out any event whose `my_status === "completed"` - a no-op for
      coach/admin views where `my_status` is always `null`) and the
      type-tile grid (`typeFilterOptions`/`typeFilters`); its badge count
      (`activeFilterCount` = `typeFilters.size` + 1 if hiding completed)
      and its own close button (`fixed bottom-6 left-6`, inside the
      Drawer) both reflect every active filter. Search briefly lived
      inside this same drawer, then moved back out ("one U-turn") to its
      own dedicated search icon + slide-down row (see below) once the
      drawer's job settled on being strictly type/completion filtering.
    - A dedicated search icon (magnifying-glass `NavIcon`, positioned
      before the filter icon) toggles `searchOpen`, which shows/hides a
      search input in a row of its own directly below the icon bar - a
      CSS grid-template-rows transition (`grid-rows-[0fr]` ↔
      `grid-rows-[1fr]` on an `overflow-hidden` wrapper) animates the
      slide open/closed, since `height` can't be transitioned to/from
      `auto` without JS measurement; this is that trick instead. The
      icon turns red while open. The search `<input>` itself still
      drives the same `query` state `filteredEvents` already read.
    - The bar is the sticky header's first element, flush with the top
      of the scroll area and with no bottom padding on the header
      container either (a stray `pb-2` used to leave a sliver of white
      beneath the wedge, breaking the red into two visually disconnected
      blocks instead of one solid block spanning the bar's full height).
    - The `AddButton` doesn't live inline in a title row anymore (there
      is no title row) - it's a `fixed bottom-24 left-4` floating button
      instead, mirroring the position (opposite corner) and `bottom-24`
      offset (clears the bottom tab nav) of List view's existing "Jump
      to today" FAB at `bottom-24 right-4`, so the two never overlap.
    - The bar's background and shadow match `App.tsx`'s bottom tab nav —
      `bg-white/95 backdrop-blur` instead of the page's plain
      `bg-stone-100`, plus the same `shadow-[...]` values the nav uses
      but with both y-offsets flipped positive (the nav's shadow falls
      upward above a bottom bar; this one falls downward below a top
      bar) - so the two fixed/sticky chrome bars read as one consistent
      surface rather than the header blending into the grey page
      background it sits on.
  - **List**: events are grouped into date-headed sections ("Today",
    "Tomorrow", or a formatted date). On first load the view
    auto-scrolls the "Today" section (or the nearest future date) into
    place — once only, via a ref flag, so it never fights a user's
    manual scroll — and a floating arrow button re-triggers the same
    scroll on demand.
    - **Windowed loading**: rather than fetching the athlete/coach's
      entire schedule up front, the initial `GET /api/events` call only
      asks for a 4-week window (`INITIAL_WINDOW_DAYS` = 2 weeks back, 2
      forward from today) via new optional `from`/`to` query params
      (`YYYY-MM-DD`, validated against `ISO_DATE_RE`; each of the three
      role-scoped branches in the route — admin/athlete/coach — appends
      an `e.end_date >= $n AND e.start_date <= $n` overlap clause only
      when both are present, so an older/other caller that omits them
      still gets the unfiltered result exactly as before). `loadMorePast`/
      `loadMoreFuture` each fetch one more `LAZY_LOAD_STEP_DAYS` (2-week)
      slice beyond whatever's currently loaded (tracked in
      `loadedFromRef`/`loadedToRef`, not state, since they're read from
      inside a scroll-event closure) and merge it into `events` by id
      (`mergeEvents`) rather than replacing the array, capped at
      `MAX_WINDOW_DAYS` (a year) out in either direction so a schedule
      with nothing else to load can't have its scroll handler retry
      forever. Both are guarded by their own re-entrancy ref
      (`loadingPastRef`/`loadingFutureRef`) and show a `Spinner` at the
      corresponding end of the list while in flight.
    - **Triggered by an actual scroll, not `IntersectionObserver`**: the
      lazy-load is wired to a `scroll` listener on `App.tsx`'s `<main>`
      (found via `document.querySelector`, since `Schedule.tsx` doesn't
      otherwise hold a ref to the page-level scroll container) that
      calls `loadMorePast`/`loadMoreFuture` once `scrollTop`/the
      distance-from-bottom drops under 150px. This was deliberately
      *not* built as a pair of sentinel `<div>`s watched by an
      `IntersectionObserver`, which fires the instant a sentinel is
      visible — including on first paint, before the user has scrolled
      at all, any time the loaded window is sparse enough not to fill
      the viewport on its own. On a lightly-booked schedule that meant
      the observer cascaded straight through months of empty fetches up
      to the `MAX_WINDOW_DAYS` bound on every page load. A real `scroll`
      event only fires in response to the user actually scrolling, so a
      short list that fits on screen simply stays put until they do.
    - **Overdue marker**: a list row whose event is still `pending` (the
      signed-in athlete's own `my_status`, so this only ever shows on
      the athlete's own events, never a coach/admin's view of someone
      else's) *and* whose `end_date` has already passed (`isOverdue`)
      gets a `w-10` red (`bg-red-600`) strip fused to the left edge of
      its tile, a plain light "!" glyph (not the ❗ emoji, which has its
      own fixed coloring you can't lighten) centered in it — the strip
      and the row's button are wrapped in one flush `overflow-hidden
      rounded-2xl` container so together they still read as a single
      tile, and that wrapper (not the button alone) is what
      `SwipeableRow` drags, so swipe-to-complete/fail still slides the
      whole row including its overdue strip.
  - **Month**: a standard 7×6 day grid; each in-month cell shows up to
    3 small type icons in the type's colour (one per overlapping event, `+N` beyond
    that) rather than full event rows, since a month cell has no room
    for detail. Tapping a day switches to Day view for that date.
  - **Week**: transposed from Day view's layout — 7 day *rows* × hourly
    *columns* (6 AM–10 PM, `WEEK_HOUR_WIDTH` px/hour, `WEEK_DAY_ROW_HEIGHT`
    px/day), so scanning a whole week's timing reads top-to-bottom by day
    rather than needing 7 side-by-side mini-columns. It's one CSS grid
    (`gridTemplateColumns` = label column + one column per hour) inside a
    single `max-h-[70vh] overflow-auto` container, so it scrolls in both
    directions: horizontally through the day's hours, vertically through
    the week's days. The corner cell and the hour-header row use
    `sticky top-0`, and the day-label column uses `sticky left-0`, so both
    freeze in place — matching the "freeze panes" pattern of a spreadsheet
    — while the timed-event blocks (positioned via `left`/`width` instead
    of Day/old-Week's `top`/`height`) scroll underneath. An event only
    gets a time-positioned block if it's single-day *and* has both
    `start_time`/`end_time`; anything else (multi-day, or no time set)
    instead shows as a small icon-only chip inline in that day's sticky
    label cell (there's no time axis to place it on).
  - **Day**: the same split (timed events on an hourly grid, everything
    else in an all-day strip) for a single focused date, with the same
    per-event detail (icon, title, badge, time) as the List view's rows.
    Timed event cards are draggable (pointer events, not HTML5
    drag-and-drop, since that doesn't work on touch) — vertical drag
    moves the block, snapped to 15-minute increments; on release,
    `PATCH /api/events/:id` updates `start_time`/`end_time` (duration
    preserved). Drag only arms after a `LONG_PRESS_MS` (350ms) hold on
    the card — a short press-and-swipe (e.g. scrolling past a card) never
    moves it, since the card doesn't even start listening to
    `pointermove` until the long-press timer fires; if the pointer moves
    more than `MOVE_CANCEL_PX` before that, the pending timer is
    cancelled (treated as a scroll/flick, not drag intent). A
    `justDraggedRef` flag suppresses the click-to-open that would
    otherwise fire immediately after a drag's pointerup; releasing
    without ever moving (a genuine long-press with no drag) falls
    through to the normal open-on-tap behavior.
  - Day view's hour-label ruler column (sticky, to the left of the hour
    grid) renders each hour as its own flex-column child with an explicit
    `height: HOUR_HEIGHT` — that child also needs `shrink-0`, since
    without it the browser's flex layout compresses the label rows to fit
    `max-h-[60vh]` (the ruler has no explicit total height, unlike the
    event grid it sits next to, which does), silently drifting the hour
    labels out of sync with the actual gridlines/event blocks the longer
    the visible range runs past the viewport height. If timed events ever
    look vertically misaligned with their hour labels again, check this
    first. Week view's grid sidesteps this since every cell (header row,
    label column, and day rows) is placed on the same CSS grid via
    `gridColumn`/`gridRow` rather than a separately-flowed sibling
    column, so there's no independent flex track that can drift out of
    sync with the timeline it's labeling.
  - All three calendar views share date-math helpers (`startOfWeek`,
    `startOfMonth`, `eventOverlapsDate`, `timeToMinutes`/
    `minutesToTime`, etc.) defined once near the top of `Schedule.tsx`.
  - **Event detail drawer opens read-only, not into a form**: tapping an
    event (from any view) shows a formatted reading view — badge/date/
    time, location, notes as plain text, a linked training module
    rendered in full via `TrainingModuleView` (images/video/exercise
    list, not just its title), and invited athletes as badges — with an
    "Edit" toggle at the top of the drawer that swaps in the previous
    always-editable form (`EventDetail`'s `isEditing` state). Itinerary
    items (`ItemsSection`, `editable` prop threaded down from the same
    toggle) follow the same split: the collapsed row's completion
    control (see the per-athlete completion/notes model above) stays
    interactive either way (checking off a task isn't "editing", it's the
    point of the reading view), but expanding a row
    shows read-only notes + linked module/kata details when not
    editing, or the full field-editing form (plus the "+ Add to the
    plan" control, hidden entirely outside edit mode) when editing.
  - **Frozen headers**: the page title/search/view-switcher block is
    `sticky top-0` (negative-margin trick to bleed its background under
    the parent's padding) in every view mode, so it never scrolls out of
    view. In Week/Day specifically, `CalendarNav` + the weekday/date row
    + the all-day strip sit in normal flow *above* a separately bounded
    hour-grid box (`max-h-[60vh] overflow-auto`) — only that inner box
    scrolls, so the nav and headers never need their own `sticky` offset
    math. List-view date-section elements carry `scroll-mt-[190px]` (also
    replicated by hand as `scrollToToday`'s `STICKY_HEADER_OFFSET`, since
    its own scroll animation sets `scrollTop` directly rather than going
    through a native API that would read `scroll-margin` for it) so
    jumping to today lands below the sticky bar instead of underneath it.
- **Training modules**: `nk_training_modules` (`title`, `explanation`) is
  a reusable library of session plans a coach or admin authors. Each
  plan is an ordered sequence of `nk_training_module_items`
  (`module_id`, `position`, `item_type` — `exercise` or `rest`, `name`,
  `explanation`, `video_url`, `image_url`, `sets`, `reps`,
  `duration_seconds`, `distance_meters`). Once a session exists, its
  exercises are changed one at a time (`PATCH`/`DELETE
  /:id/items/:itemId`, `PUT /:id/item-order`), never as a whole list:
  scheduled events point at these rows and lose an exercise's picture,
  video and dose when one is written anew. `PATCH /:id` refuses `items`
  (`409`) for that reason; only an app from before December 2026 sends
  them. The editor saves through `useSessionSaves`
  (`app/src/hooks/useSessionSaves.ts`): only the fields that changed, so
  that two coaches in the same session don't undo each other's work, and
  what doesn't get through goes along with the next change that does. An
  exercise the app adds gets a name from the app (`app_key`, "new-…"),
  which works in place of its id. Requests list the ones that may not have
  arrived yet as `added`, and the server adds those that are missing, so
  nothing waits for an answer and nothing is added twice. An
  `exercise` item carries its own name/explanation/optional video and/or
  image link, and is measured by `sets`+`reps`, `duration_seconds`
  (time), or `distance_meters` (e.g. a 400m sprint or 5000m run); a
  `rest` item just carries `duration_seconds`. The wizard's "Measured by" select
  (`ItemStageContent`'s `"measure"` stage) picks which of the three the
  "details" stage that follows asks for. Osu can write more than that
  ("3 × 30 s", a rest with an explanation): the wizard then shows those
  fields too and keeps them until the type or measure is changed
  (`fieldsInUse`). Validation is lenient — only
  `item_type` is required, so a plan (including an exercise's name) can
  be built up field-by-field without every in-progress item needing to
  be fully filled in yet — but `sets` (max 50), `reps` (max 1000),
  `duration_seconds` (max 6 hours), and `distance_meters` (max 100km)
  are all bounded, both client-side (input `max`) and server-side, to
  catch nonsensical values.
  `api/src/routes/trainingModules.js` — `GET` is open to any
  authenticated user (used by the Schedule item picker),
  `POST`/`PATCH`/`DELETE` require `authorize("coach")` (coach or admin).
  A `training` item can optionally link to one module via
  `training_module_id`. `admin/TrainingModules.tsx`'s default export is
  `TrainingModulesManager` (library management, `TrainingModuleView`,
  `app/src/components/TrainingModuleView.tsx` — shared with the Schedule
  reading view below, so a linked module looks identical whether you're
  viewing it from the library or from a training event/item) - coach/
  admin only (`roles={["coach"]}` in `App.tsx`, `is_admin` bypasses as
  usual); the module *library* isn't athlete-facing. There used to also
  be an athlete-facing `AthleteTrainingLog` (a bottom-nav "Training" tab
  showing a personal, today-centered log with its own quick-add
  composer that just `POST`ed a plain `training`-type event) - removed
  since it only duplicated what the Schedule page already does; training
  is now entered exclusively through Schedule, same as everything else.
  For editors of the module library, the page surfaces any save failure
  (bad bounds, network error) via a `Toast`, since every field edit
  auto-saves immediately and previously failed silently.
- **Creating a module is a step-by-step wizard whose steps are the
  exercise/rest items only** (`admin/TrainingModules.tsx`). General info
  (Title/Explanation/Type) is a screen of its own before step 1, not
  counted in the step total — the caption just reads "General info"
  there, and switches to `Step {itemIndex+1} of {items.length} ·
  {stageLabel}` once past it. Each item is itself broken into small,
  lazily-revealed stages rather than one long field list —
  `stagesFor(item)` returns `["type", "name", "measure", "details",
  "media"]` for an exercise (pick exercise-vs-rest first, since that
  decides everything downstream; then name/explanation; then how it's
  measured; then the sets-or-duration fields that choice implies; then
  optional video/image last) or just `["type", "details"]` for a rest
  item (straight from type to its one duration field — it has no name,
  measure choice, or media). `ItemStageContent` renders one stage's
  fields at a time and is shared by both the create wizard and the
  edit-flow's per-step editor below, so the stage markup exists once.
  Navigation is split across two rows: a top row of icon buttons
  (`IconBtn`, matching the app's existing emoji-icon conventions) for
  ← Back / → Next (walk one stage at a time, crossing into the next
  item once the current one's stages run out, or back into the
  previous item's last stage, or back onto General Info from item 1's
  first stage) and ✓ Finish (submits everything gathered so far from
  any point, not just the end); and, only while a step is open, a
  second row of two labeled text buttons — a bare "+" icon there read
  as unclear, so **+ Add step** and **🗑 Remove step** spell out what
  they do. Add step always appends a brand new blank item and jumps
  straight to its first (type) stage regardless of which stage/item
  you're currently on (a genuinely new item's type isn't decided yet,
  so it still needs asking); Remove step deletes the current item
  outright (dropping back to General Info if it was the last one
  left). All wizard state lives inside `CreateModuleWizard` itself and
  it's only mounted while the create drawer is open, so each open
  starts fresh with no reset boilerplate needed in the parent.
  **Fixed: switching stages/items showed the previous one's stale field
  values.** The stage fields are uncontrolled (`defaultValue` + `onBlur`,
  matching every other auto-saving form in the app) so mid-edit
  keystrokes don't fight the cursor — but that means React won't
  refresh their displayed value when a *different* item or stage swaps
  into the same position without unmounting. `<ItemStageContent
  key={`${itemIndex}-${stage}`} .../>` forces a remount on every
  stage/item change so the fields always reflect what's actually being
  edited, never leftover DOM state from the previous screen. While a
  step is open (any stage other than General Info), a persistent
  `<h2>` above the stage caption always shows that step's own name
  ("Front kick", or "Rest", or "New exercise" for one not yet named) so
  it stays obvious which exercise you're editing no matter how many
  stages deep you are.
- **Editing an existing module always jumps straight into the wizard
  too** — tapping a module in the list opens `EditModuleWizard`, the
  same general-info-then-stage-by-stage flow `CreateModuleWizard` uses
  (shares `stagesFor`/`ItemStageContent`/`IconBtn`), rather than a page
  where every item was open at once with drag-to-reorder handles
  alongside the general-info fields — mixing "edit a field" with
  "reorder everything" on one screen read as confusing. Every field
  auto-saves via `PATCH` the moment it's touched (the existing
  replace-all-the-`items`-array pattern for item fields, single-key
  patches for title/explanation/type), so there's no separate
  create-only "Finish" submit step — its ✓ button here just closes the
  drawer, since by the time you'd tap it everything is already saved.
  Unlike the create wizard, the edit flow's footer content differs by
  stage rather than always showing the same Back/Next/Finish row: the
  General Info screen shows only a **+ Add activity** button (adding is
  the one activity-list action that isn't already available inline via
  `ActivitiesList`'s own 🗑/⠿ per-row controls, so it needed a footer
  button; Back/Next/Done and Remove activity would be redundant there
  since there's nothing to navigate to or remove yet), while an
  activity's own stage screens show the ← Back/→ Next/✓ Done row and
  drop **+ Add activity**/**🗑 Remove activity** entirely (adding jumps
  you into the new activity anyway, and removing one you're not
  currently looking at doesn't make sense from inside a different
  activity's screen — both actions live only on General Info now,
  reachable via ← Back). The module's own delete action also moved out
  of this drawer entirely, onto an icon-only `DeleteButton` on the
  module's own list row (see below) — full-module delete didn't need
  to live inside the same footer as per-activity navigation, and
  removing it freed the General Info screen to end with just the one
  clear "+ Add activity" action. Both the general-info and activity
  footers are laid out as a true flex child (`h-full flex-col` wrapper,
  `flex-1 overflow-y-auto` content pane, un-flexed footer) rather than
  `sticky bottom-0` — sticky only pins while scrolling past it, so on a
  short screen (few fields, no activities yet) the footer used to sit
  wherever the content ended, with a dead gap below it down to the
  drawer's true bottom edge; the flex layout keeps it flush against the
  bottom of the drawer regardless of content length, with a `border-t`
  divider separating it from the scrollable content above. The
  general-info screen no longer counts as a step, matching creation's
  convention. Each exercise/rest item is now
  called an **activity** in every user-facing string — the breadcrumb
  reads "Activity N of M" (was "Step N of M"), and the footer buttons
  read "Add activity"/"Remove activity" (were "Add step"/"Remove
  step"); internal identifiers (`insertActivity`/`removeActivity`/
  `selectActivity`/`activityError`) were renamed to match. "Step" is
  still the right word for the generic step-by-step-wizard *pattern*
  this flow uses (each stage screen is still a "step" in that sense) —
  it just wasn't the right word for what one of those steps actually
  *is*, and reusing it for both read as though they meant the same
  thing.
  **Activities list.** The General Info screen of both wizards also
  renders `ActivitiesList` — every item as a one-line row
  (`itemSummary`, "Oi-zuki — 3 × 10" or "Rest 1 min", the same line every
  other screen shows), with a 🗑 to remove without entering the
  item at all (not the ✕ used elsewhere for "clear/cancel" — a red X
  reads ambiguously next to an actual delete action) and a ⠿ drag
  handle to reorder. This is what makes the list at-a-glance and
  sortable again despite always jumping into the per-activity wizard
  rather than a free-form editable list — the two aren't mutually
  exclusive once the list only reorders/removes/opens rather than also
  hosting field edits. Tapping a row's label opens that activity, but
  starts at stage index 1 (`EXISTING_ACTIVITY_STAGE_INDEX`) — name-and-
  explanation for an exercise, the duration field for a rest — skipping
  the type stage, since an existing item's type was already decided
  when it was created and re-asking it first is just an extra tap;
  only a brand new item via Add activity still starts at stage 0.
  **Drag-and-drop, not ▲/▼ buttons** (a reversal of this app's own
  earlier stance — `NavTabsEditor` and this same list both originally
  used ▲/▼ specifically to avoid drag-and-drop's known touch problems):
  requested explicitly for this list, so it uses the same long-press-
  then-pointer-drag pattern as the Day view's timed-event rescheduling
  (`LONG_PRESS_MS` = 350ms arms the drag, `MOVE_CANCEL_PX` cancels the
  pending arm if the finger moves too far first — treating that as a
  scroll, not drag intent) rather than native HTML5 drag-and-drop,
  which is what actually caused the touch problems the ▲/▼ buttons were
  originally introduced to avoid — the long-press gesture itself was
  never the issue. The drag only arms from the ⠿ handle specifically,
  not the whole row, so the row's own tap-to-open target is never at
  risk of accidentally starting a drag. Reordering happens locally
  (`displayItems`, resynced from the `items` prop whenever no drag is
  active) as the drag crosses each row-height boundary, purely for live
  visual feedback; the parent's `onReorder` (which persists via `PATCH`
  in the edit wizard) fires only once, on release, rather than once per
  boundary crossed.
- **Fixed: the Back/Next/Finish/Add-activity/Remove-activity controls
  ran straight into the exercise fields above them with no visual
  break,** reading as part of the same form rather than navigation.
  Both wizards wrap that whole button block in a footer with its own
  `border-t` and `bg-white` — visually separated from the fields by the
  divider (the create wizard still uses `sticky bottom-0` for this; the
  edit wizard was later upgraded to the `h-full flex-col` layout
  described above for true bottom-anchoring regardless of content
  length, see "Fixed: the edit wizard's footer..." below). The
  whole-module delete action lives on the module's own list row (an
  icon-only `DeleteButton` in the tile's top-right corner, `absolute
  right-2 top-2 z-10` — the same overlay pattern `PostCard` uses for a
  social post's edit/delete pair) rather than inside the edit drawer at
  all, so it's never competing for attention with the activity-level
  Back/Next/Remove-activity controls the way it originally did when it
  lived in the same footer.
- **Fixed: the edit wizard's footer used to sit wherever the content
  ended rather than anchored to the drawer's bottom edge** — `sticky
  bottom-0` only pins an element once you've scrolled past its natural
  position, so on a short General Info screen (a module with no
  activities yet, say) the footer just trailed off after the last
  field, leaving a dead gap of empty space below it down to the
  drawer's true bottom. `EditModuleWizard`'s root now uses `flex h-full
  flex-col` with the scrollable fields in a `flex-1 overflow-y-auto`
  pane and the footer as an un-flexed final child, so the footer is
  always flush against the bottom of the drawer no matter how little
  content is above it. The footer's own content also now differs by
  stage instead of always showing the same row: General Info shows
  only **+ Add activity** (adding an activity is the one action
  `ActivitiesList`'s own inline 🗑/⠿ controls don't already cover), and
  an activity's own stage screens show only ← Back/→ Next/✓ Done — **+
  Add activity**/**🗑 Remove activity** were dropped from the activity
  screens entirely, since both actions are reachable from General Info
  (Add jumps straight into the new activity; removing one already has
  its own 🗑 on that activity's row in `ActivitiesList`) and duplicating
  them on every activity screen was redundant.
- **Fixed: an activity's own stage screen didn't show how many activities
  the module had, or how far into that activity's own stages you were.**
  `EditModuleWizard`'s per-activity header now renders the activity's
  name followed by the module's total activity count in parentheses
  (`Push ups (2)`), with a `{stageIndex + 1} of {stages.length}` caption
  in small text below it — replacing the old single-line `Activity N of
  M · {stageLabel}` caption (which conflated "which activity" with
  "which stage" in one string). **Fixed: closing an activity's stage
  screen — via ✓ Done or the drawer's own ✕ — exited straight to the
  training modules list instead of returning to General Info,** even
  though ← Back already handled this correctly one stage/activity at a
  time. ✓ Done now always calls `setOnGeneralInfo(true)` directly rather
  than the drawer-closing `onClose` it previously reused. The drawer's
  own ✕ (rendered by `Drawer` itself in the parent `TrainingModules`
  component, outside `EditModuleWizard`) needed the same fix but has no
  visibility into the wizard's internal stage state, so `onGeneralInfo`/
  `setOnGeneralInfo` were lifted out of `EditModuleWizard` into
  `TrainingModules` as controlled props (reset to `true` every time a
  module row is opened, replacing the free reset `useState(true)`
  previously got from the wizard's `key={editing.id}` remount): the
  parent's `Drawer onClose` now checks this lifted flag and returns to
  General Info instead of closing when an activity is open, only
  actually closing the drawer once General Info itself is showing.
- **Training module types.** A shared, admin-managed lookup
  (`nk_training_module_types`: `id`, `name`, `icon`, `bg_color`) — same
  shape as `nk_event_types` (icon + color, see below) — for tagging a
  module with a category (Cardio, Strength, Plyometrics, Explosive,
  Flexibility, Balance, Technique, Endurance seeded as a starting list;
  admin can add more via its own page). `nk_training_modules.type_id`
  references it (`ON DELETE SET NULL`, so deleting a type in use un-tags
  rather than blocking or cascading). `api/src/routes/trainingModuleTypes.js` -
  `GET` open to any authenticated user, `POST`/`PATCH`/`DELETE` admin-
  only (no natural per-record scoping like clubs have, matching
  `karateStyles.js`/`katas.js`). `admin/TrainingModuleTypes.tsx` is a
  list+drawer (`/admin/training-module-types`,
  admin-only, "Manage training types" tile in `More.tsx`'s Admin
  section alongside Katas/Karate styles). A `TypeSelect` dropdown
  (shared between the wizard's step 0 and the existing module's edit
  drawer) lets a module optionally pick one type; `TrainingModuleView`
  (the shared read-only view) renders it as a small badge above the
  explanation, and the admin list row shows it as a `Badge` next to the
  title.
- **Training icon inheritance chain**: a schedule entry's leading icon
  can now come from three levels instead of only its event type -
  `nk_training_module_types.icon`, `nk_training_modules.icon`, and
  `nk_events.icon` (added earlier for the standalone per-event override)
  - resolved in priority order: event icon > module icon > module type
  icon > event type icon (`inheritedIcon()`/`eventTypeInfo()` in
  `Schedule.tsx`). Both new `icon` columns are nullable `VARCHAR(8)`,
  validated the same way as the event-level one; a type's icon is
  seeded with a best-effort default per standard type (Cardio 🏃,
  Strength 🏋️, Plyometrics 🦘, Explosive ⚡, Flexibility 🤸, Balance 🧘,
  Technique 🥋, Endurance ⏱️ - only backfilled where `icon IS NULL`, so
  it never clobbers an admin's own edit on a rerun) and freely editable
  afterward from the same `admin/TrainingModuleTypes.tsx` page. A module
  without its own icon inherits its type's icon (`moduleIcon()` in
  `TrainingModuleView.tsx`); `trainingModules.js`'s `MODULE_QUERY` joins
  in `tmt.icon AS type_icon` alongside the module's own `icon` so the
  frontend can resolve the fallback without a second lookup. Both admin
  pages (`TrainingModuleTypes.tsx`, `TrainingModules.tsx`) get a plain
  "Icon (optional)" text input following the same bare-emoji convention
  as `admin/EventTypes.tsx`; the module's icon input placeholder-hints
  its selected type's icon, and the event drawer's icon input hints the
  full inherited icon (through the module too, not just the type) via
  `inheritedIcon()`, so a user always sees what they'd be overriding.
- **Media uploads**: `video_url`/`image_url` on an exercise item accept
  either a pasted link or an uploaded file, via `MediaField` — a shared
  component in `components/ui.tsx` (also used for athlete/coach photos,
  see below) — in `admin/TrainingModules.tsx`. A pasted YouTube link
  renders an embedded player preview; any other video/image URL
  (including an uploaded file's own URL) renders a native
  `<video>`/`<img>` preview. Uploading posts multipart form data to
  `POST /api/uploads` (`authorize("coach")`, image/video mimetypes only,
  50MB cap) via `multer`, which saves to `api/uploads/` (gitignored —
  persists across `git pull` deploys since it's untracked, unlike the
  frontend `dist/` build) and returns `/api/uploads/files/<uuid>.<ext>`;
  that path is served back by the same router's `express.static`, gated
  by the router's `authorize()` so only logged-in users can view a
  module's media, matching the module list's own read gating. Nginx's
  `client_max_body_size` (`nginx/nadakarate.com.conf`) must be at least
  as large as multer's 50MB cap — it isn't part of the automated deploy,
  so bumping it requires a manual `sudo nginx -s reload` on the server
  after updating `/etc/nginx/sites-available/nadakarate.com`. The `/api/`
  location also needs its `^~` modifier: without it, nginx prefers a
  matching *regex* location over a plain prefix one, so the static-asset
  cache rule below (`location ~* \.(js|css|png|...)$`) would otherwise
  intercept any uploaded `/api/uploads/files/*.png` (or `.jpg`/`.gif`/
  etc.) before it reaches the proxy, 404ing the image instead of serving
  it — this bit us in production once already; don't drop the `^~` when
  touching this file.
- **`MediaField`'s image mode has no URL-paste field at all** - unlike
  video (where pasting a YouTube link is the common case), every image
  on this app comes from an upload or the camera, so `kind="image"`
  renders just the photo itself (or an empty dashed-border "📷 Add
  photo" tap target) with two small floating icon buttons overlaid in
  its corner once a photo is set: 🗑 clears it back to that empty state,
  ✏️ reopens the same picker as tapping the empty state does. Both open
  a small `Modal` action sheet ("📷 Take photo" / "🖼 Choose from
  library") backed by two hidden file inputs pointed at the same
  `handleFile` - the only difference between them is the `capture`
  attribute, which is what actually steers a mobile browser toward the
  camera app instead of the photo library. **Fixed: tapping "Choose
  from library" reopened the action sheet it had just closed.** The
  image-mode markup used to be wrapped in the shared `Field` component,
  which renders a real `<label>` - clicking any descendant of a label
  can make the browser also replay a click on the label's *implicitly
  associated* control (its first labelable descendant), and here that
  was the empty-state "Add photo" button, whose own handler reopens the
  picker. Image mode now renders its own plain `<div>` + `<span>` for
  the field label instead of going through `Field`, since its several
  explicit tap targets don't need or want a wrapping label's implicit
  click-forwarding. (`kind="video"` still uses `Field` as before -
  a single text input has no such conflict.)
- **Katas**: `nk_katas` (`name` unique, `style`, `wkf_number`) is an
  admin-managed reference list, seeded via migration with the full
  official WKF Kata Name/Order List — 102 kata names numbered 1-102 in
  a single alphabetical sequence spanning all styles (not per-style
  numbering). `style` is a free-text tag applied only to the subset of
  katas the app also uses elsewhere (Shotokan/Goju-ryu/Shito-ryu/
  Wado-ryu); it's independent of `wkf_number` and fully correctable via
  the admin Katas page. `api/src/routes/katas.js` — `GET` and `POST`
  open to any active authenticated user (an athlete/coach can add a
  kata missing from the catalog straight from the Kata tracker page,
  see below), `PATCH`/`DELETE` stay `authorize.requireAdmin` so the
  shared catalog's official names/WKF numbers can't be rewritten by
  whoever just wants to log a performance. A `kata_performance`
  item links to one kata via `kata_id`; picking a kata in `Schedule.tsx`
  shows its WKF number and style in the picker ("3. Kanku Dai
  (Shotokan)") and auto-fills the item's (still-editable) title with the
  kata's name.
- **Karate styles**: `nk_karate_styles` (`name` unique) is an
  admin-managed reference list, seeded with the same four style names
  already used on `nk_katas` (Shotokan, Goju-ryu, Shito-ryu, Wado-ryu) —
  admins can add more via the admin Karate Styles page.
  `api/src/routes/karateStyles.js` — `GET` open to any authenticated
  user, `POST`/`PATCH`/`DELETE` `authorize.requireAdmin`. Athletes and
  clubs can each select one or more styles: `nk_athlete_styles`
  (`athlete_id` + `style_id`) and `nk_club_styles` (`club_id` +
  `style_id`) are many-to-many join tables, each replaced as a whole
  unit via `PUT /api/athletes/:id/styles` (admin/coach only — self-view
  shows styles read-only, same as the rest of an athlete's profile) and
  `PUT /api/admin/clubs/:id/styles` (`isClubAdmin`-gated, same as club
  athlete/coach membership).
- **Coach roles**: `nk_coaches.role` remains a free-text column, but the
  set of role names offered in the UI is now admin-managed rather than
  hardcoded — `nk_coach_roles` (`name` unique), seeded with the two
  values already in use ("head coach", "assistant"). Admins can add more
  (e.g. "fitness coach") via the admin Coach Roles page.
  `api/src/routes/coachRoles.js` — same shape as `karateStyles.js`:
  `GET` open to any authenticated user, `POST`/`PATCH`/`DELETE`
  `authorize.requireAdmin`. `admin/Coaches.tsx`'s role `<select>` (both
  create form and edit drawer) is now populated from this list instead
  of a hardcoded array.
- **Coach styles**: coaches can now select one or more karate styles,
  same as athletes and clubs — `nk_coach_styles` (`coach_id` +
  `style_id`, many-to-many), replaced as a whole unit via
  `PUT /api/admin/coaches/:id/styles` (admin-only, matching the existing
  admin-only gate on all other coach mutations; `GET` open to `admin`/
  `coach` same as the rest of a coach's record).
- `api/src/utils/permissions.js`'s `isEventEditor(user, eventId)` gates
  every route in `api/src/routes/events.js`: true for `is_admin`; for
  `role === 'athlete'`, true if they're one of the attached athletes;
  for `role === 'coach'`, true if they share a club (via
  `nk_coach_clubs`/`nk_athlete_clubs`) with *any* attached athlete.
- Creating/reassigning athletes on an event (`POST /api/events`,
  `PUT /api/events/:id/athletes`) resolves who can be attached the same
  way: an athlete's own event is always forced to just themselves
  (client-supplied `athlete_ids` is ignored) — a plain athlete has no
  access to any athlete directory anywhere in this app, so the
  athlete-picker UI is hidden entirely for them. A coach must share a
  club with every athlete they attach (403 otherwise); admin is
  unrestricted.
- Frontend: `Schedule.tsx` (previously an empty placeholder) — list +
  drawer, same conventions as `Clubs.tsx`. The event detail drawer
  contains a nested "Itinerary" section for items, managed inline
  (tap-to-expand-in-place) rather than a second stacked `Drawer` — see
  the note in `CLAUDE.md`. The add-item form additionally exposes a
  "Repeats" control (none/daily/weekly + until date + weekday chips for
  weekly) and, depending on `item_type`, a single-select training-module
  or kata picker (same search-box pattern as the athlete picker).
  `admin/TrainingModules.tsx` and `admin/Katas.tsx` are separate
  list+drawer admin pages (reachable from `More.tsx`, `coach`+admin and
  admin-only respectively) for managing the underlying libraries.
- **Training modules: archiving instead of list-row deletion, a type
  filter/grouping drawer, and per-type colors.**
  `nk_training_modules.archived` (boolean, default `false`) hides a
  module from the default list without losing it or breaking any
  event/item that still links to it. The list row's icon-only action
  (`admin/TrainingModules.tsx`) is an archive/unarchive toggle (📦 / 📤, a
  plain `PATCH { archived }` via `useSessionSaves`) rather
  than a delete — archiving is reversible so it needs no confirm step,
  unlike `DeleteButton`. Actual deletion moved into `EditModuleWizard`'s
  general-info screen as a full `DeleteButton` (not `iconOnly`), the only
  place it's reachable from now, and is refused (`409`, "Used by 3
  upcoming events and 1 programme. Archive it instead.") for a module
  that an event which isn't over yet or a programme uses (`usedBy`,
  `trainingModules.js`). An archived module's row content area
  also gets a `bg-stone-100` tint (vs. plain white otherwise) so archived
  status is visible on the tile itself, not just via its "Archived"
  `Badge`.
  `nk_training_module_types.bg_color` (`VARCHAR(7)`, default `'#78716c'`,
  best-effort distinct defaults seeded for the standard types) gives
  training module types the same color field as `nk_event_types` —
  `admin/TrainingModuleTypes.tsx` got the identical Icon+Color
  (`grid-cols-2`, `<input type="color">`) treatment as
  `admin/EventTypes.tsx`, plus the same colored-circle list row.
  A funnel-icon button next to `AddButton` opens a "Filter training
  modules" `Drawer` — mirrors Schedule's own type-filter drawer: a "Show
  archived" checkbox (unioned with the archived-hides-by-default
  behavior above, not just backend-side), a "Group by type" checkbox
  (view-only, doesn't count toward the header's active-filter badge), a
  "Clear type filters" button once any are selected, and a `grid-cols-2`
  of icon-left pills (icon in a small circle on the left, name text
  beside it, rather than Schedule's own vertical icon-over-label squares
  — reads better for module type names) built from
  `admin/TrainingModuleTypes.tsx`'s type list, each tap toggling that
  type in/out of a multi-select filter set, filling with the type's own
  `bg_color` when selected (same as Schedule's tiles, now that module
  types carry a real color instead of a flat fallback). When grouping is
  on, `filtered` modules are bucketed by `type_id` (an explicit "No type"
  bucket for `null`) into labeled sections instead of one flat list, each
  headed by an `<h2>` using the same classes as Schedule's own date-group
  headers (`text-sm font-semibold text-stone-600`) so the global `h2`
  rule (Oswald, uppercase, tracked) gives both an identical look. The
  list row itself also borrows Schedule's visual language when *not*
  grouped: `moduleIcon(m)` (or a generic 🏋️ fallback) sits in a segment
  capping the left end of the row, angle-cut with the same `clipPath:
  "polygon(0 0, 100% 0, 78% 100%, 0 100%)"` and drop-shadow Schedule uses
  for its own event rows, colored by `m.type_bg_color` (falling back to
  `#78716c` for a module with no type) — a non-swipeable cousin of
  Schedule's chevron icon segment, since these rows have no swipe
  actions, but with the same angled cut and per-type color Schedule's
  rows have (`ModuleRow`'s `showIcon` prop gates whether it renders at
  all; the surrounding content div's `-ml-3 rounded-sm` only applies
  when it does, so the tucked-under overlap matches Schedule's own
  layout exactly). When grouped, each row passes `showIcon={false}`
  instead, since the section header's own icon already carries that
  context and repeating it on every row underneath would be redundant.
  Finally, the whole filter state (`typeFilters`, `showArchived`,
  `groupByType` — but not the search box, which is a one-off lookup)
  round-trips through `localStorage` (`trainingModulesFilters`, read via
  a lazy `useState` initializer and written back on every change) so it
  survives a page refresh instead of resetting.
- **Squads, groups, and venues**: club-scoped structure, distinct from
  the global-reference-list model used by katas/karate styles/coach
  roles above. `nk_squads`/`nk_groups` (`club_id` FK, `name`) each have a
  join table (`nk_squad_athletes`/`nk_group_athletes`) recording which
  athletes belong; both are managed only by that club's admin (coaches
  with `is_admin: true` in `nk_coach_clubs`, or a global admin) via
  `api/src/utils/clubCollections.js`'s `registerClubCollection` — a
  shared helper registering the full CRUD + `PUT .../athletes`
  (the whole membership at once) route set once, called twice in
  `api/src/routes/clubs.js` (once for squads, once for groups) since the
  two are structurally identical. `nk_venues` (`club_id` nullable —
  `NULL` means a global venue) is either admin-managed globally
  (`api/src/routes/adminVenues.js`, mirrors `karateStyles.js`: `GET` open
  to any authenticated user, `POST`/`PATCH`/`DELETE`
  `authorize.requireAdmin`) or club-manager-managed
  (`/api/admin/clubs/:id/venues`, `isClubAdmin`-gated writes, alongside
  the squads/groups routes in `clubs.js`). All three are edited inline in
  the club detail drawer in `admin/Clubs.tsx` (`ClubCollectionSection` for
  squads/groups — accordion rows, tap to expand into a name field +
  `MemberEditor` + `DeleteButton`, "+ Add" beside the heading reveals an
  inline create form above the list, matching `CLAUDE.md`'s nested-line-items convention;
  `ClubVenuesSection` is the same accordion shape with name/address/notes
  fields instead of a membership picker) — there's also a standalone
  `admin/Venues.tsx` (list+drawer, admin-only route) for managing global
  venues outside any specific club.
  Since a coach or athlete's Schedule view spans every club they belong
  to, three read-only cross-club visibility endpoints feed its pickers:
  `GET /api/squads`, `GET /api/groups` (`api/src/utils/
  visibleCollections.js`'s `registerVisibilityRoute` — admins see every
  club's, coaches see only clubs they belong to via `nk_coach_clubs`,
  anyone else gets `{squads: []}`/`{groups: []}`) and `GET /api/venues`
  (every global venue plus — for a coach — their own clubs' venues, or
  every club's for an admin; readable by any authenticated user, unlike
  squads/groups, since seeing a venue's address isn't sensitive the way
  athlete-roster membership is). That list is only for *choosing* a
  venue: an opened event brings its own along (`event.venue`, see
  `venueOf` in `events.js`), or its athletes, who aren't given their
  club's venues to choose from, wouldn't see where it is. `nk_events`
  gained a nullable `venue_id`
  FK (`ON DELETE SET NULL`) *alongside* the pre-existing free-text
  `location` column, not replacing it — `Schedule.tsx`'s create form and
  `EventDetail` edit mode show a `SingleSelectPicker` for venue right
  under the plain Location input; the read-only view prefers the linked
  venue's name/address when set, falling back to the free-text location.
  The athlete picker in both the create form and `EventDetail` gains a
  `GroupQuickAdd` row above it — one chip per visible squad/group,
  labeled with its club name; tapping a chip bulk-adds every athlete in
  it (never removes) to the selection, leaving the existing
  add/remove/search picker underneath for fine-tuning.
- **Venue contact info + free address lookup.** `nk_venues` gained
  `contact_name`/`contact_phone`/`contact_email` — a single on-site
  contact per venue (a facility manager, front desk, etc.), not a list,
  so plain columns rather than a join table. Both venue-editing surfaces
  (`admin/Venues.tsx`'s create/edit drawer, `ClubVenuesSection`'s
  accordion) grew the three fields alongside name/address/notes; `PATCH`
  on both `adminVenues.js` and `clubs.js`'s venue sub-route switched from
  `COALESCE`-based updates to the presence-based dynamic `SET` clause
  pattern (`key in req.body`) other PATCH handlers already use, so
  explicitly clearing a contact field (`null`) actually clears it instead
  of being indistinguishable from an omitted one. `GET /api/venues` (the
  cross-club Schedule picker) and `Schedule.tsx`'s read-only venue display
  also surface the contact info, shown as a second line under the
  address when any of the three fields are set. The contact at a club's
  own venue is somebody's own number, so athletes and guardians aren't
  sent that one; the contact at a shared venue is for everyone.
  The Address field itself (`AddressField`, `components/ui.tsx`) is a
  drop-in replacement for a plain `<input>` — same `value`/`onChange`
  contract as `MediaField`, same auto-save-on-blur behavior for whatever
  gets typed — that also debounces (400ms, 3+ chars) a lookup against
  `GET /api/geocode` and shows matching addresses in a dropdown; picking
  one fills the field immediately (an onBlur equivalent) rather than
  requiring the field to also be blurred. `geocode.js` proxies OpenStreetMap's
  Nominatim search API rather than calling it from the browser: Nominatim
  needs neither an API key nor per-admin configuration (unlike Brave
  Search's `nk_settings`-backed key), but its usage policy requires a
  descriptive `User-Agent` (which `fetch` from a browser can't set) and
  caps usage at roughly one request/second — both far easier to guarantee
  from one server process (a hardcoded `User-Agent` plus an in-memory
  `lastRequestAt` throttle) than from every client's browser.
- **Grades**: belts and grades are unified into one concept.
  `nk_grade_levels` (`kind` `'kyu'|'dan'`, `rank_order` — a flat ascending
  beginner→advanced scale spanning both kinds, `name`, `belt_color`,
  nullable `club_id`) replaces the old free-text `nk_athletes.belt`
  column (migrated: backfilled to the lowest-ranked standard grade
  sharing that belt color, then dropped) with `nk_athletes.grade_id`
  (`ON DELETE SET NULL`). `club_id IS NULL` rows are the standard list,
  seeded with a typical 9-kyu (9th→1st, white→brown) + 10-dan
  progression and conventional belt colors; `club_id` set means that
  club's own override list, which *replaces* (not merges with) the
  standard list for that club's athletes — same override relationship as
  club karate styles. Two partial unique indexes
  (`... WHERE club_id IS NULL` / `... WHERE club_id IS NOT NULL`) keep
  names unique within each scope without treating the seed's repeated
  `NULL` club_id as distinct rows (Postgres's default `UNIQUE` behavior,
  which would otherwise let the seed insert duplicate on every
  migration re-run).
  Three route files mirror the venues split: `api/src/routes/
  adminGrades.js` (global list only, `GET` open to any authenticated
  user, `POST`/`PATCH`/`DELETE` `authorize.requireAdmin`, mounted at
  `/api/admin/grades`), club-scoped override CRUD alongside the venues
  block in `clubs.js` (`isClubAdmin`-gated writes, mounted under
  `/api/admin/clubs/:id/grades`), and `api/src/routes/grades.js` (`GET`
  only, combined visibility for pickers — every standard grade plus each
  visible club's overrides: an admin sees every club's, a coach sees
  their own clubs', and — unlike venues/squads/groups — an *athlete*
  also sees their own clubs' overrides too, via `nk_athlete_clubs`, so
  their self-profile can still resolve their own grade's name/color even
  under a club-specific list). `Grades.tsx` (previously an empty
  placeholder) reads this combined endpoint: standard grades grouped
  into Kyu/Dan sections with a `BeltSwatch`, a short piece of belt, per
  row (`ui.tsx`, backed by a shared `BELT_COLOR_HEX` map), any visible
  club overrides listed read-only underneath grouped by club name
  (management happens in that club's own drawer, not here), and — admin
  only — the standard rows become tappable to edit/delete, plus an
  `AddButton` to create new ones. `admin/Clubs.tsx`'s club drawer gained
  a `ClubGradesSection` (same accordion shape as squads/groups/venues)
  for managing that club's override list. Athletes no longer pick a
  belt from a plain `<select>` — `Athletes.tsx`'s create/edit forms and
  list rows use the shared `Picker` (single-select, matching `CLAUDE.md`'s
  picker convention, with a `BeltSwatch` per result) bound to `grade_id`. `belt_color` isn't a plain flat color for every grade —
  a few (early beginner grades some federations insert between two main
  colors, or brown-belt sub-ranks marked by stripe count) are a base
  color plus a contrasting stripe. `ui.tsx`'s `BELT_STRIPES` map flags
  those, and `beltLook` says how to draw them: a second colour runs along
  the belt, a brown belt's stripes are white tape across its end. Three
  places draw a belt from it: `BeltSwatch`; `BeltEnd`, the right edge of
  an athlete's row in `Athletes.tsx`; and the edge of the photo on a
  profile (`BeltEdge`, `AthleteSocialProfile.tsx`; without a grade, a thin
  line in the photo's colour). The grade's name is always beside it: the
  colour is never the only thing that says it. `BELT_COLOR_OPTIONS` (also `ui.tsx`) is the one
  shared `{value, label}` list every belt-color `<select>` in the app
  (`Grades.tsx`, `admin/Clubs.tsx`'s `ClubGradesSection`) renders from,
  so the option list and its display labels can't drift between pages.
- **Grading records**: `nk_grades` (already existed, unused, since the
  original scaffold) is now the athlete grading-history table: one row
  per graded attempt, tying an `athlete_id` to the `grade_id` they were
  attempting, whether they `passed`, and optional `grading_body`/
  `examiner`/`next_grade_due`/`event_id` (nullable link to the Grading
  event/session it happened at) /`recorded_by_coach_id` (who recorded
  it). `POST /api/athletes/:id/gradings` (coach/admin) inserts a record
  and, when `passed` (default `true`), also updates the athlete's
  current `nk_athletes.grade_id` in the same transaction — recording a
  grading *is* how an athlete's current grade changes now, there's no
  separate "just edit the grade field" flow for a real promotion (the
  grade picker on the athlete's edit form is still there for direct
  correction, e.g. fixing a data-entry mistake, without going through
  the grading-history flow). `GET /api/athletes/:id/gradings` is
  readable by coach/admin/the athlete themself (same `isSelf` pattern as
  `GET /api/athletes/:id`); `DELETE .../gradings/:gradingId` removes a
  single history entry (coach/admin) without reverting the athlete's
  current grade. `Athletes.tsx`'s edit drawer gained a
  `GradingHistorySection` — accordion rows (tap to expand into grading
  body/examiner/next-due-date + `DeleteButton`), a grade `Picker` inside
  an inline "Record grading" form (date, examiner, grading body,
  passed checkbox, next grade due). `AthleteSelfProfile.tsx` shows the
  same history read-only (no recording action) alongside the athlete's
  current grade.
- **Grading event type**: `"grading"` is one of the 11 standard
  `nk_event_types` keys (see the per-club schedule types section below) —
  a plain event/item type like any other, no dedicated fields of its own;
  the actual grading result is recorded separately via the athlete's
  Grading history, not on the event.
- **Competition results**: `nk_competition_results` — one row per
  recorded performance, tying an `athlete_id` to `competition_name`,
  `competition_date`, `location`, `rounds_completed`, `final_position`
  (`VARCHAR`, not an int/enum — placements aren't on one consistent scale
  across formats: "1st", "Gold", "Round of 16", "DNF" are all valid),
  `notes`, and `recorded_by_user_id`. Unlike gradings, this is a
  deliberate permission divergence: POST/PATCH/DELETE on
  `/api/athletes/:id/competition-results` allow the athlete themself (not
  just coach/admin) — a competition result is the athlete's own
  self-reported performance, not something requiring third-party
  certification. `event_id` and `event_item_id` are both nullable and
  mutually optional (no XOR constraint) — a result can stand alone, tie
  to a whole event, or tie to one nested itinerary item, since a
  competition can be either (see "Events and itinerary items share one
  type set" above). `GET /api/events/:id/competition-results`
  (`isEventEditor`-gated, the same trust level already governing the
  whole event view) returns every result tied to the event *or* to any of
  its items in one query; the frontend filters client-side by
  `event_item_id` to scope what's shown at each render site.
  `app/src/components/CompetitionResults.tsx` exports
  `CompetitionResultsSection` (athlete-scoped, accordion add/expand/
  delete, same shape as `GradingHistorySection`) — used in `Athletes.tsx`'s
  edit drawer and, as the one editable section on an otherwise read-only
  page, `AthleteSelfProfile.tsx` — and `EventCompetitionResults`
  (event/item-scoped), rendered in `Schedule.tsx`'s `EventDetail` for a
  whole competition event and in `ItemsSection` for an expanded
  competition-type item. Capturing a result for someone else (coach/admin)
  shows an athlete `<select>`; capturing your own (self-athlete) skips it
  and prefills your own profile automatically.
- **No standalone Competitions page.** There used to be a cross-cutting
  `Competitions.tsx` (`/competitions`) - a "see every competition result
  in one place" list+drawer view backed by a read-only rollup route
  (`GET /api/competition-results`, `api/src/routes/competitionResults.js`).
  Removed for the same reason as `AthleteTrainingLog` above: it was a
  second way to enter/browse results alongside Schedule, and everything
  now goes through Schedule exclusively. The athlete-scoped/event-scoped
  sections below (`CompetitionResultsSection`/`EventCompetitionResults`)
  are what's left - capturing or viewing a result in the context of one
  athlete's profile or one schedule item, via the existing
  `/athletes/:id/competition-results` endpoints.
- **Fixed: deleting a shared record left a blank post behind.** A post's
  four `share_*_id` columns (`nk_athlete_posts`) originally used
  `ON DELETE SET NULL`, so deleting the event/item/grading/competition-
  result it shared didn't touch the post itself - but `ShareBadge` has
  nothing left to render once the joined row is gone, so the post just
  sat in the feed as a bare header with no content, no photo, no way to
  tell what it used to be about. All four now use `ON DELETE CASCADE`
  instead, so deleting the shared record removes the post that shared it
  too (constraint names are Postgres's own default for an inline
  `REFERENCES` clause, so the migration drops-then-adds each by that
  known name, confirmed via `pg_constraint` before writing it).
- **Athlete social profile**: `nk_athletes.bio` (text) and
  `is_public_profile` (boolean, default false) plus `nk_athlete_posts` — a
  Facebook-style feed an athlete can post freeform notes to (`body`/
  `image_url`) or use to share something from their own history: a
  schedule event/item, a grading, or a competition result (`share_kind` +
  one of four nullable `share_*_id` columns, resolved via LEFT JOIN at
  read time rather than duplicated onto the post, so an edit to the
  underlying record stays reflected in the feed). Visibility is
  deliberately "other app users" not "the whole internet" — no
  unauthenticated public route exists for this; `GET
  /api/athletes/:id/social-profile` and `GET .../posts` are visible to
  self, any coach, any admin unconditionally (the same trust level they
  already have for the full athlete record), or to any other signed-in
  user only once the athlete has flipped `is_public_profile` on
  themselves — no coach/admin approval step, unlike account activation.
  Posting (`POST .../posts`) is self-only even for coach/admin (it's the
  athlete's own voice, not a third-party-certified record like a
  grading); sharing validates the referenced event/item/grading/result
  actually belongs to that athlete before allowing it. Editing a post
  (`PATCH .../posts/:postId` — `title`/`body`/`image_url` only, via the
  same presence-based dynamic `SET` clause every other `PATCH` in the app
  uses; the `share_*` link itself is fixed at creation time) is also
  self-only, same reasoning as posting. Deleting a post is self *or*
  admin (moderation). `GET .../shareable` feeds the composer's "share
  from schedule" picker (self-only, create-only — not shown when
  editing) with the athlete's own recent events/items/gradings/
  competition results.
  `app/src/components/AthleteSocialProfile.tsx` exports
  `AthleteSocialProfile({ athleteId, isSelf, editing?, onToggleEdit? })`,
  rendered full-bleed (call sites give it no padding of its own so its
  cover photo can reach the screen edges): a full-width photo banner
  (`nk_athletes.photo_url`, falling back to an initials `Avatar` when
  unset) with a diagonal-cut bottom edge (`clip-path: polygon(0 0, 100% 0,
  100% 82%, 0 100%)` — left corner full height, right corner cut to 82%,
  chosen over the mirrored cut so it clears the bottom-left name/belt
  overlay text, which is also capped at `max-w-[75%]` as extra insurance
  for long names) and the athlete's name overlaid in the app's header
  font (`font-display uppercase tracking-wide`, the same Oswald-based
  styling `h1`/`h2` get globally, applied explicitly here since this is a
  `span` not a heading element), then bio, then the feed. Posting is
  reached via a floating "+" (`position: fixed`, bottom-right, above the
  bottom nav) rather than an always-open composer — tapping it opens the
  composer inside a `Drawer`.
  **The hero scrim and bio section pick up a color theme sampled from the
  athlete's own cover photo** (`app/src/lib/colorPalette.ts`,
  `usePhotoPalette(photoUrl)`): a `<canvas>`-based extraction (no added
  dependency) downscales the photo, converts pixels to HSL, and buckets
  them into 24 hue buckets weighted by saturation (favoring vivid belt/gi/
  background colors over skin tones and white gi fabric) to find the
  dominant hue, falling back to the plain average when the photo is too
  neutral/grayscale to have one. From that hue it derives a small, always-
  readable palette — a dark shade for the hero gradient (with a WCAG-
  contrast-picked white/black for the name/grade text over it), a light
  tint for the bio section's background, and a darkened, readably-
  saturated shade for the bio text color — rather than using the raw
  extracted color directly, since a photo-sampled color has no contrast
  guarantee on its own. Extraction is cached per photo URL (module-level
  `Map`) and fails soft to the original neutral black-scrim look (no
  theming) if the photo host doesn't send CORS headers (tainted canvas) or
  there's no photo at all.
  **The athlete's own profile is view-only by default, and view mode
  shows only the hero photo, bio, and feed** — nothing else. A pencil
  button overlaid on the hero's top-right corner (shown only for
  `isSelf`) calls `onToggleEdit`; while `editing` is false, the
  cover-photo `MediaField` and bio textarea are replaced by plain styled
  read-only text, and the pencil becomes a "✓" (tap to finish editing).
  Right next to the pencil (same circular `bg-black/40 backdrop-blur`
  style, icon-only, no text label) is a 🌐/🔒 button that directly calls
  `togglePublic` to flip `is_public_profile` — unlike the pencil this
  isn't a mode toggle, it's a one-tap action available regardless of
  `editing`, since flipping a single boolean doesn't need a form. The
  same `editing` boolean is lifted to `Profile.tsx` (the only caller that
  ever renders `isSelf`) so it can simultaneously gate this component's
  fields *and*, on `Profile.tsx` itself, the "My profile" page title, the
  read-only `AthleteSelfProfile` card (grade/styles/DOB/etc., competition
  results, link-a-parent), and the "Account" form (first/last name,
  phone, DOB) — all three are omitted entirely (not shown as read-only)
  whenever `user.role === "athlete" && !editing`, and reappear, fully
  editable, as soon as `editing` is toggled on. A non-self view
  (`app/src/pages/AthleteProfile.tsx` at `/athletes/:id/profile`) never
  shows either icon and is always read-only, regardless of
  `editing`/`onToggleEdit` (both default to `false`/`undefined` there) —
  it shows the same hero plus the feed (no FAB), or a "This profile is
  private" message if the backend 403s.
  Reachable from an athlete's name in `Schedule.tsx`'s
  `AthleteStatusList` (any user sharing a schedule item with them) and
  from a "View social profile →" link in `Athletes.tsx`'s edit drawer
  (coach/admin).
  **Each post is edge-to-edge** (`PostCard`: no side border/rounding, just
  a bottom divider; the feed wraps its list in `-mx-4` to cancel the
  parent's padding) with an optional `title` (bold, above the body) and a
  self-only edit/delete icon pair absolutely positioned in the post's own
  top-right corner — edit (✏️) reopens the same `Composer` used to create
  posts (now pre-filled and PATCHing instead of POSTing, "Save" instead
  of "Post"), and delete reuses the shared `DeleteButton` in its new
  `iconOnly` form (🗑 only, no text/border pill) rather than a bespoke
  control, so it keeps the same confirm-modal double-confirmation every
  other delete in the app gets. The edit/delete icon pair is `z-10` so it
  reliably stacks above the header row immediately below it — that row's
  own cut-out-tab wrapper is a later, unpositioned sibling spanning the
  card's full width (via `-mx-4`), so without an explicit z-index it was
  intercepting clicks meant for the icons in their shared top-right
  corner despite rendering visually underneath them. The composer itself
  has a "Title" input plus a minimal Bold/Italic toolbar: the buttons
  wrap the textarea's current selection in `**`/`*` markers (a small,
  deliberately non-rich-text "WYSIWYG-lite" — no editor dependency, no
  HTML). `renderFormattedText` (`utils/formatText.tsx`) turns `**bold**`,
  `*italic*`, and `` `code` `` back into real elements at render time by
  parsing those patterns into React elements (never
  `dangerouslySetInnerHTML`, so a post body can't inject arbitrary
  markup) — shared with Osu's chat window (`Osu.tsx`) since Claude's
  replies routinely contain the same markdown even though nothing there
  prompts a user to type it, so without this its `**`/`` ` `` markers
  showed up literally instead of rendering.
- **Kata tracker** (`app/src/pages/KataTracker.tsx`, `/kata-tracker`):
  a self-service page for an athlete to log kata performances. The page
  no longer opens onto the full (100+ entry) `nk_katas` catalog — it
  opens onto the athlete's own `nk_athlete_tracked_katas` list (plain
  `(athlete_id, kata_id)` join table, `ON DELETE CASCADE` both ways,
  `GET`/`POST`/`DELETE /athletes/:id/tracked-katas[/:kataId]`,
  self-only like the rest of this athlete's own tracking data — not
  part of the optionally-public social profile below, so no
  `canViewSocialProfile` gate). Which katas to track is managed from a
  "Track katas" `Drawer` (`+` in the header) — the same search-box +
  full-list membership-picker shape as `admin/Clubs.tsx`'s
  `MemberEditor` (every kata in `GET /katas` shown, already-tracked ones
  flagged "✓ Tracked" in place rather than hidden, tap to untrack;
  not-yet-tracked "+ Track", tap to add), plus the same "add one missing
  from the catalog inline" affordance the picker had before (see the
  Katas bullet above) — creating now also tracks it in the same action.
  Tapping a tracked kata in the main list scopes the rest of the page to
  it: a read-only "From your calendar" pull of any
  `kata_performance` event/item already logged with matching `kata_id`
  for this athlete (`GET /athletes/:id/kata-log?kata_id=`, same
  visibility as the social profile below), and a "Performance posts"
  feed reusing `AthleteSocialProfile.tsx`'s existing `Composer`/
  `PostCard` (now exported) rather than a second posting UI — a photo
  or video (`MediaField` with `allowVideo`, previously photo-only there)
  plus the same Bold/Italic "WYSIWYG-lite" note. This is a fifth
  `share_kind` on `nk_athlete_posts` (`"kata"` + `share_kata_id`,
  `ON DELETE CASCADE` like the other four) alongside event/event_item/
  grading/competition_result — unlike those, a kata isn't something the
  athlete owns, so `POST .../posts` only checks the kata id exists
  rather than that this athlete has some prior claim to it.
  `GET .../posts` takes an optional `?kata_id=` to scope the feed to one
  kata. `Composer` takes an optional `fixedShare` prop for this case:
  the share is fixed at open time (no "Share from schedule" button, no
  ✕ to remove it) rather than picked from the athlete's own history.
  Since posting is self-only (same as the rest of the social profile),
  the page only works for the `athlete` role/identity — a coach or
  admin without a linked athlete profile sees a message pointing them at
  the profile switcher instead of a broken page; a coach who wants to
  *view* an athlete's kata posts already can, via that athlete's own
  social profile feed, since kata-tagged posts render there too
  (`ShareBadge` gained a `"kata"` case: 🥋 name, style, WKF #).
- **Voice notes on posts** (`Composer`/`PostCard`, `AthleteSocialProfile.tsx`):
  a new `nk_athlete_posts.voice_note_url` column alongside `image_url`,
  recorded via a `VoiceNoteRecorder` control in the composer (below the
  photo/video `MediaField`) using `MediaRecorder` - `uploads.js`'s
  `ALLOWED_MIME_PREFIXES` grew an `"audio/"` entry for this. While
  recording, the browser's own Speech Recognition
  (`SpeechRecognition`/`webkitSpeechRecognition`, feature-detected - not
  in TS's bundled `lib.dom.d.ts`, hand-rolled minimal types instead) live-
  transcribes into the note `body` textarea, the same field a typed note
  uses - there's no separate transcript column, since the point is
  filling in the note, not storing a second copy of it. No third-party
  transcription API/key: recording alone still works wherever
  `MediaRecorder` exists but Speech Recognition doesn't (notably Safari/
  iOS), the whole control just hides itself where `MediaRecorder` itself
  is unavailable. `PostCard` renders it as a plain `<audio controls>`,
  same treatment for every `share_kind` including the kata tracker above,
  since this lives in the shared `Composer`/`PostCard`, not anything
  kata-specific.
- **AscendAPI exercise import** (Training modules): a coach building an
  exercise item can search AscendAPI's ExerciseDB (RapidAPI) instead of
  typing/uploading name, explanation, video, and image by hand. Key
  storage mirrors the existing Brave/Osu pattern
  (`registerSecretRoutes("/ascendapi-key", "ascendapi_key",
  "ASCENDAPI_KEY")` in `settings.js`, admin-only, entered at **More →
  Configuration → AscendAPI key**). `api/src/utils/ascendApi.js` holds
  the shared key lookup + fetch wrapper against
  `edb-with-videos-and-images-by-ascendapi.p.rapidapi.com`, used by two
  routers: `api/src/routes/ascendApi.js` (admin-only raw passthrough
  backing that settings page's "Test connection" panel — kept as a
  standing debug tool, not just scaffolding) and
  `api/src/routes/exerciseSearch.js` (`coach`-authorized, the real
  feature) — `GET /exercise-search?name=&cursor=` normalizes AscendAPI's
  list response (`name` fuzzy-matches by relevance upstream, not a
  strict substring; cursor-paginated) down to just what a result row
  needs, and `GET /exercise-search/:exerciseId` fetches that exercise's
  detail and maps it onto `nk_training_module_items`' shape:
  `name`→`name`, `overview` + numbered `instructions[]`→`explanation`,
  `videoUrl`→`video_url`, `imageUrls["720p"]` (falling back to the plain
  `imageUrl`)→`image_url` — `sets`/`reps`/`duration_seconds` stay
  coach-entered since AscendAPI doesn't provide those. On the frontend,
  `admin/TrainingModules.tsx`'s `ExerciseImportDrawer` (search box +
  result list, tap a result to import) sits on the exercise-item
  wizard's existing "name" stage (`ItemStageContent`) behind an "🔍
  Import from ExerciseDB" button, and hands back
  `{name, explanation, video_url, image_url}` via the same `onChange`
  every other field on that stage already uses. The name/explanation
  inputs are normally uncontrolled (`defaultValue` + `onBlur`, matching
  the app's own field-saves-itself convention) so an import's `onChange`
  alone wouldn't visually update them — a local `importVersion` counter,
  bumped on every import, is used as part of their `key` to force a
  remount and pick up the new `defaultValue`; the "media" stage's
  `MediaField`s are already `value`-controlled so they update for free.
  Not configured yet → `exerciseSearch.js` returns 400 with a message
  the drawer shows inline rather than an error toast, so a club that
  hasn't set up a key just sees "ask an admin" text instead of a broken
  search box.
- **Events and itinerary items share one type set**: no more hardcoded
  `EVENT_TYPES`/`ITEM_TYPES` arrays — event and item types are now the
  per-club `nk_event_types` rows described below, and both event and item
  `type_` selects are populated from the same `eventTypes` list, filtered
  to the relevant `club_id`. A `kata_performance` event gets the same
  treatment a `kata_performance` item already had: `nk_events.kata_id`
  (mirrors `training_module_id`) plus a Kata `SingleSelectPicker` in both
  the create form and `EventDetail` edit mode that auto-fills the
  (still-editable) title.
- **Per-club custom + standard schedule types**: `nk_event_types`
  (`club_id` FK→`nk_clubs` `ON DELETE CASCADE`, `key`, `label`, `icon`,
  `bg_color`, `is_standard`, `UNIQUE(club_id, key)`) replaces the old
  hardcoded type enum entirely — every club gets its own editable list,
  seeded with 11 standard types (competition, squad_session, training,
  travel, time_off, seminar, training_camp, grading, rest, other,
  kata_performance) both historically (a one-time migration seed for
  every existing club) and going forward (`seedStandardEventTypes` util,
  called from `POST /admin/clubs` right after a new club is created).
  Standard rows can't be deleted (`DELETE /api/event-types/:id` 400s) but
  their `label`/`icon`/`bg_color` are freely editable; custom rows
  (`is_standard: false`) support full CRUD, gated by `isClubAdmin`
  (`POST`/`PATCH`/`DELETE`) — `GET` is open to any authenticated user
  since athletes need it to render their own schedule's colors/icons.
  `nk_events.club_id` (nullable FK→`nk_clubs` `ON DELETE SET NULL`) is
  resolved server-side on create (`resolveEventClubId`): an explicit
  `club_id` in the request body (validated against the requester's
  admin/coach-club permission), else derived from the first assigned
  athlete's own club membership — so the common single-club case never
  needs an explicit club picker in the UI. `isValidEventType(clubId,
  key)` gates every event/item type-touching write (event create/patch,
  item create/patch): checks that club's own `nk_event_types` row, or
  (when `clubId` is null — legacy/undetermined-club data) any
  `is_standard` row sharing the key, so old events keep rendering
  correctly. Events get a real DB-level composite FK
  (`nk_events_type_fk FOREIGN KEY (club_id, event_type) REFERENCES
  nk_event_types (club_id, key)`, automatically skipped by Postgres when
  `club_id IS NULL`); itinerary items don't carry their own `club_id`, so
  their type is validated at the app level only (via a join through the
  parent event), with graceful fallback rather than hard-blocking if a
  referenced type is later deleted.
  Managed from **More → Schedule types** (`admin/EventTypes.tsx`,
  `roles={["coach"]}` — `is_admin` bypass covers admins), the standard
  list+drawer page with a club switcher (hidden for single-club coaches,
  a search-`Drawer` `ClubPicker` for multi-club ones) and an Icon
  (emoji text input) + Color (`<input type="color">`) pair per type, plus
  an `icon_url` (`MediaField`, admin-uploaded, same pattern as
  `photo_url`/`video_url` elsewhere) that takes precedence over the plain
  emoji when set — shared with `nk_training_module_types` (same column,
  same `MediaField` in `admin/TrainingModuleTypes.tsx`).
  `typeInfo(eventTypes, clubId, key)` (`Schedule.tsx`) is the shared
  lookup every view uses to render a type's icon/icon_url/label/bg_color:
  exact `(club_id, key)` match → any `is_standard` row sharing `key` → a
  small hardcoded `FALLBACK_TYPE_LABELS`/`FALLBACK_TYPE_ICONS` map (no
  `icon_url` fallback - the hardcoded map is emoji-only), so a fetch
  failure or fully-undetermined-club event never renders blank.
  **Icon+bg strip**: every view (List, Day, Week, Month) renders a
  type's icon (via the shared `TypeIcon`, `ui.tsx` — `iconUrl` wins over
  `icon` when set, sized in px so an uploaded image and the emoji
  fallback occupy the same visual footprint; not usable inside a native
  `<select><option>`, which shows the name, see `typeOptionLabel`) on its `bg_color` as a
  small leading strip/badge — the same visual language the overdue `!`
  marker already used (a colored block occupying part of the tile) —
  with the overdue marker taking priority over the type strip whenever
  both would apply to the same event (no longer on List view rows, see
  "What a List view row says"). An event-level icon override
  (`nk_events.icon`, below) or a training-module-inherited icon are
  always plain emoji with no image of their own, so `eventTypeInfo`'s
  `icon_url` is only ever non-null on the final, type-level fallback -
  same reasoning covers `moduleIconUrl` (`TrainingModuleView.tsx`) for a
  training-module-type's own `icon_url`, which
  `admin/TrainingModules.tsx`'s list rows and grouped-by-type section
  headers render the same way.
- **Per-event icon override**: `nk_events.icon` (nullable `VARCHAR(8)`)
  lets a user override the leading icon for one specific schedule entry
  instead of always inheriting its event type's shared `nk_event_types`
  icon — e.g. flagging a single important training session without
  recoloring the whole "Training" type for the club. `POST`/`PATCH
  /api/events/:id` validate it's a string of 8 characters or fewer; an
  explicit empty string on `PATCH` clears the override back to `NULL`
  (falls back to the type icon) rather than being stored literally.
  `eventTypeInfo(eventTypes, event)` (`Schedule.tsx`) wraps `typeInfo`
  and swaps in `event.icon` whenever it's set, and every render site
  (list rows, Day/Week grids, Month cells) calls it instead of
  `typeInfo` directly so the override is honored everywhere the type
  icon would otherwise show. The create/edit drawers get a plain
  "Icon (optional)" text input (same bare-emoji-input convention as
  `admin/EventTypes.tsx`), placeholder-hinting the type's default icon,
  auto-saving on blur in edit mode like every other field.
- **Events can recur, the same way itinerary items already did**:
  `nk_events.recurrence_id` (mirrors `nk_event_items.recurrence_id`) plus
  a `repeat` object accepted by `POST /api/events`, reusing the exact
  same `resolveOccurrenceDates` helper items use (daily/weekly/monthly,
  interval, weekday/day-of-month selection, until-date or occurrence-
  count end condition, capped at 60 occurrences). Since an event is a
  date *range* rather than an item's single date, each generated
  occurrence keeps the original's day-span (a 2-day event repeating
  weekly produces a new 2-day event every week, anchored to
  `start_date`). `POST /api/events` returns `{ events: [...] }` (array)
  when `repeat` is present, `{ event }` otherwise — same response-shape
  split `POST /api/events/:id/items` already used. The "New event" form
  in `Schedule.tsx` grew the identical "Repeats" control the itinerary
  add-item form has.
- **Copy and delete, for both events and itinerary items**: "copy" is
  client-side only (no dedicated endpoint) — a "Duplicate / repeat"
  button in `EventDetail`'s edit mode (matching the itinerary item one
  that already existed) pre-fills the "New event" form with the source
  event's fields *and* its athlete roster, reusing the ordinary create
  flow once the user reviews and submits. Deleting a single occurrence
  already worked (`DELETE /api/events/:id`); events gained the
  itinerary-item-style series delete too — `DELETE /api/events/:id/series`
  removes every event sharing that `recurrence_id` — surfaced as a
  "Delete series" button in `EventDetail`, shown only when the currently-
  loaded event list has more than one event with the same
  `recurrence_id`.
- **Editing a recurring event asks which scope first**: tapping the ✏️
  edit toggle in `EventDetail` on an event with `hasSeries` true opens a
  `Modal` ("This event only" / "The whole series") before entering edit
  mode at all — a one-off event skips straight to editing as before. The
  choice is stored as local `editScope` state and only affects `PATCH`
  routing, not which fields render: `updateEvent`'s per-field auto-save
  pattern is unchanged, it just fans a "whole series" edit out to `PATCH
  /api/events/:id/series` instead of `PATCH /api/events/:id` whenever
  every key in that particular patch is series-safe (`SERIES_EDITABLE_KEYS`
  in `Schedule.tsx` — everything except `start_date`/`end_date`, which
  always stays per-occurrence regardless of scope, mirroring how the
  backend route itself never touches those two columns even if sent). The
  series route applies the same `SET` clause to every row sharing
  `recurrence_id` and returns `{ events: [...] }`; the client updates its
  own detail view from whichever returned row matches `eventId` and pushes
  every other returned event through the same `onUpdated` callback the
  single-event path uses, so the outer list reflects all of them.
- **New Event's Type stage is the wizard's only entry point** — the old
  "+" → choice-sheet (New event / Training programme) → Type grid detour
  is gone; the floating "+" opens straight onto the Type grid (still
  stage 1 of the wizard). The grid also reorders and gains a tile of its
  own for the bulk-enroll flow: `isTrainingType` (matches "training"
  case-insensitively against a type's `key` or `label`, so it also picks
  up any custom club type named similarly, not just the two standard
  `training`/`training_camp` ones) pulls every training-flavored type out
  of the otherwise alphabetical order and groups them as a contiguous
  block at the end of the grid, and an "Enroll in programme" tile
  (`onSwitchToProgramEnroll` closes the wizard drawer and opens
  `EnrollInProgramDrawer`, same destination the old choice sheet's second
  option led to) renders right after that block, styled identically to
  the real type tiles even though it isn't backed by an `nk_event_types`
  row - so training-related choices read as one visual cluster.
- **New Event's End date/time defaults to the Start, not +2h**, and stays
  mirrored to Start as the user edits Start — `onDateChange`/
  `onTimeChange` on the Start `DateTimeField` in `CreateEventWizard` only
  carry the End field along if it still equals the old Start value (i.e.
  hasn't been deliberately diverged yet), so a typical same-day event
  never requires touching the End field at all. `DateTimeRangeField`/
  `DateTimeField`'s time inputs (`ui.tsx`) also gained `step={900}`
  (15-minute increments), which is enough for a native `<input
  type="time">` to round the mobile wheel/scroll picker to quarter-hours
  instead of exact minutes.
- **The datetime stage's End field is a drag-around duration dial by
  default**, not a second date+time picker: `DurationDial` (`ui.tsx`) is
  a generic, label-less drag-the-ring control that a caller wraps with
  its own label/subtitle text. One lap is `lapMinutes` (default 180),
  snapped to `step` minutes (default 15), but dragging isn't capped at
  one lap - it tracks the pointer's *continuous rotation* rather than
  recomputing an absolute angle each move (a per-move signed delta,
  wraparound-corrected at the 360°/0° seam, accumulated into a raw
  unsnapped ref so slow sub-step drags aren't lost to rounding): winding
  clockwise keeps adding minutes past a full lap instead of snapping back
  to the start, counter-clockwise subtracts, floored at 0. Once
  `minutes` passes a full lap, the ring's base color darkens (further
  with each additional lap, capped at 5 lap-equivalents so it doesn't
  wash out to black) and the brighter current-lap arc draws on top of
  it, so the boundary between dark and bright always marks exactly where
  the head is even after several laps' worth of visual overlap.
  `CreateEventWizard` renders `formatDuration(...)` ("27min" / "1h" /
  "1h 30m") and "Ends {time}" above it, and
  `minutesBetweenDateTime`/`addMinutesToDateTime` (`Schedule.tsx`,
  day-rollover-aware, so a multi-lap duration correctly rolls
  `end_date` forward one or more days) convert between the dial's plain
  minutes and `form.end_date`/`end_time` so dragging the dial round-trips
  through the same form state the rest of the wizard uses. A "Set an
  exact end date & time instead" link swaps in the raw End
  `DateTimeField` for anything still easier to type than spin (a
  multi-day event, or no `start_time` set yet) - `customEndOpen` opens
  there by default in exactly those two cases, otherwise defaults to the
  dial.
- **Itinerary items are bound by their event's date range**: `POST
  /api/events/:id/items` and `PATCH /api/events/:id/items/:itemId`
  reject (400) an `item_date` — or, for a repeat, any generated
  occurrence date — outside the parent event's `start_date`/`end_date`
  (`getEventDateRange`/`datesWithinRange` helpers in `events.js`).
  `Schedule.tsx`'s item date inputs (add form, edit form, and the
  "repeat until" date) get matching `min`/`max` attributes bound to the
  event's dates, so the common case is caught by the browser before it
  ever reaches the server-side check.
- **Fixed: completing an item in the detail view left the Schedule list
  stale.** Marking an itinerary item (or a no-items event) complete/failed
  from `EventDetail` only ever updated `EventDetail`'s own local state —
  the list view's `my_status` badge/checkbox lives on `ScheduleManager`'s
  separate `events` array, computed once server-side at initial load
  (`attachMyEventStatus`) and never recomputed after a status edit made
  in the detail view. `EventDetail`'s `showMark` now pushes the athlete's
  mark up through the existing `onUpdated` callback, both when they mark
  the event and when marking its last item did (`event_status` in that
  answer).
- **Failed tint on the top-level List/Day/Week row**: the Schedule List
  view's event row and Day/Week view's timed blocks get `bg-red-50`
  when `event.my_status === "failed"` (plain white otherwise).
- **A done title or name keeps its dark colour**, in a coach's list and
  on an itinerary row: the ✓ says it's done, and it still has to be read.
- **Combined date+time picker**: `DateTimeField` (`components/ui.tsx`)
  replaces the old side-by-side date-`<input>` + time-`<input>` pair
  everywhere a single date+time is edited together (itinerary item
  create/edit, the Training tab's quick-add composer) with one
  tappable field showing both values together ("Sat, Jul 25, 2026 ·
  14:30"), opening a `Modal` with both the Date input and the Time input
  (each with its own native picker — a calendar for date, a clock for
  time) stacked and visible at once, so the user can set either or both
  without switching between separate screens. Where a field only has a
  time (no separate date, e.g. an itinerary item's "End time") it stays a
  plain time `<input>`.
- **Combined start/end date+time picker**: `DateTimeRangeField`
  (`components/ui.tsx`) is the paired-range sibling of `DateTimeField`,
  used everywhere an event's start *and* end (each its own date+time) are
  edited together (event create/edit). It renders two trigger fields
  (Start, End), each still showing its own value at a glance, but both
  open the *same* `Modal` — a two-column grid with Start's Date+Time on
  the left and End's Date+Time on the right (a vertical divider between
  them), then one Done button — so setting the whole range doesn't mean
  closing one picker and reopening another the way two separate
  `DateTimeField`s would.
  Neither component wraps itself in `Field` (which renders a
  `<label>`): nesting the Modal's own buttons inside the same `<label>`
  as a trigger button caused the browser's implicit label-click-
  forwarding to *also* re-fire the trigger's click on every tap inside
  the modal (reopening it immediately after "Done"), so both render
  their own label `<span>`s instead.
- **List view: search, type filter, hide-completed, and multi-day events
  on every spanned day**: the header's search icon opens a slide-down
  search row (see above) driving `query`, and the filter icon opens a
  `Drawer` with a "Hide completed" checkbox (`hideCompleted`, filters
  out any event whose `my_status === "completed"` — a no-op for
  coach/admin views, where `my_status` is always `null`; only meaningful
  for an athlete's own schedule) and a grid of type tiles (icon + label,
  `TileGrid`-style, options built from whichever `event_type` keys are
  actually present in the loaded window) — tapping a tile toggles it
  in/out of a `typeFilters: Set<string>`, so multiple types can be
  selected at once; an empty set shows everything. All three (search,
  type, completion) combine in one `filteredEvents` memo, even though
  search and the other two now live behind separate icons rather than
  one combined drawer. The filter icon's badge
  (`activeFilterCount` = `typeFilters.size` + 1 if hiding completed) and
  the drawer's own close button (bottom-left, `fixed bottom-6 left-6` —
  mirrors the main page's `AddButton` sitting bottom-left too) reflect
  every active filter, not just types. A multi-day event used to render
  only once, under its `start_date` — `expandEventsForList`/
  `groupOccurrencesByDate` now expand each event into one occurrence per
  date it spans before grouping, so it shows up under every day in its
  range, each tagged "Day n of x" (e.g. "Day 2 of 4") appended to its
  date/time line. Swiping any one day's row still flags the whole event
  (the swipe handlers operate on the occurrence's underlying `event`,
  not the date).
- **Fixed: "jump to today" not landing on today from far in the future.**
  The floating ↑ button's `scrollToToday` computes its target from the
  same `filteredEvents` the list actually renders (previously used the
  unfiltered `events`, which could disagree with the rendered section
  refs when a search/type filter was active). It also no longer uses
  `Element.scrollIntoView({behavior: "smooth"})` — that native API has
  long-standing WebKit/iOS Safari bugs where it silently no-ops or gets
  fought by in-progress momentum scrolling, which is consistent with
  reports of the button doing nothing on a real phone despite working in
  every desktop-browser repro. `animateScrollTop` (module-level helper)
  drives the scroll itself instead: a plain `requestAnimationFrame` loop
  that repeatedly assigns `container.scrollTop` toward a manually
  computed target (the section's offset from the container, minus the
  sticky header's height, clamped to the container's actual scroll
  range) — no native smooth-scroll API involved, so nothing to silently
  fail. It also resolves a promise the instant the animation actually
  finishes, which `scrollToToday` uses to clear its
  `suppressLazyLoadRef` guard precisely on completion instead of via a
  scroll-idle heuristic — that guard still exists because jumping back
  to today from deep in the future has to cross the list's own near-top
  lazy-load threshold on the way there, which would otherwise fire
  `loadMorePast()` mid-animation and throw off where the in-progress
  scroll lands. (This is also why it only ever affected the
  future-to-today direction: scrolling forward toward today only
  crosses the near-*bottom* threshold, which is far away and never
  triggers.)
- **Multi-day events: one continuous span vs. daily-repeated times.**
  `nk_events.daily_times` (boolean, default `false`) distinguishes the
  two ways a multi-day event's `start_time`/`end_time` can be read: by
  default they mark the boundaries of one continuous span (e.g. a
  competition running Friday 9am straight through to Sunday 5pm) — List
  view shows `start_time` only on day 1 ("from 09:00") and `end_time`
  only on the last day ("until 17:00"), nothing on the days between, and
  Day/Week view only ever renders it as an all-day bar, never a timed
  block. Checking "Same start/end time every day" (shown in the create/
  edit form only once `start_date !== end_date`) instead treats the same
  `start_time`/`end_time` as an identical slot repeated on every day in
  the range — List view shows the full time range on every occurrence,
  and Day/Week view renders it as its own timed block each day (dragging
  to reschedule on any one day still moves the shared `start_time`/
  `end_time`, so it shifts identically on every day, since there's only
  one pair of times stored for the whole event). `isTimedOnDate(event,
  date)` is the single predicate every view's timed/all-day split now
  goes through: true for a same-day event with both times set, or for a
  multi-day one when `daily_times` is on and the date falls in its
  range.
- **New event/item forms pre-fill Start with now, End with now + 2h**
  (`splitLocalDateTime`/`nowPlusHours` in `Schedule.tsx`) instead of
  leaving the date/time fields blank — both the "New event" drawer and
  an itinerary item's "+ Add itinerary item" form (the latter's date
  clamped into the parent event's `start_date`/`end_date` range if "now"
  falls outside it). Duplicating an existing event/item still copies its
  original date/time instead, unaffected by this default.
- **Deep swipe left → record a competition result / add a post.**
  `SwipeableRow`'s existing swipe-to-complete/fail gesture
  (`SWIPE_THRESHOLD = 64`) gained a second, larger threshold on the same
  left-drag axis (`DEEP_SWIPE_THRESHOLD = 96`, via an optional
  `deepSwipeActions: { label, onTrigger }[]` prop) rather than a separate
  gesture. Past that threshold the row's right-edge hint snaps from the
  green "✓" (fixed `SWIPE_THRESHOLD`-wide) straight to the first deep
  action's own label/amber styling at a fixed, wider `DEEP_HINT_WIDTH` —
  a snap, not a gradual stretch, so the hint reads cleanly at both sizes
  and the deeper action surfaces after a short, quick drag rather than an
  unusually long one. The List view passes every event row an "📝 Add
  post" action (see below), and competition rows (`item_type` has no
  competition value, so this never applies to itinerary-item rows) get a
  second, "🏆 Record result", ahead of it in the array so a competition
  event's existing deep-swipe muscle memory keeps working unchanged.
  With more than one action, holding past the threshold and then
  dragging vertically cycles which one is selected — every
  `OPTION_CYCLE_DISTANCE` (36px) of vertical drag moves one step, clamped
  to the array's ends rather than wrapping, measured from the Y position
  where the deep zone was first entered (not the original touch-down) so
  incidental vertical motion during the initial horizontal swipe never
  pre-offsets the selection. Small ▲/▼ indicators flank the label,
  dimmed at whichever end is already selected, satisfying "there's
  nothing to discover except keep swiping (or now, scrolling)" the same
  way the original deep-swipe threshold did. `touchAction` switches to
  `"none"` only while actively cycling (more than one action AND already
  past the threshold) so the browser's native vertical pan doesn't fight
  the manual drag tracking there, reverting to `"pan-y"` at every other
  drag stage so the list still scrolls normally.
  `RecordResultDrawer` is a deliberately minimal capture form (rounds
  won, place, and a "Post this result to my profile" checkbox) rather
  than reusing `CompetitionResults.tsx`'s fuller name/date/location/notes
  form — it `POST`s to the existing `/athletes/:id/competition-results`
  with `event_id` set, then optionally `POST`s to `/athletes/:id/posts`
  with `share_kind: "competition_result"` when the checkbox is checked.
  Checking that box also reveals a `MediaField` ("Photo (optional)") so
  the athlete can attach a photo to the shared post the same way the
  main post composer does — `image_url` is passed straight through to
  the `posts` `POST` alongside `share_kind`/`share_id`, no new endpoint
  needed since that route already accepts `image_url` on any post,
  shared or not.
  `QuickPostDrawer` (the "Add post" action, available on every event,
  not just competitions) is a Title input + Bold/Italic toolbar + body
  textarea prefilled with `"{type label} · {dateLabel(start_date)} ·
  {title}"` (e.g. "Squad session · Today (Jul 22) · Morning Kihon
  Training") plus the same optional photo field, `POST`ing straight to
  `/athletes/:id/posts` with `share_kind: "event"` so the resulting post
  also carries the same "🗓️ {title}" `ShareBadge` a manually-shared event
  gets from the main composer — no "post to profile" checkbox needed
  since posting *is* the action here, unlike Record Result where it's an
  optional add-on to a different primary action. The Title field and the
  Bold/Italic buttons (`wrapSelection` wrapping the textarea's current
  selection in `**`/`*` markers, identical to the main composer's
  toolbar in `AthleteSocialProfile.tsx`) were both missing from the first
  cut of this drawer — added so quick swipe-posted content has the same
  formatting/title parity as every other posting path in the app.
  Neither drawer needs an athlete picker: both deep-swipe actions are
  only ever reachable on an athlete's own row
  (`disabled={e.my_status == null}` already gates the whole
  `SwipeableRow` to `role === "athlete"` viewers).
  **Fixed: a photo picked right before tapping "Save result" could get
  silently dropped** — `MediaField`'s upload is async (`uploadFile`
  await), and nothing previously stopped the form from submitting while
  it was still in flight, so `photoUrl` was still empty at submit time if
  the athlete tapped Save before the "Uploading…" state resolved.
  `MediaField` gained an optional `onUploadingChange` callback (fired
  around its existing `uploading` state) that both drawers use to
  disable their submit button (showing "Uploading photo..." on it) for
  as long as an upload is in progress.
- **`my_result_place` on the event list.** `GET /api/events`' existing
  `attachMyEventStatus` (which attaches `my_status` for the
  signed-in athlete) now also attaches `my_result_place`: the athlete's
  own most recently recorded `final_position` for that event, via
  `SELECT DISTINCT ON (event_id) ... FROM nk_competition_results ...
  ORDER BY event_id, created_at DESC` scoped to just that event's
  competition rows — `null` for non-competition events, non-athlete
  viewers, or a competition with no recorded result yet. Displayed as a
  small 🏆 badge on the Schedule List tile.
- **What a List view row says.** The title, then the time in the display
  font, the type badge and, for an event over several days, which day it
  is. The title is always dark: the row's tint and its right segment say
  what the status is, in words for a screen reader. An event the athlete
  never marked keeps its type's colour and icon and says "Not marked".
- **Three-segment chevron tile layout.** The List view's event row was
  reshaped from a plain icon-square + content bar into three overlapping
  chevron-cut segments (left type icon, center content — the largest of
  the three, right result indicator), each clipped with a `clipPath`
  polygon and pulled together with negative margins under a `isolate`
  stacking context on the row (the same technique already used for the
  bottom-nav profile tab's cut corner). The right segment only renders
  when there's something to show — a 🏆 + place badge for a recorded
  competition result (taking priority since it's more specific), else a
  green "✓"/red "✗" mirroring `my_status`; a plain pending event with no
  result renders no right segment at all, keeping the row's original
  clean look. The inline ✓/✗ that used to sit next to the title was
  removed since the right segment now carries that signal. The center
  content segment is also marginally inset (`my-1`) versus the full-height
  left/right end caps, plus its own `shadow-sm` — a small raised-card
  look floating between the two flanking chevrons rather than flush with
  their full height. The two end caps get a shadow of their own too, but
  as `filter: drop-shadow(...)` (a shared `sideShadow` constant) rather
  than `box-shadow`/Tailwind's `shadow-*` utilities — both end caps are
  `clipPath`'d into their chevron shape, and `box-shadow` paints outside
  the element's box, which clip-path then clips away along with
  everything else, so a `shadow-*` class there would render nothing.
  `drop-shadow` operates on the actual painted (post-clip) alpha shape
  instead, so it correctly follows the chevron's diagonal cut and reads
  as a soft shadow beneath the shape rather than a rectangular ghost.
  The result segment's ✓/✗ later grew from `text-xl` to `text-3xl` (the
  🏆 place badge similarly from `text-base`/`text-[10px]` to
  `text-xl`/`text-xs`) for readability at a glance, and `sideShadow`'s
  opacity went from 0.25 to 0.35 (blur 1.5px → 2px) since the original
  was barely perceptible against the tile's light background.
- **Asymmetric swipe: the end cap on the swipe's own side stays put.**
  The three chevron segments previously slid as one rigid block
  (`SwipeableRow` applied a single `translateX(dragX)` to the whole
  tile). `SwipeableRow`'s `children` prop now also accepts a function
  `(dragX) => ReactNode` — when passed a function instead of a plain
  node, `SwipeableRow` skips its own wrapper transform and calls it with
  the live `dragX` so the List view's tile can give each of its three
  segments an independent transform: the icon segment uses
  `Math.max(0, dragX)` (stays at 0 during a left swipe, tracks the drag
  during a right swipe) and the result segment uses `Math.min(0, dragX)`
  (mirror image), while the center card always uses the full `dragX`.
  A left swipe therefore pins the icon and only the card+result peel
  left to uncover the ✓/deep-action hint; a right swipe pins the result
  segment and only the icon+card peel right to uncover the ✗ hint —
  vice versa. No gap ever opens at the seam between segments: whichever
  end cap is momentarily static is the one the moving segment is
  sliding *toward* (further under its `z-10` chevron overlap), never the
  one it's pulling away from; the only real gap opens at the tile's
  outer edge, which is exactly where the hint is meant to show through.
  Each segment reuses the same "snap back over 150ms once `dragX` hits 0,
  no transition mid-drag" rule `SwipeableRow` already used for its own
  wrapper. The `ItemsSection` row (no chevron segments, just a plain
  card) still passes a plain `ReactNode` and gets the original
  single-block slide, unaffected.
  Separately, the result segment was made visually heavier as its own
  ask — a `resultShadow` constant (`drop-shadow(0 3px 3px
  rgba(20,20,18,0.45))`, deeper/blurrier than the icon segment's shared
  `sideShadow`) applies only there, and the completed (✓) state's
  background/text deepened from `bg-green-100`/`text-green-700` to
  `bg-green-200`/`text-green-800`.
- **Competition-result share card: plain text, soft accent-color post
  break.** `ShareBadge`'s `competition_result` card
  (`AthleteSocialProfile.tsx`) has no background/border/frame of its
  own — just the same plain text weight as any other post's title/body,
  so a shared result reads like the rest of the feed instead of standing
  out as a boxed widget. Separately, `PostCard`'s bottom border uses the
  profile's own `accentColor` (already computed from the cover photo via
  `usePhotoPalette`, or the default red — the same color used for the
  post title) at 25% opacity (`${accentColor}40` hex alpha suffix, safe
  since `accentColor` is always a 6-digit `#rrggbb` string) rather than
  full strength, so the break between consecutive posts reads as a soft
  tinted line rather than either a stark solid bar or a barely-visible
  grey hairline.
- **`RecordResultDrawer` gained Title/Body fields.** Previously, checking
  "Post this result to my profile" produced a post with no text of its
  own — just the bare `share_kind: "competition_result"` `ShareBadge`
  summary, unlike every other posting flow in the app (the main
  composer, `QuickPostDrawer`) which always has a title/body. A Title
  `<input>` and Body `<textarea>` (matching the main composer's
  placeholders, "Title (optional)" / "What's on your mind?") now appear
  alongside the Photo field when the checkbox is checked, and both are
  passed straight through on the `/athletes/:id/posts` `POST` (the route
  already accepted `title`/`body` on any post — no backend change
  needed).
- **Tactile/audio feedback on the Schedule tile's swipe gesture.**
  `app/src/utils/feedback.ts` exports `feedbackTick()`/`feedbackConfirm()`
  — `feedbackTick` is a light `navigator.vibrate(8)` plus a brief
  (30ms) Web Audio sine blip, `feedbackConfirm` a firmer double-pulse
  vibration (`[10, 30, 10]`) with a slightly longer (50ms) tone; both are
  silent no-ops where unsupported (iOS Safari has no Vibration API, and
  audio needs a user gesture to unlock, which every call here is already
  inside). `SwipeableRow` fires `feedbackTick` on each *edge crossing* —
  entering/leaving the `SWIPE_THRESHOLD` zone, entering/leaving the
  `DEEP_SWIPE_THRESHOLD` zone, and each step of the vertical
  `OPTION_CYCLE_DISTANCE` picker (a distinct, rising pitch per step so
  cycling through options feels ordered) — tracked via refs
  (`pastSwipeRef`/`pastDeepRef`/`deepIndexRef`) so it fires once per
  crossing rather than continuously while held past it. `feedbackConfirm`
  fires once on release, only when an action actually triggers (swipe
  complete/fail, or a deep action), giving a distinctly firmer
  "committed" pulse versus the lighter in-progress ticks.
- **The same feedback extended to scroll interactions**, not just swipe.
  List view's lazy-load pagination (`loadMorePast`/`loadMoreFuture`, the
  near-top/near-bottom scroll thresholds documented above) fires
  `feedbackTick(500)` right as a new page of events successfully merges
  in, giving a physical cue that more content just loaded rather than
  the scroll silently continuing. The "Jump to today" floating button
  fires `feedbackConfirm(500)` on tap, matching the "committed action"
  weight used for a triggered swipe. Continuous native scrolling itself
  is deliberately left alone - ticking on every scroll pixel would be
  a constant buzz rather than useful feedback; only these discrete,
  boundary-crossing moments get one.
- **Creating a new event is a step-by-step wizard; editing one stays the
  existing flat `EventDetail` form, unchanged.** `CreateEventWizard`
  (`Schedule.tsx`) replaces the old single scrolling "New event" form,
  walking through `createStagesFor(canPickAthletes)`: Type → Details →
  Date & time → Repeat → Location → (Athletes, only if `canPickAthletes`).
  Every stage reuses the exact same fields/components the flat form
  already had (`DateTimeField`, `SingleSelectPicker`, `AthletePicker`,
  the weekday-chip repeat UI, etc.) - this is a reorganization into
  screens, not new field logic.
  - **Type** is a full-page tile grid (`grid-cols-3`, `aspect-square`,
    each type's own `bg_color`/`icon` — visually identical to the
    header's own type-filter tiles, just single-select instead of
    toggling a filter `Set`) rather than a `<select>`. Tapping a tile
    both sets `form.event_type` and auto-advances to the next stage in
    one tap - a full-page picker screen felt wrong to also require a
    separate "Next" tap once you've already made the one choice it
    exists for. If the current club has no event types to show (e.g. a
    plain athlete, whose `openCreate` never gets a real `club_id` since
    `canPickAthletes` gates the `/admin/clubs` fetch entirely), the tile
    grid is simply empty - a plain "Next →" button still appears so this
    never becomes a hard dead-end; the wizard proceeds with whatever
    `event_type` the form already defaults to ("training").
  - **Details** is title + optional icon override, plus a stage-specific
    picker for exactly two types: a training event gets a `training`
    module `SingleSelectPicker`, a `kata_performance` event gets a kata
    one (still auto-filling the title from the chosen kata's name, same
    as the flat form always did). Both pickers are freely skippable -
    `SingleSelectPicker` already allows leaving nothing selected, and
    advancing past this stage only requires a non-empty title.
  - **Athletes** is dropped from the stage list entirely (not just
    hidden) when `canPickAthletes` is false - a plain athlete creating
    their own event was never going to have their picks matter anyway:
    `resolveAthleteIds` in `events.js` always resolves an athlete caller
    straight to `[user.athlete_id]`, ignoring whatever `athlete_ids` the
    request carries. Asking would just be a step with no effect.
  - Per-stage "Next" is disabled until that stage's own minimum is met
    (a title on Details; both dates on Date & time; either "Does not
    repeat" or a valid end condition on Repeat) - Location and the final
    Athletes stage have nothing required, so their "Next"/"Create" is
    always enabled. `createEvent` itself dropped its `FormEvent`
    parameter (no more single `<form onSubmit>` spanning every stage) -
    it's called directly from whichever stage happens to be last.

Self-service email/password registration, gated by admin approval — not
third-party OAuth.

`role` and admin privilege are two **independent** columns on
`nk_users`, on purpose:

- **`role`** (`'coach' | 'athlete' | 'parent' | 'referee' | null`) means "which
  identity am I currently acting as" — it drives which nav links/pages
  are relevant and can be freely switched by the user (see
  `POST /api/auth/switch-role` below) between any profile they actually
  have linked.
- **`is_admin`** (boolean) is a durable privilege grant, set only by an
  existing admin via the Users page (`PATCH /api/admin/users/:id
  {is_admin}`) — never self-service, never touched by the role switcher.
  An admin keeps full admin access regardless of which `role` they're
  currently acting as; there is deliberately no "switch to admin" option,
  because admin-ness is never lost by switching in the first place. (This
  split exists because the two were originally conflated into a single
  `role` value including `'admin'` — switching a dual-profile admin's
  role away from `'admin'` had no way back through the UI. `role`'s CHECK
  constraint still legally allows the string `'admin'` for old rows, but
  no code path reads or writes it anymore — `is_admin` is authoritative.)

- `POST /api/auth/register` `{email,password,wants_athlete?,wants_coach?,
  requested_club_id?}` — creates an `nk_users` row. The **first ever**
  registration is auto-promoted to `is_admin: true`, `status: 'active'`
  (bootstrap, so there's always someone who can approve others); `role`
  stays `null` same as everyone else, since they have no athlete/coach
  profile yet. Every subsequent registration starts as `is_admin: false`,
  `status: 'pending'`. `wants_athlete`/`wants_coach`/`requested_club_id`
  are pure signup intent — stored on the user row and never touched
  again after activation. `GET /api/public/clubs` (unauthenticated) feeds
  the registration club picker, since it runs before any session exists.
- `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`.
- `POST /api/auth/switch-role` `{role: 'athlete'|'coach'}` — self-service;
  400 unless the caller already has the matching `athlete_id`/`coach_id`.
  Lets someone with both a linked athlete and coach profile flip which
  role they're currently acting as (surfaced as pills on the More page).
  Never touches `is_admin`.
- Session is a JWT (holding only the user id) in an `httpOnly`, `sameSite:
  lax` cookie. `api/src/middleware/auth.js` verifies it and re-reads the
  user's current role/status/is_admin from `nk_users` on every request,
  so an admin's approval takes effect immediately — no re-login needed.
- `api/src/middleware/authorize(...roles)` gates routes: no session →
  401; `status !== 'active'` → 403; `is_admin` always bypasses the roles
  check; otherwise role not in the given list → 403. A separate
  `authorize.requireAdmin` middleware gates admin-only routers
  (`api/src/routes/adminUsers.js`) — it accepts `is_admin` only, no role
  ever satisfies it.
- `nk_users.athlete_id` / `.coach_id` identify "this user IS this
  athlete/coach" (set by an admin, or auto-created — see below).
  `nk_parent_athletes` links a `parent` user to the athlete(s) — their
  kids — they should see.
- Admin-only management: `GET/PATCH /api/admin/users`,
  `PUT /api/admin/users/:id/parent-athletes`. Frontend: `/admin/users`
  (linked from the "More" tab, gated by `is_admin`), gated by
  `RequireAuth adminOnly`.
- Pending/disabled users can log in but are shown a "waiting for
  approval" screen (`PendingApproval.tsx`) instead of the app.
- **Swipe redesign, take two: independent shallow/deep tiers on both
  sides.** A first pass collapsed left-swipe down to a single always-
  cyclable Completed/Failed tier and repurposed right-swipe entirely for
  posting - both reverted/refined here. `SwipeableRow` now takes four
  option props, each optional and each defaulting from the plain
  `onSwipeComplete`/`onSwipeFailed` pair when omitted (still exactly how
  `ItemsSection`'s itinerary-item rows behave, untouched by any of this):
  `leftOptions`/`rightAction` fire past `SWIPE_THRESHOLD` (64px, the
  original shallow threshold), `deepLeftOptions`/`deepRightAction` take
  over past a second, further `DEEP_SWIPE_THRESHOLD` (108px) - the
  active zone snaps to a fixed, wider `DEEP_HINT_WIDTH` (190px, vs.
  shallow's `CYCLE_HINT_WIDTH`/140px when cyclable or `SWIPE_THRESHOLD`
  when not) rather than a gradual stretch. Any option array with more
  than one entry is cyclable via the existing vertical-drag mechanic
  (`OPTION_CYCLE_DISTANCE`); only the left side ever cycles multiple
  options at a given tier, the right side's shallow/deep actions are
  always single. Crossing the deep threshold - or dropping back below
  the shallow one - resets the vertical-cycle tracking (`leftZoneRef`)
  so a freshly-entered option set always starts its cycle from index 0
  instead of inheriting whatever step the previous zone was on.
  Color-codes each of the four zones distinctly so a mid-drag glance
  says which one you're in: shallow-left green (single "✓", `ItemsSection`)
  or amber (cyclable, the List view's two-option picker), deep-left
  orange, shallow-right red (single "✗", `ItemsSection`) or blue (custom
  single action), deep-right indigo.
  The List view wires it back to (left) ✓ Done / ✗ Missed at the
  shallow tier and 🏆 Record result (competitions only) / 📝 Add post at
  the deep tier - restoring the original deep-swipe destination for
  those two actions rather than the "auto-open after Completed" side
  effect the first pass used instead - and (right) a shallow 📷 Capture
  action that opens `CaptureSheet` (see below) with a deep 🖼 Gallery
  action that opens `GalleryDrawer` instead of a text-post composer.
- **`MediaField` gained an `allowVideo` prop (image-kind only).** The
  action sheet gains a third "🎥 Record video" option (a hidden
  `<input type="file" accept="video/*" capture="environment">`) alongside
  the existing "📷 Take photo"/"🖼 Choose from library", and the preview
  auto-detects video vs. image from the stored URL's extension
  (`isVideoUrl`, exported from `ui.tsx`) rather than needing a separate
  field to track which kind was picked — so the same `value`/`onChange`
  string can hold either. Anywhere a post's `image_url` is rendered
  (`PostCard` in `AthleteSocialProfile.tsx`) now checks `isVideoUrl`
  first and renders a native `<video>` instead of an `<img>` when it
  matches, since `QuickPostDrawer`'s media field can now produce either.
- **`nk_event_media`: a per-event gallery, separate from posts.**
  `id, event_id (FK, ON DELETE CASCADE), athlete_id (FK, ON DELETE SET
  NULL), media_url, kind ('image'|'video'), created_at`. Captured via the
  List view's shallow-right swipe (`CaptureSheet`, `Schedule.tsx`): a
  plain `Modal` action sheet (📷 Take photo / 🎥 Record video / 🖼 Choose
  from library, three hidden file inputs, the same trio `MediaField`'s
  own picker offers) that uploads straight through the shared
  `uploadFile` helper (now exported from `ui.tsx` for exactly this reuse)
  and `POST`s the result to `/api/events/:id/media` - no title/body, no
  post created, nothing appears on the athlete's profile; it's private
  session documentation, not a share. Deliberately doesn't close itself
  on a picker-button tap, only once the upload+attach actually resolves -
  closing early would null the parent's `captureEvent` state (and so the
  `event` this component's `handleFile` closure needs) before the async
  file-select/upload finishes, since the OS camera/library UI overlays
  on top regardless of whether this component's own Modal stays mounted
  underneath. `GET/POST /:id/media` are gated by the same `isEventEditor`
  visibility as the event detail drawer itself (assigned athlete, their
  coach, or an admin); only the capturing athlete can `DELETE` their own
  item (`WHERE ... AND athlete_id = req.user.athlete_id`), mirrored
  client-side by only showing `GalleryDrawer`'s 🗑 overlay icon to that
  signed-in athlete. `GalleryDrawer` (opened by the List view's deep-
  right swipe) is a plain `grid-cols-2` of square tiles - `<video
  controls>` for `kind: 'video'`, `<img>` otherwise - refetching on a
  `refreshKey` number bumped by `CaptureSheet`'s `onCaptured` callback
  rather than on prop identity, since the gallery and capture sheet are
  siblings passed the same `Event | null` and a same-`id` object doesn't
  by itself signal "refetch me" the way a dependency-array change needs.
- **A 📷 badge on the List view row when the event has any gallery
  media.** `GET /api/events` now also returns `has_media: boolean` per
  event - a `SELECT DISTINCT event_id FROM nk_event_media WHERE
  event_id = ANY(...)` batched against the already-fetched page of
  events (not folded into `attachMyEventStatus`, since that function
  early-returns for non-athlete viewers and this badge should be visible
  to coaches/admins too). Rendered next to the type `Badge` on the row's
  content segment, `Schedule.tsx`. Kept in sync locally without a re-fetch
  of the whole list: `CaptureSheet`'s `onCaptured` optimistically flips
  the just-captured event's `has_media` to `true` in the `events` array,
  and `GalleryDrawer` reports its actual fetched/post-delete item count
  back up via an `onCountChange(eventId, count)` callback so deleting the
  last item in the gallery clears the badge too, instead of it going
  stale until the next full list load.
- **Swipe hint visual pass: header icon, bigger cycle arrows, edge
  alignment, deep-direction chevron.** Every option label is "EMOJI
  text" (e.g. "🏆 Record result", "📷 Capture") - `splitLabel`
  (`Schedule.tsx`) pulls the emoji out to render as its own larger
  `text-2xl` "header" icon above the text line, rather than one inline
  emoji+text string, so a mid-drag glance reads icon-first; a label with
  no space (the bare "✓"/"✗" `ItemsSection` fallbacks) renders as just
  the icon, no text line. The cycle ▲/▼ indicators grew from `text-[9px]`
  to `text-lg`. Each hint's content packs against the tile's true outer
  edge (`justify-end`/`items-end` on the left hint, mirrored
  `justify-start`/`items-start` on the right) instead of centering in
  the box, so it reads consistently at the boundary at any hint width -
  this is also why the List view's shallow-right hint (📷 Capture, which
  now needs room for real text plus a chevron) grew from the bare
  `SWIPE_THRESHOLD` width to the same `CYCLE_HINT_WIDTH` the left side's
  cyclable hint uses, while `ItemsSection`'s plain single-icon ✗ (no
  chevron, no real text) still fits the narrow width fine and is
  unaffected. Whenever a side has an undiscovered deeper tier
  (`deepLeftOptions`/`deepRightAction` provided, drag hasn't reached
  `DEEP_SWIPE_THRESHOLD` yet) a small ◀/▶ chevron - pointing the same
  direction as the swipe itself - sits right at that same true edge,
  disappearing once the deep zone is actually reached (nothing
  "further" to hint at from there). `CYCLE_HINT_WIDTH`/`DEEP_HINT_WIDTH`
  grew slightly (140→150, 190→205) to give the icon+text+chevron
  arrangement breathing room at both tiers.
- **Swipe hint follow-up: chevron moved onto the sliding tile itself,
  cycle arrows dropped.** The previous pass's ◀/▶ deep-direction chevron
  and ▲/▼ cycle indicators both lived inside `SwipeableRow`'s hint
  `<div>`s - static boxes whose CSS `width` only ever snaps between a
  couple of fixed values (`SWIPE_THRESHOLD`/`CYCLE_HINT_WIDTH`/
  `DEEP_HINT_WIDTH`), which doesn't track how far the card has actually
  been dragged. A chevron pinned there either showed up before the card
  had really receded that far, or (if placed at the box's far edge)
  stayed hidden behind the card for most of the shallow-drag range,
  since only `Math.abs(dragX)` px of the box are ever actually
  uncovered. Fix: the ◀/▶ "keep swiping" chevron now renders as part of
  the List view's own sliding icon/card/result segments (`Schedule.tsx`,
  the row-render function passed as `SwipeableRow`'s `children`), which
  already `translateX` by the live `dragX` - `showRightChevron`/
  `showLeftChevron` gate it to the shallow zone only (swipe threshold
  cleared, deep threshold not yet reached), landing on the icon
  segment's left edge for a right swipe, and on the result segment's
  right edge for a left swipe (or the card's own right edge when no
  result segment renders, e.g. a non-competition event with no status
  yet). The ▲/▼ vertical-cycle indicators were removed outright rather
  than relocated - cycling between options (e.g. ✓ Done / ✗ Missed)
  still works exactly the same via vertical drag, just without an arrow
  icon cue; the label text swapping is the only visual feedback now, so
  it grew from `text-xs font-medium` to `text-sm font-semibold` (the
  same weight/size as the List view's own date-grouping headings) to
  carry that on its own. `SwipeableRow`'s hint boxes now render only the
  icon (unchanged `text-2xl`) and that label, still packed against the
  tile's true outer edge.
- **Swipe hint follow-up 2: drop the hint-box icon, chunkier chevrons,
  and the label actually matches the date-heading font.** The previous
  pass's "nicer font" for the hint label only matched size/weight
  (`text-sm font-semibold`), not the actual typeface - the List view's
  date-grouping `<h2>`s pick up `font-family: Oswald`, `uppercase`, and
  a slight letter-spacing from a global `h1, h2` rule in `index.css`
  (not a Tailwind utility), which a plain `<span>` never inherits. Fixed
  by giving the hint label `font-display` (the `Oswald` family Tailwind
  alias already declared in `tailwind.config.js`) plus `uppercase` and
  `tracking-[0.02em]` explicitly. At the same time, `SwipeableRow`'s
  hint boxes dropped `splitLabel`'s icon half entirely when there's a
  text half to show - the icon only still renders as a fallback for the
  bare `"✓"`/`"✗"` labels `ItemsSection`'s rows use (no text half to show
  instead), so a mid-drag glance is just the label, not an icon+text
  pairing. The List view's ◀/▶ chevrons (on the sliding icon/card/result
  segments, previous bullet) grew from `text-sm` to `text-2xl
  font-black` to read as a clearly weightier "keep swiping" cue.
- **Swipe hint follow-up 3: `ItemsSection`'s itinerary rows still showed
  a bare icon.** The previous bullet's "icon only as a fallback for the
  bare `✓`/`✗` labels" turned out to still be reachable in practice -
  `ItemsSection`'s rows (the only caller that ever leaves `leftOptions`/
  `rightAction` unset, relying on `SwipeableRow`'s own
  `onSwipeComplete`/`onSwipeFailed` default) got a bare, textless "✓"/"✗"
  label, which `splitLabel` treats as icon-only - so those rows kept
  showing a plain icon-sized checkmark/cross in the hint instead of a
  label, unlike every List view hint. Fixed at the source instead of the
  render: `SwipeableRow`'s defaults changed from `"✓"`/`"✗"` to `"✓
  Done"`/`"✗ Missed"` (matching the List view's own wording for the
  same shallow tier), so they carry a text half and take the same
  text-only `font-display` path as every other hint - the icon-only
  fallback in the hint box render is now unreachable from anywhere in
  the app, kept only as a defensive default for a future caller that
  might pass a bare label.
- **Swipe hint follow-up 4: bring the ▲/▼ cycle indicators back, chunky
  this time.** The original vertical-cycle indicators were dropped
  outright in the "ditch the icons for nav" pass, leaving the label
  swap as the only feedback that a zone (e.g. the left side's
  ✓ Completed / ✗ Failed) is cyclable at all - a swipe with no options
  visible looked identical to one with two. Restored as ▲/▼ flanking the
  label (`SwipeableRow`'s left hint box, `Schedule.tsx` - only ever the
  left side, since the right side's shallow/deep actions are always
  single), gated on `leftCyclableNow`, dimmed (`opacity-25`) at whichever
  end is already selected. Unlike the earlier `text-lg` pass, these are
  `text-2xl font-black` - matching the weight of the List view's own
  ◀/▶ "keep swiping" chevrons rather than a thin outline, per explicit
  design feedback on how those should read. Unlike the ◀/▶ chevrons
  (which had to move to the List view's sliding segments because a
  static hint box can't track live drag distance - see two bullets up),
  the vertical cycle position isn't tied to drag distance at all, just
  to `cycleIndex`, so it has no such problem and stays right here in the
  hint box.
- **Swipe-to-dismiss on the shared `Drawer`.** Schedule has several
  drawers in active use at once conceptually (the event add/edit form,
  `RecordResultDrawer`, `QuickPostDrawer`, `GalleryDrawer`) with only a
  small ✕ to close any of them. Rather than a Schedule-specific fix,
  this went into `Drawer` itself (`app/src/components/ui.tsx`) - the
  same list+drawer primitive every admin page uses - so every drawer in
  the app picked it up at once. Dragging the header rightward (the
  direction the panel slides out toward) past `DRAWER_DISMISS_THRESHOLD`
  (96px) and releasing calls the same `onClose` a ✕ tap would; releasing
  short of that snaps back open. The drag is scoped to the header only,
  not the whole panel, so it doesn't fight the body's own scrolling or
  tappable form fields. Implementation mirrors `Schedule.tsx`'s
  `SwipeableRow` pattern (pointer capture, an inline `transform:
  translateX()` with the CSS transition suppressed while `dragX !== 0`
  so the drag tracks the pointer 1:1 instead of lagging through a
  300ms ease, `feedbackTick`/`feedbackConfirm` from `utils/feedback.ts`
  for the same threshold-crossing/release haptics) - reusing the
  drawer's own existing open/close state machine rather than inventing
  a parallel dismiss animation: clearing `dragX` on release just lets
  the panel's regular `visible`-driven slide-out take over.
  **Fixed: a second drag starting near text the first drag happened to
  select got hijacked by the browser's native "drag the selected text"
  gesture** - Chromium fires `pointercancel` after a step or two of
  `pointermove` once it takes over, so the drawer barely moved before
  the gesture died. The header needed `select-none` to stop that
  selection from ever happening in the first place; `onHeaderPointerCancel`
  also resets drag state without treating a cancel as a release (unlike
  `onHeaderPointerUp`), since a cancel means the browser interrupted the
  gesture, not that the user deliberately let go.
- **Event detail view (`EventDetail`, `Schedule.tsx`) redesign.** Several
  related changes to the view-mode layout and to training modules'
  relationship with itinerary items:
  - **When, where and what to do come first.** The type and the word
    "Edit" ("Stop editing") share the first line; then the day in words
    and the time large (`eventWhen`, `Schedule.tsx`), the venue with its
    address and contact, the athlete's own Done and Missed, and the
    exercises: name left, amount right. A row shows its type only when
    that isn't the event's own, and a time only when somebody set one. A
    plan over several days has a heading per day.
  - The button above the exercises says "Start session", "Continue (3 of
    7)" or "Review session", and opens the player at the first exercise
    that isn't done. It is red only as long as there is something left to
    do and the class has no mark. A coach, and a plan without exercises,
    get "Show step by step".
  - **The player** (`PlaybackPlayer.tsx`) is read from the floor, with the
    phone an arm's length away: the amount is the largest thing on the
    screen, above a bar that shows what is done. One main button ticks the
    exercise and goes on, "Done, next" and at the end "Done, finish",
    which closes it. The arrows either side only move. What is done already
    says "Next", so going through a session again changes nothing. An item
    that stands for a whole session has a step per exercise but one mark,
    set with its last exercise.
  - **Training module items now copy into the event's own itinerary at
    creation time**, one `nk_event_items` row per module item
    (`copyModuleItemsToEventItems`, `api/src/routes/events.js`, called
    from `POST /events` whenever `event_type === "training"` and
    `training_module_id` is set) - `item_type` maps to the itinerary's
    already-standard `'training'`/`'rest'` keys, `title` mirrors the
    frontend's `itemSummary` (`TrainingModuleView.tsx`) formatting
    server-side (`moduleItemTitle`, `api/src/utils/moduleItems.js` - the
    two are kept the same by `app/tests/local/exercise-text.spec.ts`), and
    `notes` carries the exercise's `explanation`, formatting included. An
    item's notes can therefore be plain text or rich text: `RichText`
    (`ui.tsx`) shows either as it was written, and `NotesField`
    (`Schedule.tsx`) opens the editor that fits. The linked exercise gives
    the picture and video; a title or note that a coach changes on just
    this event is what its athletes read, in the opened item and in the
    player (`exerciseOnEvent`, `TrainingModuleView.tsx`). The copies follow
    the library: saving a module refreshes them on events from today on
    (`updateEventItems`, `moduleItems.js`), except where a coach has
    changed them on the event. Past events keep their words. An exercise
    added to a module later isn't added to its events, and one that is
    removed leaves its title and notes on them. Item times aren't
    meant to be realistic per-exercise scheduling - `start_time`/`end_time`
    are NOT NULL, so each item gets a placeholder, stepping forward one
    minute per item (or by the exercise's own `duration_seconds` rounded
    up) from the event's own `start_time` (or 09:00) purely to keep the
    module's ordering once the itinerary sorts by `item_date`/`start_time`.
    `time_is_placeholder` marks them and view mode leaves them out, until a
    coach sets a time on the item. This turns a
    previously-read-only "Exercises & rest" reflection of the shared
    module into independent, already-swipeable/tappable-off itinerary
    items - `ItemsSection`'s existing per-item completion UI (both the
    ✓/✗ swipe and the tap-to-cycle checkbox) needed no changes at all to
    pick this up, since `attachAthleteStatus` already derives each new
    item's `athlete_status` from the event's roster regardless of how the
    item was created. The view-mode `TrainingModuleView` (the read-only
    module preview) now only renders when `items.length === 0`, since
    showing it alongside a populated Itinerary would just duplicate the
    same exercise list twice - it's kept purely as a fallback for an
    older event predating this change, or one whose copied items were
    since deleted.
  - **Two new links surface what an athlete has already done with an
    event**: a "🖼 View photos & videos" row (opens the existing
    `GalleryDrawer`) whenever `event.has_media`, and a "📝 View your post
    about this" row linking to `/athletes/:id/profile` whenever the
    signed-in athlete has a post with `share_kind: "event"` sharing this
    event. **Fixed along the way: `GET /api/events/:id` (the single-event
    fetch `EventDetail` itself uses) never actually attached `has_media`**
    - only the list endpoint's `attachMyEventStatus` computed it - so the
    photos/videos link could never have shown regardless of whether media
    existed; the single-event route now runs the same `nk_event_media`
    existence check inline. The post-link check needed `share_event_id`
    added to `athletes.js`'s `POST_JOIN_SQL` (`GET /athletes/:id/posts`)
    - the existing query already joined `nk_events` for display fields
      like `share_event_title`, but never selected the raw
      `p.share_event_id` a caller could actually match against, so
      `Post` (`AthleteSocialProfile.tsx`, now exported with that field)
      had no way to tell which event a share pointed at.

### Activation auto-provisions athlete/coach profiles

`api/src/utils/activateUser.js` (`activateUser(client, user)`) is called,
inside the same transaction, any time a user's `status` becomes
`'active'` — from `PATCH /api/admin/users/:id` (admin) or from a
club-admin's approval below. For a user with `wants_athlete`/
`wants_coach` set and no `athlete_id`/`coach_id` yet, it creates the
missing `nk_athletes`/`nk_coaches` row(s) from the user's name/email/
phone, links `nk_athlete_clubs`/`nk_coach_clubs` if `requested_club_id`
is set, and — only if `role` is still null — assigns `role: 'coach'`
(preferred, since it's the superset of access) or `'athlete'`. It never
overwrites a role or profile link an admin already set manually, and it
clears the `wants_*` flags it has acted on: an account that is turned
off and on again gets nothing back that was deleted in between.

A coach who admins a specific club (see the scoped-admin section above)
can approve signups requesting *that* club without full admin access:
`GET /api/admin/clubs/:id/pending-members` and
`POST /api/admin/clubs/:id/pending-members/:userId/approve` (both gated
by `isClubAdmin`) list/activate `status='pending'` users whose
`requested_club_id` matches the club; approval verifies the request was
actually for that club before running `activateUser`. Surfaced as a
"Pending members" section at the top of the club's detail drawer in
`Clubs.tsx`, only while someone is waiting. Someone approved there joins the
drawer's own list of members too: the next change saves that whole list.

### Guardians

A guardian is an account linked to someone else's athlete profile. While
acting as that athlete it can do everything the athlete can; there is no
separate role.

- **The link** is a `nk_user_athletes` row with `is_guardian_link = true`
  — the same table that holds an account's own profiles (see "Multiple
  athlete/coach profiles per account").
- **Inviting**: `POST /api/athletes/:id/guardian-invite-link` (the
  athlete, any coach or an admin) sets
  `nk_athletes.guardian_invite_token`, one per athlete and good for any
  number of people until it's replaced or revoked. Someone new registers
  through it (`POST /api/auth/register` `{guardian_invite_token}`) and is
  active at once; someone with an account pastes it on their profile
  (`POST /api/auth/link-guardian`).
- **Removing**: `DELETE /api/athletes/:id/guardians/:userId` (the same
  people) deletes the link and moves the account on (see
  `settleActiveProfile` below). It revokes the invite link as well, since
  the person removed usually still has it; the other guardians keep their
  access, but whoever comes next needs a new one. Turning off or deleting
  an account revokes the links of all its athletes for the same reason
  (`endGuardianLinks`, `adminUsers.js`).

### Club join links

A club admin (per `isClubAdmin` — the club's global admin, or a coach
holding `is_admin` on that club in `nk_coach_clubs`) can generate a
shareable link that takes new registrants straight to a registration
form pre-locked to "athlete, assigned to this club" — skipping the
checkboxes and club search entirely. It is multi-use and long-lived,
since many people register from the same link over time:

- `nk_clubs.join_token` (nullable, unique) holds a random hex string
  (`crypto.randomBytes(24).toString("hex")`) — it's embedded in a URL,
  not typed in by hand, so it can be too long to guess.
  `GET/POST/DELETE /api/admin/clubs/:id/join-link` (all `isClubAdmin`-
  gated, in `clubs.js`) read the current token, generate/regenerate one
  (overwriting any previous token — old links stop working
  immediately), or clear it (revoke). Never included in the general
  club list/detail SELECTs — only these three dedicated endpoints ever
  return it, since (unlike the list endpoints) they're actually scoped
  to admins of that specific club, and the token is otherwise sensitive
  (whoever holds it can let people self-register into the club).
- `GET /api/public/join/:token` (`publicJoin.js`, unauthenticated, same
  reasoning as `publicClubs.js` — registration runs before any session
  exists) resolves a token to `{id, name}` only, 404 on an invalid/
  revoked/regenerated-away token.
- Surfaced as a "Join link" section in the club's detail drawer
  (`JoinLink` in `Clubs.tsx`, gated by the same `isClubAdmin` check
  used for `PendingMembers`), showing the full URL
  (`${origin}/register?join=${token}`) with Copy/Regenerate/Revoke.
- `Register.tsx` reads a `?join=` query param and, if present, resolves
  it via the public endpoint on mount. While resolving: a loading line;
  on success: the page is headed "Join {club}", says that the club
  approves new accounts first, and has no checkboxes/`ClubPicker`;
  submission
  always sends `wants_athlete: true, wants_coach: false,
  wants_referee: false, requested_club_id: <that club>` regardless of
  the (now-hidden) form state; on an invalid/expired token: an error
  banner, but the ordinary checkboxes/picker still render underneath as
  a fallback so the visitor can still register normally. The resulting
  `nk_users` row is otherwise unremarkable — same `pending`-by-default
  status and the same `activateUser` consumption of `requested_club_id`
  on approval as any other registration; a join link only changes how
  the intent fields get set, not what happens with them afterward.

Since a join-link registrant has no `nk_athletes` row until an admin/
club-admin approves them (`activateUser` is what creates it), completing
their profile — avatar, date of birth — has to happen while `status` is
still `'pending'`, staged on `nk_users` itself the same way
`first_name`/`last_name`/`phone` already were:

- `nk_users.date_of_birth` mirrors `nk_athletes.date_of_birth` as a
  pre-activation staging field, editable via the existing self-service
  `PATCH /api/auth/me` (which has never gated on `status`/role — only
  `req.user` needs to exist). `activateUser` now also copies
  `user.photo_url`/`user.date_of_birth` onto the newly-created
  `nk_athletes` row, alongside the name/email/phone it already copied —
  this was a pre-existing gap (those two columns just weren't copied)
  rather than something new to the join-link flow.
- `Profile.tsx`'s "Account" form (rendered unconditionally regardless of
  `status`) gained a "Date of birth" field next to the existing avatar
  `MediaField`, both writing to `nk_users` via the same `updateProfile`/
  `PATCH /me` call as first/last name.
- The avatar upload itself was blocked for a pending user before this
  fix: `POST /api/uploads` sat behind `authorize("coach")`, and the
  router-level `authorize()` on top of it 403s anyone whose `status !==
  'active'` regardless of role. `authorize.js` gained a third gate,
  `authorize.authenticated` (session required, no status/role check),
  used for the whole `uploads.js` router in place of `authorize()` —
  uploading your own avatar/video is safe regardless of approval state
  or role, unlike every other coach-gated write in the app.
- `wants_athlete` is now included in `USER_SELECT_FIELDS` (previously
  write-only — set at registration, never read back), so the client can
  tell a still-pending user registered with athlete intent before
  `role`/`athlete_id` exist to confirm it.

### Profile invite links

A different problem from the club join link above: that one lets a
stranger self-register as a brand-new athlete. This one lets an admin
(for an athlete, also a club admin) invite a specific *existing*
`nk_athletes`/`nk_coaches`/`nk_referees` record (added to the roster ahead of time, with no login of
its own yet) to get its own account — pre-linked to that exact profile,
optionally pre-joined to a club, and approved immediately rather than
landing in `pending`. There's no mailer anywhere in this app (checked —
no nodemailer/SMTP/any email-sending dependency), so "send a link to an
email address" means generate a link tied to that email for the admin to
copy and share themselves, not an actual sent email.

- `nk_profile_invites` (`profile_type` — `'athlete'|'coach'|'referee'`,
  `profile_id`, `email`, `club_id` nullable, `token` unique, `expires_at`)
  is a single shared table for all three profile types rather than
  triplicating invite columns across three tables — `profile_id` isn't a
  foreign key since which table it points at depends on `profile_type`.
  A unique constraint on `(profile_type, profile_id)` means generating a
  new invite for a profile replaces any still-pending one, same
  "regenerate replaces" convention as `nk_clubs.join_token`; unlike that
  token, an invite expires (14 days — `api/src/utils/profileInvites.js`'s
  `INVITE_TTL_INTERVAL`) since it's tied to one specific recipient rather
  than shared indefinitely. Deleting the person deletes their unused
  invite with them (`deleteProfile` in `profileInvites.js`, used by all
  three profile `DELETE` routes), since there's no foreign key to do it. Which tables go with which `profile_type` is one map,
  `api/src/utils/profileTypes.js` — never build a table name from the
  type, "coach" + "s" isn't "coaches".
- `GET/POST/DELETE /api/athletes/:id/invite-link`,
  `/api/admin/coaches/:id/invite-link`, and
  `/api/admin/referees/:id/invite-link` (thin wrappers in each profile's
  own route file around `getInvite`/`createInvite`/`deleteInvite` from
  `profileInvites.js`) read the current invite, generate/regenerate one
  from a submitted `{email, club_id?}`, or revoke it.
- **Permission**: `canManageProfileInvite(user, profileType, profileId,
  clubId)` in `permissions.js` — a global admin always can. A club-admin
  coach can, for an athlete, if either they already belong to a club the
  coach administers, *or* the invite's own target `club_id` is one the
  coach administers (covers inviting someone brand new straight into your
  own club, which the "already a member" check alone couldn't). Inviting a
  coach or a referee is always admin-only: whoever opens the link *is* that
  person from then on, in every club a coach belongs to, and referees have
  no club-membership concept anywhere else in the app.
- `GET /api/public/invites/:token` (`publicProfileInvites.js`,
  unauthenticated, same reasoning as `publicJoin.js`) resolves a token to
  the invited profile's name, type, and club name (if any) — never
  exposing anything else about the profile.
- Surfaced as an "Own login" section with "+ Invite" (`ProfileInviteLink`,
  a component shared across `Athletes.tsx`, `admin/Coaches.tsx`, and
  `admin/Referees.tsx` rather than three near-duplicates) near the bottom
  of each profile's edit drawer — "+ Invite" opens an email input + (for
  athlete/coach only; `showClubPicker={false}` for referees) a club
  `Picker` when no invite is pending, or the link + Copy/Revoke once one exists. A 403
  from its initial `GET` (not a club admin of any relevant club) makes
  the whole section render nothing, rather than showing a control that
  would just fail — there's no separate client-side permission
  computation to keep in sync with the server's.
- `POST /api/auth/register` accepts an `invite_token` instead of
  `email`/`wants_*`/`requested_club_id` when redeeming one (checked
  first, before any of the normal-registration validation) —
  `registerViaInvite` in `auth.js` looks the token up
  (`findInviteByToken`), and in one transaction: inserts `nk_users` with
  `status='active'` and the matching `athlete_id`/`coach_id`/`referee_id`
  set directly (skips `activateUser` entirely, since that function's job
  is *creating* a new profile from `wants_*` flags — here the profile
  already exists and just needs linking), inserts the
  `nk_user_athletes`/`nk_user_coaches`/`nk_user_referees` join row,
  inserts into `nk_athlete_clubs`/`nk_coach_clubs` if the invite carries
  a `club_id` (skipped for referees, which have no such table), then
  consumes (deletes) the invite so the link can't be redeemed twice.
  Always uses the invite's own stored `email`, ignoring whatever the
  registration form submitted, so the created account's email can't
  drift from what the invite was generated for.
- `Register.tsx` reads an `?invite=` query param (parallel to `?join=`)
  and resolves it via the public endpoint on mount. While resolving: a
  loading line; on success: email is pre-filled and locked (read-only)
  to the invite's own email, the checkboxes/club-picker are gone, and the
  page is headed with the person's name and "You're creating an account as
  {an athlete|a coach|a referee}[ at **{club}**]. You'll be approved
  automatically."; submission sends only `invite_token`; on an
  invalid/expired token, unlike the join-link's graceful fallback to
  plain registration, the form doesn't render at all — just an error and
  a link to log in, since (unlike a club join link) the whole point was
  linking to one specific profile, and falling through to an unrelated
  self-registration wouldn't honor what the link was for.

### Referee profiles

`nk_referees` is a third self-service profile type, a deliberately
minimal parallel to `nk_coaches`: `first_name`, `last_name`, `email`,
`phone`, `qualifications`, `photo_url`, `is_active` — no club/
association scoping and no karate-style linking, since neither applies
to officiating. It follows the exact same plumbing as athlete/coach
profiles throughout the stack:

- `nk_users.referee_id` (active pointer) + `nk_user_referees` (user ↔
  referee, many-to-many, for accounts with more than one referee
  profile) + `wants_referee` (signup intent), mirroring the athlete/
  coach columns.
- `activateUser.js` auto-provisions a referee record the same way as
  athlete/coach when `wants_referee` is set; `autoRole` prefers
  `coach > athlete > referee` when a user qualifies for more than one on
  first activation.
- `POST /api/auth/switch-role` accepts `'referee'`; `GET /api/auth/
  my-profiles` includes a `referees` array alongside `athletes`/
  `coaches`.
- `api/src/routes/referees.js` mirrors `coaches.js` (list/create/read/
  update/delete under `/api/admin/referees`, admin-gated writes) but
  without the styles sub-routes. Both `coaches.js` and `referees.js`
  additionally allow **self-edit**: a coach/referee acting as themselves
  can `PATCH` their own record, restricted to contact/profile fields
  (name, email, phone, qualifications, photo) — `is_active` (and, for
  coaches, `role`/`athlete_id`) stay admin-only.
- Frontend: `/admin/referees` (admin-only, list+drawer, mirrors
  `Coaches.tsx`). `Profile.tsx` renders a self-service editable view
  (`StaffSelfProfile`, shared with the coach case) above the generic
  account form when the active role is `referee`.

### Multiple athlete/coach profiles per account

A single login can own more than one athlete profile and/or more than
one coach profile (e.g. separate registrations at different clubs).
`nk_user_athletes` / `nk_user_coaches` (user ↔ athlete/coach, many-to-
many, mirroring `nk_parent_athletes`) hold the full set; `nk_users.
athlete_id`/`coach_id` remain single columns that point at whichever
profile in that set is *currently active* — every other permission
check and query in the codebase keeps reading those two columns
unchanged. The set is what gives access: `USER_SELECT_FIELDS`
(`api/src/utils/userFields.js`), which every request's `req.user` comes
from, reads a pointer without a matching row as empty, and the `role`
that rests on it too.

- **After any change to an account's links**, call `settleActiveProfile()`
  (`api/src/utils/activeProfile.js`) in the same transaction. The account
  goes on as the same person if it can, or else as the next profile it
  has: its own before a child it guards, then one in another role, or
  nobody. That goes for deleting a profile too, which `deleteProfile`
  (`api/src/utils/profileInvites.js`) takes care of.
- **An open app may be showing someone the account isn't any more** (a
  guardian was removed, another phone switched). So every request says who
  the screen is showing (`X-Acting-As`, the same `personKey` that says
  whose data the phone holds), and `api/src/middleware/actingAs.js`
  refuses it if that's no longer so. On a refusal, and when the app comes
  back to the front, `AuthContext.tsx` asks who the account is, and starts
  over if that's someone else. The two `personKey` functions
  (`app/src/utils/localData.ts`, `api/src/utils/userFields.js`) have to
  agree, also with the app's previous version.
- `activateUser.js` inserts into the join table alongside setting the
  single-column pointer when it self-provisions a profile.
- `PUT /api/admin/users/:id/athletes` / `/coaches` / `/referees`
  (`{athleteIds: [...]}` / `{coachIds: [...]}` / `{refereeIds: [...]}`,
  the whole set at once, same shape as `PUT /api/admin/clubs/:id/athletes`)
  let an admin link/unlink profiles from the admin Users page
  (the shared `Picker`, as in `Clubs.tsx`). The
  first profile also gives an account its role, and the last one to go
  takes it along; the reply carries the result as `user`.
- **Ticks are saved one after another** (`useSavedList`, `app/src/hooks/`):
  each `PUT` carries the whole set, so one sent before the last has been
  answered would undo it. A tick shows at once, and comes off again with a
  message if it couldn't be saved. The class register uses it as well.
- **Saving a set only writes the differences** (`saveMembers` in
  `api/src/utils/saveMembers.js`, used by these routes, the club ones and
  squads/groups). A row can say more than that someone belongs:
  `nk_user_athletes.is_guardian_link`, `nk_coach_clubs.is_admin`. Never
  delete everyone and insert the list again.
- `GET /api/auth/my-profiles` lists the calling user's own linked
  athlete/coach profiles by name. `POST /api/auth/switch-role` now
  accepts an optional `profile_id`, validated against that same set,
  and always re-sends `athlete_id`/`coach_id` on the response so the
  active pointer updates atomically with the role.
- The profile switcher lives on `Profile.tsx` (reachable via the bottom
  nav's Profile tab, not `More.tsx`): with 2+ role *types* (athlete/
  coach/parent) it renders the same pills as before; tapping "Athlete"
  or "Coach" goes straight through if the user only has one profile of
  that kind, or opens a single-select search picker (same pattern as
  `Picker`) if there's more than one. With only **one** role
  type but multiple profiles of it (e.g. two athlete profiles, no coach/
  parent role at all), the pills would never render — instead a single
  "Switch {role} profile" button opens that same picker directly, so a
  same-type multi-profile account always has a way to switch even
  without a second role type.
- Each role pill (both here and in `ProfileSwitchSheet.tsx`) shows the
  currently-active profile's display name as a small subtitle under the
  role label (`useProfileSwitching`'s `availableRoles[].name`, sourced
  from `user.athlete_name`/`coach_name`/`referee_name` - `null` for
  "parent", which has no separate named profile of its own) - so a
  same-type multi-profile account can see *which* athlete/coach is
  currently active at a glance, not just that the role itself is
  available.
- The switcher's data/logic (`availableRoles`, `singleRoleMultiProfile`,
  `handleRoleClick`, the picker state) live in a shared
  `useProfileSwitching()` hook (`app/src/hooks/useProfileSwitching.ts`),
  used by both `Profile.tsx`'s own "Acting as" widget and a second entry
  point: swiping up on the bottom nav's Profile tab
  (`ProfileSwitchSheet.tsx`, wired up in `Shell` in `App.tsx`) opens the
  same role-pills-or-picker UI in a `Modal` bottom sheet, for switching
  identity without leaving the current page first. This started as a
  press-and-hold, but a *stationary* hold on an `<a>` trips the mobile
  browser's own long-press context menu (copy link / open in new tab)
  before any in-app timer gets a chance to fire, so the gesture is a
  swipe instead: `Shell`'s pointer handlers fire once the drag exceeds
  `SWIPE_THRESHOLD` (`ui.tsx`, the same 64px used by the row-swipe
  components) upward while staying within that same distance sideways.
  The tab also sets `touch-action: none`, `user-select: none`, and
  `-webkit-touch-callout: none`, plus preempts `onContextMenu`, as extra
  insurance against the native menu regardless of gesture. Swiping with
  nothing to switch to (`!canSwitch`) shows a `Toast` ("No other profile
  to switch to") instead of silently doing nothing. Either way the
  gesture suppresses the tap-navigation to `/profile` that would
  otherwise still fire on pointer-up afterward (same `justDraggedRef`-
  style ref pattern `Schedule.tsx`'s `DayView` uses for its own drag).
- `athlete_name`/`coach_name` (the active profile's full name) are
  computed server-side and included on every user-returning auth
  response (`USER_SELECT_FIELDS` in `api/src/utils/userFields.js`).
  `Shell` in `App.tsx` renders them as a small red banner ("Viewing as
  {name} (Athlete/Coach)") above every page whenever the active role is
  athlete or coach.
- `athlete_photo_url`/`coach_photo_url`/`referee_photo_url` (the active
  profile's own photo — distinct from `nk_users.photo_url`, the login
  account's own, set via `Profile.tsx`) are likewise computed in
  `USER_SELECT_FIELDS` and included on every auth response. `Shell`
  picks whichever matches the active `role` (falling back to the
  account's own `photo_url` if that profile has none) as `profilePhoto`.
  Rather than a small circular `Avatar` badge, the photo fills the
  bottom nav's cut-corner Profile tab as its `background-image` (its
  existing `bg-red-200` shape/`clipPath` stays as the fallback when
  there's no photo), with a `bg-gradient-to-t from-stone-900/70` scrim
  layered under the label (plus `textShadow` on the text itself) so
  "ATHLETE"/"COACH"/etc. stays legible over whatever colors are in an
  arbitrary photo - a small white underline bar substitutes for the
  red/stone text-color distinction the tab otherwise uses to show which
  tab is active, since text color alone wouldn't reliably show up over a
  photo either. `Avatar` (the small circular badge) still renders, but
  only as the no-photo fallback.
- **Fixed: a solid white wedge showed next to the diagonal cut.** The
  `clip-path` on the Profile tab's colored/photo layer only fills the
  polygon itself; the small triangular remainder of that tab's `w-24`
  box (outside the cut, at the bottom) used to fall through to the
  `<nav>` element's own `bg-white/95`, so a stray white sliver sat right
  at the diagonal seam. `bg-white/95 backdrop-blur` (and the safe-area
  bottom padding) moved off `<nav>` itself and onto the tab-strip
  container div instead, to isolate the fix to just the Profile tab's
  own box. **First attempt regressed the diagonal shape entirely** (a
  plain grey box, no red/photo cut at all) by adding `bg-stone-100`
  directly to the Profile `NavLink`: that `<a>` is `position: relative`
  with no `z-index`, so it never establishes its own stacking context,
  which means its `-z-10` clipped children don't stack against *its*
  background at all — they escape to the nearest ancestor that *is* one
  (`<nav>`, always a stacking context since it's `fixed`), landing in
  that ancestor's z-index:auto layer alongside the `<a>` itself, which
  paints *after* (on top of, i.e. hiding) the escaped `-z-10` children.
  The fallback fill has to be another escaping negative-z sibling
  instead, ordered behind the existing ones by using a more-negative
  z-index: an extra `<span className="absolute inset-y-0 left-0
  right-0 -z-20 bg-stone-100" />`, unclipped, as the first child inside
  the `NavLink` (behind the `-z-10` clipped color/photo layer and
  scrim). That correctly fills only the wedge outside the clip-path
  while leaving the diagonal shape itself untouched.
  **Second fix: that fallback still read as a differently-colored
  patch next to the tab strip.** `bg-stone-100` is the page's own flat
  background color, but the tab strip's actual rendered color is
  `bg-white/95` blended over that same `bg-stone-100` backdrop - visibly
  closer to white than plain stone-100 on its own. The wedge's fallback
  span now uses that exact same `bg-white/95 backdrop-blur` instead, so
  it reads as a seamless continuation of the tab strip rather than a
  subtly different shade of grey next to it.

- **Fixed: an account with `is_admin` as its only capacity - no linked
  athlete/coach/referee profile at all - showed as "Athlete" on the
  bottom nav's Profile tab and tried to navigate to `/profile`.** The
  tile's label/photo (`profileLabel`/`activeProfileName`/
  `activeProfilePhoto` in `Shell`) keyed purely on `user.role`, not on
  whether the matching `*_id` actually existed - so a dangling state
  (`role` left over as `'athlete'` with `athlete_id` null, reachable via
  `admin/Users.tsx` setting role and profile-linkage independently) read
  as a real athlete profile even though there wasn't one, and tapping it
  led to a page with nothing meaningful to show. `Shell` now computes
  `hasProfile = !!(athlete_id || coach_id || referee_id)` first; with no
  profile at all it renders a plain static `<div>` reading "Admin" in
  the tile's place - same size/position, but not a `NavLink`, since
  there's no `/profile` content worth linking to (every role/id-gated
  section on `Profile.tsx` would stay hidden for it anyway).
- **Fixed: on iPhone, the Schedule list view's floating "+" and "jump to
  today" buttons (and the athlete social profile's floating "+ new post"
  button) overlapped the bottom tab nav and the last bit of scrollable
  content instead of floating cleanly above the nav.** Each of those,
  plus `<main>`'s own bottom padding in `App.tsx` (reserving room for the
  fixed nav so a page's last item can scroll fully into view), used a
  flat `bottom-24`/`pb-24` (96px) with no allowance for the iPhone home
  indicator - but the nav itself already reserves `env(safe-area-inset-
  bottom)` on top of its own height (each tab's own `pb-[env(safe-area-
  inset-bottom)]`), so on a device with a non-zero inset the nav renders
  taller than that flat 96px assumes, and everything sized against the
  old flat value ends up too low, colliding with the now-taller nav.
  Every one of those four spots now uses `bottom-[calc(6rem+env(safe-
  area-inset-bottom))]`/`pb-[calc(6rem+env(safe-area-inset-bottom))]`
  instead (6rem = the original 96px) - unchanged on devices with no
  inset (Android, desktop - `env()` there is just `0`), correctly taller
  on an iPhone. Any *future* fixed/absolute element meant to "float
  above the bottom nav" needs the same treatment, not a bare `bottom-24`.
- **Fixed: installed as a PWA on iOS (Add to Home Screen), the app
  rendered under the status bar - fine in a plain Safari tab, broken
  once launched standalone.** `index.html`'s
  `apple-mobile-web-app-status-bar-style` is `black-translucent`, which
  makes the status bar transparent and lets page content draw underneath
  it - intentional (it's what gives a from-the-very-top hero look), but
  it means the app itself is responsible for keeping content clear of
  that area, the same way it's already responsible for clearing the
  home indicator at the bottom (see above). A normal Safari *tab* never
  exposes this, since Safari's own chrome occupies that space regardless
  of what the page does - only `display: standalone` (the PWA's actual
  install target) removes that chrome and reveals whichever gap the page
  didn't account for, which is why this only ever showed up once
  installed, not in the browser. `App.tsx`'s `Shell` component (the
  `<main>` wrapping every route that has the bottom tab nav) now adds
  `pt-[env(safe-area-inset-top)]` alongside its existing bottom padding;
  `Drawer`, `Modal` and `Toast` (`ui.tsx`) and the player lie over
  `Shell`, so each keeps clear of both edges itself
  (`app/tests/local/panel-edges.spec.ts`).
  `Profile.tsx` and `FrontDoor.tsx`, which `Login.tsx` and `Register.tsx`
  open with (whose app it is, what the page is for, then the form), are
  rendered outside `Shell`, so they don't inherit that fix, and get the
  same treatment directly on their own top-level wrapper. Since `Profile.tsx`'s athlete
  self-view renders `AthleteSocialProfile`'s hero photo (with an edit-
  toggle button pinned to its own top-right corner) as the very first
  thing in the tree, that one in particular would otherwise sit partly
  behind the status bar. Same `env()`-is-`0`-elsewhere safety as the
  bottom-inset fix: no visible change on Android/desktop/a plain Safari
  tab, correct clearance only where the inset is actually non-zero (an
  installed iOS PWA on a notched/Dynamic-Island device).

### Osu — admin chatbot & MCP server

"Osu" is a Claude-powered chat assistant for admins, plus a standalone MCP
(Model Context Protocol) server exposing the same task-performing tools to
any MCP client. Both surfaces share one set of tool definitions so they can
never drift apart on what a tool does or what it's called:

- `api/src/mcp/tools.js` is the single source of truth: an array of
  `{name, description, input_schema, handler}` — plain JSON Schema (not a
  Zod/validation-library shape), reusable as-is for both Claude's tool-use
  API and MCP's `tools/list`. Handlers talk to the database directly
  (`pool`/`activateUser`), the same way `activateUser.js` does, rather than
  going through the HTTP routes. Current tools: `get_current_date`
  (returns today's UTC date, weekday name, and time - no input; exists
  for Osu to re-check or compute a relative date like "next Tuesday"
  mid-conversation), `list_clubs`, `create_club`, `list_athletes`,
  `list_pending_users`, `approve_user` (wraps `activateUser`, same
  auto-provisioning as the admin Users page), `list_events`,
  `create_event` (single, non-repeating, no athletes assigned — a
  deliberately narrower slice of what `POST /api/events` supports, kept
  simple for a first cut), `web_search` (calls the Brave Search API
  directly with its own `nk_settings`-backed key lookup, since the
  handler runs outside `osu.js`; returns up to 8 `{title, url, snippet}`
  results), `search_videos` (Brave's *video* search endpoint, same key -
  results are biased to `site:youtube.com` by default since `MediaField`
  (`ui.tsx`) only ever renders a real inline embed for a YouTube link;
  any other video URL just shows as plain text), `list_training_session_types`,
  and `create_training_session` (builds a session - title/explanation/type +
  an ordered list of exercise/rest items - in one call, mirroring
  `trainingModules.js`'s own `checkItem` validation directly since this
  file talks to the DB rather than through the HTTP routes; still writes to
  `nk_training_modules`/`nk_training_module_items` internally, but every
  name and field Osu itself sees - tool names, JSON keys, and its own
  reply text, per `osu.js`'s system prompt - says "session," never
  "module," since the model otherwise picks up "module" from the tool
  surface regardless of prose instructions telling it to say "session").
  Also `search_exercises` and `get_exercise_details` (AscendAPI's
  ExerciseDB, same `api/src/utils/ascendApi.js` helper the coach-facing
  `exerciseSearch.js`/Training-modules import picker uses -
  `normalizeExerciseListItem`/`normalizeExerciseDetail` are shared
  between the two so they can't drift apart on field names): search by
  name (fuzzy, by relevance), then fetch one match's real
  name/explanation/`video_url` to drop straight into a
  `create_training_session` item. ExerciseDB only covers general
  fitness/gym exercises, not karate-specific techniques or drills - the
  system prompt tells Osu to reach for `search_exercises` first for the
  former and fall back to `search_videos` for the latter, rather than
  querying ExerciseDB for something like "roundhouse kick" that it won't
  have. The latter three (plus these two) exist so Osu can build a
  training session end-to-end from a request like "make a warm-up for
  8-year-olds": research technique via `web_search`, find real content
  per exercise via `search_exercises`/`get_exercise_details` or
  `search_videos` as appropriate (skipped for an item if nothing
  suitable turns up - not mandatory), then call `create_training_session`
  once the shape is concrete. Osu's system prompt (`osu.js`) tells it to
  ask a clarifying question first (focus area, skill level, roughly how
  many exercises, sets/reps vs. timed vs. distance) rather than guess
  when a training-session request is too vague to build from -
  explicitly closing the "fill it with a reasonable default" loophole,
  since a plausible guess is still a guess - and never to invent a
  `video_url` that didn't come from one of those tools or the admin
  themselves.
  `list_training_sessions` (search existing sessions by title) and
  `create_training_program` extend this to Training Programmes: a
  programme's weekly pattern references *existing* sessions by id, so
  Osu looks one up via `list_training_sessions` (or builds it first with
  `create_training_session` if none fits) rather than inventing an id -
  `create_training_program` itself rejects any `training_session_id` that
  doesn't exist as a proactive check before hitting the FK constraint.
  Mirrors `trainingPrograms.js`'s own session-insert shape (`position`
  ordering same-weekday slots). The system prompt is explicit that this
  tool only defines the pattern - it doesn't enroll anyone - and to lean
  even further toward asking first, since a programme request bundles
  several under-specified choices (which sessions, which weekdays, how
  many weeks) at once. `create_training_session` and
  `create_training_program` also carry `input_examples` (a Messages API
  field for schema-validated sample inputs, sent as a sibling of
  `input_schema` rather than nested inside it - `osu.js`'s `CLAUDE_TOOLS`
  mapping splits it back out; the MCP server's own tool listing in
  `server.js` doesn't support the field, so it's simply absent there,
  no extra handling needed). `tools.js` also exports
  `todayInfo()` directly (the same function `get_current_date`'s handler
  calls) so `osu.js` can state today's date up front in the system prompt
  (see below) without spending a tool round-trip on the common case.
  `search_knowledge_base` retrieves grounded context from the admin/
  coach-managed document repository - see "Osu Knowledge Base" below for
  the full ingestion pipeline; the tool handler itself is just a thin
  call into `searchKnowledgeBase()`, shared with the admin page's own
  test-search panel.
- `api/src/mcp/server.js` is a standalone MCP server (stdio transport, the
  low-level `@modelcontextprotocol/sdk` `Server` class — not the
  Zod-based `McpServer` convenience wrapper, precisely so it can reuse the
  same plain JSON Schema `tools.js` already defines) that any MCP client
  (Claude Desktop, another Claude Code session, etc.) can connect to. Run
  it directly with `npm run mcp` from `api/`. It carries the same
  admin-equivalent trust as the chat route below — anyone who can run it
  can call any tool — so it's meant for admins running it themselves, not
  for exposing over a network.
- `POST /api/osu/chat` (`osu.js`, gated by `authorize.requireAdmin` — the
  chatbot is admin-only for now, per the initial ask) is the chat backend.
  Stateless per request: the client resends the full conversation as
  `{messages: [{role, content}, ...]}` (plain strings, no tool blocks —
  a prior turn's tool calls don't need to be replayed for the model to
  stay coherent, only its final text reply does), and the server runs a
  manual Claude API tool-use loop in-process (model `claude-opus-4-8`,
  adaptive thinking, capped at `MAX_TOOL_ITERATIONS` steps as a runaway
  guard) directly against `tools.js`'s `callTool`, returning
  `{reply, actions}` where `actions` is every tool call made this turn
  (name/input/output or error) so the UI can show what Osu actually did,
  not just what it said. Its system prompt is built fresh per request
  (`buildSystemPrompt()`, not a module-level constant) so it can open
  with "Today is Monday, 2026-07-20 (current time HH:MM UTC)" using
  `tools.js`'s `todayInfo()` — the date is already in the model's context
  from the very first turn rather than something it has to ask about or
  spend a tool call discovering for the common "today"/"this week" case.
- `Osu.tsx` (route `/osu`, `RequireAuth adminOnly`, tile in `More.tsx`'s
  Admin section) is a plain chat UI — message bubbles plus small "🔧
  tool_name" chips under each assistant reply for any tool calls made,
  hovering a chip shows its input as a tooltip. It's a deliberate
  exception to the list+drawer convention in `CLAUDE.md`: a conversation
  isn't an entity list, so it doesn't try to force-fit that pattern.
- **API key configuration is in-app, not `api/.env`-only.** The
  `ANTHROPIC_API_KEY` this needs was originally `.env`-only, which meant
  setting it up required server access no admin actually had — the key
  was simply never set, and every chat attempt silently 500'd. `osu.js`
  now reads the key from `nk_settings` (key `anthropic_api_key`, same
  key-value table `settings.js` already uses for the branding icon) via
  `getClient()`, falling back to `process.env.ANTHROPIC_API_KEY` for
  back-compat with a real `.env`-configured deployment; it constructs the
  Anthropic SDK client lazily per request rather than once at module load
  specifically so a key saved through the UI takes effect on the very
  next request, no redeploy or restart needed (cached by key value so
  repeat requests don't pay a DB round trip). `GET`/`PATCH`/`DELETE
  /api/admin/settings/anthropic-key` (also `settings.js`) manage it — GET
  only ever reports `{configured: boolean}`, never the key itself, so the
  admin UI can detect "needs setup" without displaying or re-requesting a
  live secret. Configuration lives at its own route,
  `admin/OsuApiKey.tsx` (`/admin/osu-api-key`, tile under More's
  "Configuration" section — a new grouping, separate from "Admin",
  reserved for this kind of server-wide setting rather than an
  entity to manage), not inline on the chat page itself, so it's
  discoverable independent of ever landing on `/osu` first; it shows a
  "✓ Configured"/"Not configured" status line, a field to set or replace
  the key, and (once configured) a `DeleteButton`-confirmed "Remove key".
  `Osu.tsx` checks configuration status on load and shows a short message
  pointing to that page (as plain text, not a link — key management lives
  solely under Configuration now) instead of the chat UI when
  unconfigured; a `409` from `/osu/chat` itself (key removed after the
  page already loaded) falls back to the same message as a defensive
  backstop, distinct from any other chat error (a bad/expired key still
  reaches Claude's API and surfaces as a normal request failure, not a
  bounce back to the unconfigured state). `settings.js` factors the
  GET/PATCH/DELETE triple into a `registerSecretRoutes(path, settingsKey,
  envFallback)` helper, since the Anthropic key was the first of what are
  now two near-identical secrets.
- **Web search** (`web_search` tool, above) needs its own key the same
  way: a Brave Search API key, stored under `nk_settings` key
  `brave_api_key`, managed via `GET`/`PATCH`/`DELETE
  /api/admin/settings/brave-key` (same `registerSecretRoutes` helper) and
  configured at `admin/BraveApiKey.tsx` (`/admin/brave-api-key`, tile
  under More's "Configuration" section, alongside the Osu key). Unlike
  the Anthropic key, an unconfigured Brave key doesn't block the rest of
  Osu — the tool itself throws a descriptive error that surfaces as a
  normal failed tool call, since chat still works for everything else.
- Needs `ANTHROPIC_API_KEY` set in `api/.env` (see Environment Variables
  below) — the Anthropic SDK's default client reads it directly from the
  environment, no extra plumbing. `BRAVE_API_KEY` is the equivalent
  `.env` fallback for web search, both optional given the in-app
  configuration pages above.

### Osu Knowledge Base (vector search)

An admin/coach-managed document repository (PDF, Word doc, plain text,
HTML, a plain link, or a standalone image) embedded into
[pgvector](https://github.com/pgvector/pgvector) so Osu's
`search_knowledge_base` tool (above) can retrieve grounded context -
club policy documents, technique notes, seminar handouts, reference
images, etc. - instead of only ever answering from live app data.

- **Embeddings: Voyage AI, `voyage-multimodal-3`** (`api/src/utils/
  voyage.js`) - the same model embeds both text and images into one
  vector space, so every source type here shares a single pipeline/index
  rather than needing a separate image embedder. No official `voyageai`
  SDK dependency - a hand-rolled `fetch` wrapper, matching
  `api/src/utils/ascendApi.js`'s own shape for RapidAPI. Key stored the
  same way as every other third-party key in this app
  (`registerSecretRoutes("/voyage-key", "voyage_api_key",
  "VOYAGE_API_KEY")` in `settings.js`, configured at
  `admin/VoyageApiKey.tsx`, `/admin/voyage-key`, tile under More's
  "Configuration" section) - plus a `POST /admin/settings/voyage-key/test`
  route (same shape as S3's own connection test) that embeds a sample
  string and reports the dimension count back.
- **Vector store: pgvector**, a Postgres extension, on the app's own
  database rather than a separate vector DB service. **Deployment
  prerequisite**: the app's DB role can't self-provision the extension
  (needs superuser or a "trusted" extension) - `CREATE EXTENSION IF NOT
  EXISTS vector` is a one-time manual step per environment (see First-
  time setup above), deliberately NOT part of `migrate.js`'s own
  statement list, since a failure there would stop every later migration.
  The entries that need the extension wait until it is there.
- **Schema** (`api/scripts/migrate.js`): `nk_kb_documents` (title,
  `source_type` one of pdf/docx/text/html/link/image, `source_url`,
  `raw_text`, `uploaded_by_user_id`, `status` ready/failed +
  `error_message`) and `nk_kb_chunks` (`document_id`, `chunk_index`,
  `content` or `image_url`, `embedding vector(1024)`, an HNSW index on
  `embedding` with `vector_cosine_ops`). Only a document uploaded *as* a
  standalone image gets embedded via Voyage's image mode - extracting
  images embedded inside a PDF/DOCX is out of scope.
- **Ingestion** (`api/src/routes/knowledgeBase.js`, `authorize("coach")`
  throughout, mounted `/kb`): `POST /kb/documents` accepts either a
  multipart file (extracted via `pdf-parse` v2's `PDFParse` class for
  PDF, `mammoth` for .docx, `parse5` for HTML/a link's fetched page,
  direct UTF-8 read for plain text) or a JSON `{source_type: "link",
  source_url}` body (fetched server-side). Uses a separate
  `multer.memoryStorage()` (not `uploads.js`'s `ConfigurableStorage`,
  which streams straight to disk/S3 without buffering) since text
  extraction needs the raw buffer in-process; the buffer is then
  persisted to the same local-disk-or-S3 destination
  `getS3Config()`/`publicUrlFor()` (`api/src/utils/s3.js`) would choose,
  landing in the same physical location `uploads.js`'s own
  `express.static` already serves. Runs synchronously within the
  request (extract → chunk → embed → insert, respond once done) - no
  background-job infrastructure exists anywhere in this app, matching
  how training-programme enrollment's own bulk event generation works.
  A failure (bad file, Voyage API error) still inserts the document row
  with `status: "failed"` and `error_message` set, no chunks, rather
  than a bare 500 - the admin page shows it as a "Failed" badge instead
  of silently vanishing. `chunkText()` (`api/src/utils/
  knowledgeBase.js`) is simple fixed-size character chunking with
  overlap, no semantic splitting.
- **Search** (`searchKnowledgeBase()`, same `knowledgeBase.js` util,
  shared by `GET /kb/search` and Osu's tool): embeds the query
  (`input_type: "query"`, Voyage's asymmetric models expect this to
  differ from how stored content was embedded), then `ORDER BY embedding
  <=> $1 LIMIT $2` against `nk_kb_chunks` joined to its parent document.
  Caps each returned chunk to ~800 characters - `osu.js`'s tool loop
  (non-streaming, a flat `max_tokens`, tool results are raw
  `JSON.stringify`'d) does no truncation or compaction of its own, so
  this has to happen here.
- **Admin page** (`admin/KnowledgeBase.tsx`, `/admin/knowledge-base`,
  tile under More's "Coach" section since management is coach/admin like
  Training Modules, not admin-only): standard list+drawer, an `AddButton`
  drawer with a file-upload/paste-a-link toggle, and a "Test search"
  panel at the bottom (query box hitting `GET /kb/search`) so an admin
  can sanity-check retrieval without going through Osu at all.

### Google Calendar sync

One-way, automatic, per-user sync of Schedule (`nk_events`) into each
member's own Google Calendar. Connect once (self-service OAuth) and
every event that member's on stays mirrored going forward, with no
further action — a push triggered by writes to `nk_events` in this app,
not a pull from Google's side.

- **Primary calendar, not a dedicated one.** Syncs straight onto each
  user's own primary Google Calendar (`nk_google_calendar_accounts
  .calendar_id`, defaults to `'primary'`) via the
  `calendar.events` OAuth scope, deliberately avoiding a dedicated
  secondary calendar — that needs the `calendar` scope, which Google
  classifies as **restricted** and requires a paid third-party CASA
  security assessment to get out of Testing publishing status.
  `calendar.events` is merely **sensitive**: still needs Google app
  verification (a reachable Privacy Policy page, an OAuth consent screen
  review), but no paid audit.
- **No SDK dependency.** `api/src/utils/googleCalendar.js` calls Google's
  OAuth2 and Calendar v3 REST endpoints directly with `fetch`, matching
  the precedent already set by `geocode.js` for talking to an external
  API, rather than adding the `googleapis` npm package for a handful of
  endpoints.
- **Tokens encrypted at rest.** Unlike `nk_settings`'s plaintext app-wide
  API keys (Anthropic/Brave — a leak there costs the app money), a
  Google refresh token is a live credential into an individual member's
  own Google account, so `access_token`/`refresh_token` are encrypted
  with AES-256-GCM (`api/src/utils/tokenCrypto.js`, Node's built-in
  `crypto`, no new dependency) before they touch
  `nk_google_calendar_accounts`, using a `.env`-only
  `GOOGLE_TOKEN_ENCRYPTION_KEY` (32 random bytes, base64).
- **Which users an event syncs to** is resolved via `nk_user_athletes`
  (the *full* set of athlete profiles a login owns), not
  `nk_users.athlete_id` (just the currently active profile pointer used
  everywhere else in the app) — background sync isn't tied to whichever
  profile a user happens to be viewing right now, so it covers every
  athlete profile their account can switch to. Coaches/admins can still
  connect, but nothing syncs to them unless they also own an athlete
  profile, matching the athlete-centric `nk_event_athletes` roster model.
  Itinerary sub-items (`nk_event_items`) are not synced — a training
  module's copied exercises get placeholder one-minute-apart times,
  which would be nonsensical as real calendar entries.
- **Event → Google time translation** (`eventToGoogleBody`) handles
  three shapes: no times at all → an all-day event (`end.date` computed
  as `end_date + 1 day`, since Google's `end.date` is exclusive but this
  app's own `end_date` is inclusive); times set with `daily_times =
  false` → one continuous `dateTime` span even across multiple days, no
  Google recurrence; times set with `daily_times = true` → the same slot
  repeats identically every day, the one case needing Google's own
  `recurrence` RRULE — a different mechanism than this app's separate
  `repeat` feature, which already generates independent `nk_events` rows
  needing no Google-side recurrence at all.
- **Fire-and-forget sync-on-write.** Every hook in `events.js` (create,
  update, roster change, delete, series delete) calls into
  `googleCalendar.js` without ever `await`ing it on the response path —
  a Google API hiccup is caught and logged, never breaking the
  underlying CRUD operation. There's no background job/queue
  infrastructure in this app (single Express process under PM2), so this
  deliberately avoids needing one.
- **Deletion capture-before-cascade.**
  `nk_google_calendar_events.event_id` has `ON DELETE CASCADE` to
  `nk_events`, so the link row holding `google_event_id` (the only
  record of which Google event to delete) vanishes the instant the
  `nk_events` row is deleted. The delete/series-delete handlers `SELECT`
  the affected `(user_id, calendar_id, google_event_id)` rows **before**
  the `DELETE FROM nk_events`, and fire the Google-side deletes off that
  pre-captured snapshot.
- **Broken connections surface, they don't fail silently.** A refresh
  failure (revoked grant, or an admin rotating the OAuth client secret —
  which invalidates every existing refresh token issued under the old
  client at once) sets `needs_reauth = true` /
  `last_error` on the account row; every sync call treats that account
  as "skip, don't retry" until the user reconnects, and
  `GoogleCalendarConnect.tsx` (route `/google-calendar`, tile in
  `More.tsx`'s top personal-settings section) surfaces it as "connection
  needs to be renewed" rather than quietly doing nothing forever. The
  callback sends people back to that same page (until December 2026 to
  `/more/google-calendar`, which never existed).
- **Admin configuration** reuses `settings.js`'s existing
  `registerSecretRoutes` helper for the app's own OAuth Client ID/Secret
  (`GET`/`PATCH`/`DELETE /admin/settings/google-client-id` and
  `-client-secret`) plus a plain (non-secret) `GET`/`PATCH
  /admin/settings/default-timezone` pair — one global IANA timezone
  covers every synced event, since the app has no per-club timezone
  concept anywhere today. Configured at
  `admin/GoogleCalendarConfig.tsx` (`/admin/google-calendar-config`, tile
  under More's "Configuration" section).
- **7-day tokens until Google verification is complete.** Until the
  Google Cloud project's OAuth consent screen reaches **Production**
  publishing status (submitted for verification, which requires a
  reachable Privacy Policy page), refresh tokens Google issues expire
  after 7 days regardless of anything this code does — a hard rule tied
  to Testing status, not a bug here.
- Needs `GOOGLE_OAUTH_REDIRECT_URI`, `PUBLIC_APP_URL`,
  `GOOGLE_TOKEN_ENCRYPTION_KEY` set in `api/.env` (see Environment
  Variables below); `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` are an
  optional `.env` fallback, since the in-app admin page above is the
  primary way to configure them.

### Training Programmes

A Training Programme is a weekly pattern of training sessions (which
weekday, which existing training module — see "Naming" below) repeated
over `duration_weeks`. An athlete (or their coach, on their behalf)
"enrolls" from a chosen start date, which bulk-generates the individual
`nk_events` rows for it; those then behave exactly like any other
Schedule event (individually editable, Google-Calendar-synced), plus two
bulk operations scoped to the whole enrollment.

- **Naming**: "Training Module" is renamed to **"Training Session"** in
  the UI only — `nk_training_modules`, `training_module_id`, and
  `/training-modules` all keep their existing names internally, since a
  full rename would touch every FK and call site for zero functional
  payoff. `admin/TrainingModules.tsx` is now titled "Training" with a
  two-tab segmented control — "Sessions" (the existing CRUD, relabeled)
  and "Programmes" (this feature) — reached at two routes:
  `/admin/training-modules` (coach/admin, unchanged, defaults to
  Sessions) and a new `/training-programs` (any active user, defaults to
  Programmes, and is the *only* tab shown at all for a plain athlete —
  confirmed via research that athletes have no existing route into this
  page, despite CLAUDE.md previously claiming otherwise; that claim
  referenced an `App.tsx` `ATHLETE_TABS`/`DEFAULT_TABS` symbol that no
  longer exists, since superseded by `navTabs.ts`'s `NAV_TAB_REGISTRY`).
- **Schema** (`api/scripts/migrate.js`): `nk_training_programs` (title,
  explanation, `type_id` shared with `nk_training_module_types`, icon,
  `duration_weeks` 1-52); `nk_training_program_sessions` (`program_id`,
  `weekday` 0-6, `training_module_id`, `position` — multiple sessions per
  weekday are allowed, e.g. an AM/PM double);
  `nk_training_program_enrollments` (`training_program_id` nullable so an
  enrollment survives the programme definition later changing,
  `athlete_id` — whose calendar, not who acted — `created_by_user_id` as
  a nullable audit trail, `start_date`). `nk_events` gains
  `program_enrollment_id` (`ON DELETE CASCADE` from the enrollment — the
  same "wipe every generated event via one FK" shape `recurrence_id`
  already gives the `repeat` feature's series-delete, just for a
  heterogeneous set of events instead of repeats of one) and
  `sequence_index` (generation order 0..N-1, set once, never recomputed).
- **Enrolling** (`POST /training-programs/:id/enroll`, in the new
  `api/src/routes/trainingPrograms.js`) resolves target athletes via
  `resolveAthleteIds` (moved from `events.js` into
  `api/src/utils/permissions.js` alongside `coachSharedAthleteIds`, so
  both files share one source of truth) — an athlete caller is always
  forced onto just themselves; a coach/admin can pass explicit
  `athlete_ids` to bulk-enroll a squad, generating one enrollment + one
  full set of events **per athlete** (never sharing an `nk_events` row
  across athletes here, even though the schema could - a later
  shift/delete is scoped per-enrollment). Capped at
  `MAX_PROGRAM_ENROLLMENT_EVENTS = 40` total generated events (a
  purpose-built limit, not reused from the unrelated `repeat` feature's
  `MAX_REPEAT_OCCURRENCES = 60` — each unit here is a heavier multi-item
  event). Each distinct module's items are pre-fetched once before the
  generation loop (via `copyModuleItemsToEventItems`'s new
  `preloadedItems` param) rather than re-querying identically for every
  occurrence, since the weekly pattern repeats every week. Generated
  events sync to Google Calendar exactly the way `POST /events`'s own
  `repeat` handling already does — loop-fire `syncEventToConnectedUsers`
  per event after commit, zero new sync code needed.
- **Shifting** (`PATCH /training-programs/enrollments/:id/shift`, body
  `{from_event_id, new_start_date}`) moves an enrollment's events from a
  chosen anchor session onward by the delta between that session's
  *current* date (which may already differ from its originally-generated
  date, if it was individually dragged) and `new_start_date`. Compared by
  `sequence_index`, not date — date-based comparison breaks the moment
  any other event in the same enrollment has been individually
  rescheduled out of order. Bulk-shifts the affected events'
  `nk_event_items.item_date` by the same delta too (see the bug fix
  below).
- **Bug fix bundled into this feature**: `PATCH /events/:id` (events.js)
  updated `nk_events.start_date` but never touched
  `nk_event_items.item_date`, so dragging a multi-item event's date left
  its itinerary items dated to the old day - a latent, rarely-hit issue
  the whole app already had, that this feature makes common for the
  first time (every programme-generated event has copied-in items). Now
  fixed generally: any `start_date` change bulk-shifts that event's
  items by the same delta (`item_date = item_date + (new::date -
  old::date)`, plain date+integer arithmetic — not `* INTERVAL '1 day'`,
  which returns a `timestamp` rather than a `date`).
- **Deleting a whole enrollment** (`DELETE /training-programs/enrollments/:id`)
  captures each generated event's `{user_id, calendar_id, google_event_id}`
  from `nk_google_calendar_events` *before* deleting the enrollment row —
  its cascade wipes every event (and, transitively, those link rows) the
  instant it runs, so the Google Calendar cleanup has to run off a
  pre-captured snapshot, same reasoning as `DELETE /:id/series`.
- **Adjusting one session** needs no new route at all — it's the
  existing `PATCH /events/:id`, now correct once the item-date bug above
  is fixed. A new `isEnrollmentManager(user, enrollment)`
  (`permissions.js`) gates shift/delete/enrollment-viewing: the same
  three-way shape as `isEventEditor` (admin / the athlete themselves / a
  coach sharing a club with them), just scoped to one enrollment's
  `athlete_id` instead of an event's roster, since `isEventEditor` itself
  is single-event-scoped.
- Frontend: `admin/TrainingProgrammes.tsx` (the Programmes tab's content,
  imported into `admin/TrainingModules.tsx`) is a plain list+drawer
  (search box + full-form drawer) rather than a paginated wizard — a
  programme session is just "pick an existing training session for a
  weekday," with none of the deep per-item sub-forms
  `CreateModuleWizard` exists for. Each weekday is its own accordion
  section (search box + "+ Add"/`🗑`), the same nested-line-item-in-a-
  drawer and search-based-picker shapes already used elsewhere
  (`ItemsSection` in `Schedule.tsx`, `MemberEditor` in `admin/Clubs.tsx`)
  rather than new patterns. A "My programmes" section (visible to anyone
  with an active athlete profile) lists the viewer's own enrollments,
  each opening a drawer listing its generated sessions with a
  tap-to-select "shift from here" anchor and a `DeleteButton` ("Remove
  from my calendar").

## Database

- Engine: PostgreSQL 14+
- Database name: `nadakarate`
- Table prefix: `nk_`
- Migrations: `api/scripts/migrate.js` — array of SQL statements. Each one runs once per database, in order, in a transaction of its own. Run via `npm run migrate`.

### Migration pattern

```js
const migrations = [
  `CREATE TABLE IF NOT EXISTS nk_athletes (
     id              SERIAL PRIMARY KEY,
     first_name      VARCHAR(100) NOT NULL,
     last_name       VARCHAR(100) NOT NULL,
     date_of_birth   DATE,
     email           VARCHAR(200),
     phone           VARCHAR(50),
     emergency_name  VARCHAR(200),
     emergency_phone VARCHAR(50),
     belt            VARCHAR(50) NOT NULL DEFAULT 'white',
     join_date       DATE NOT NULL DEFAULT CURRENT_DATE,
     photo_url       TEXT,
     medical_notes   TEXT,
     is_active       BOOLEAN NOT NULL DEFAULT TRUE,
     created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
];
```

## API Conventions

- All routes mounted under `/api`
- Route files export an Express Router
- Route registry at `api/src/routes/index.js` mounts all sub-routers
- JSON request/response (`Content-Type: application/json`)
- Error responses: `{ "error": { "message": "..." } }`
- Health check: `GET /api/health` → `{ "status": "ok", "version": "<commit>" }`, or 503 without a database
- Use `pool.query()` for simple queries, `pool.connect()` + client for transactions

## Frontend Conventions

- **Icons** are one drawn set, `Icon` in `components/Icon.tsx`: lines in
  the colour of the text beside them. Until December 2026 they were emoji,
  which look different on every phone and can't take the colour of the
  open tab; older passages in this file still name some of them by emoji.
  Types keep their emoji in the database: `TypeIcon` draws the ones in
  `EMOJI_ICONS` and shows any other as it is. `inkOn`/`inkOf` pick a colour
  that stands out on, or from, a type's own.
- **Nothing to show** looks the same everywhere (`components/
  ListStatus.tsx`): the page's title, search and tabs stay, one sentence
  says what happened and one button gets on with it. Before December 2026 a
  failed request replaced the page with a red line. Any address without a
  route of its own shows `pages/NotFound.tsx`, inside `Shell`, so the tab
  bar is there. Schedule loads and searches a window of dates only, so its
  message names them, and an empty one offers "Show later dates"
  (`loadMoreFuture()`), since a list that doesn't scroll can't ask for more.
- Mobile-first layout — bottom tab navigation. Profile is an `Avatar`
  showing the logged-in user's own name initials (the account, not the
  linked athlete/coach record, so no photo lookup needed) and links to
  `/profile`; Grades moved off the bottom nav into a tile on the More
  page (still its own route, rendered inside the same `Shell` layout).
  The middle two tabs depend on the active `role` (`Shell` in
  `App.tsx`): `athlete` gets Schedule + Training (the read-only
  `admin/TrainingModules.tsx` view — see the Training modules section);
  everyone else (coach, admin, parent, no role) gets Schedule + Athletes,
  same as before. Full tab order: Profile, Schedule, Athletes|Training,
  More.
- The profile switcher (multiple athlete/coach/parent identities on one
  account) lives on `Profile.tsx`, not `More.tsx` — reachable via the
  bottom nav's Profile tab for both viewing/editing your account fields
  and switching which profile you're acting as. See "Multiple
  athlete/coach profiles per account" above for the switcher's exact
  behavior.
- Vite dev server on port 5173, proxies `/api` to `localhost:3001`
- `useApi()` hook wraps fetch with auth headers (if applicable)
- Shared UI components in `components/ui.tsx` (Modal, Toast, Field, Badge, Spinner, etc.)
- Tailwind design tokens as CSS custom properties in `index.css`
- SPA routing via `react-router-dom` v7
- Build output: `app/dist/` → copied to `/var/www/nadakarate/frontend/` on deploy
- Touch targets minimum 44px height
- Use `safe-area-inset-*` for notch/home-bar padding on iOS

## PWA

The app is installable and works offline for previously-loaded data,
via `vite-plugin-pwa` (`app/vite.config.ts`):

- **Manifest** (`manifest.webmanifest`, generated at build time from the
  `manifest` option in `vite.config.ts`): name, `theme_color` (`#dc2626`,
  matching the red accent), `background_color` (`#f5f5f4`, matching the
  stone-100 page background), `display: "standalone"`.
- **Icons**: manifest `icons[].src` and `index.html`'s favicon/
  `apple-touch-icon` `<link>`s all point at `/api/public/branding/*`
  (see "App icon & social image" below) rather than static files under
  `app/public/` — this lets an admin change the icon without a new app
  deploy. `index.html` also sets the `apple-mobile-web-app-*` meta tags
  iOS needs for "Add to Home Screen" that the manifest alone doesn't
  cover.
- **Service worker**: `registerType: "autoUpdate"` (new deploys take
  over silently on next load, no "update available" prompt — acceptable
  here since the app has no user-entered draft state worth preserving
  across an update) registered from `main.tsx` via
  `virtual:pwa-register`. Workbox `runtimeCaching`: `GET /api/events`
  (matched first, before the catch-all rule below) is `NetworkOnly` — a
  cached copy is keyed by URL, which is the same whoever is asking, so it
  used to answer with the previous person's schedule after a profile
  switch; `offlineSchedule.ts` (below) keeps the one offline copy instead.
  Every other `/api/*` request uses `NetworkFirst` (try the network, 5s timeout, fall back to
  the last successful response when offline — this is the "check
  schedules with patchy gym WiFi" case from the Design Principles above)
  and images use `CacheFirst`. The app shell (JS/CSS/HTML) is precached,
  so the SPA still boots offline even before any `/api` call has ever
  succeeded.
- `navigateFallbackDenylist` excludes `/api/` paths from the SPA
  navigation fallback (not that this matters much in practice — `/api`
  calls are `fetch`, not page navigations — but keeps the rule explicit).
- **The phone holds one person's data at a time**: `nk-person` in
  `localStorage` says whose (`personKey(user)` in
  `app/src/utils/localData.ts`: the account and who it's acting as).
  `AuthContext.tsx`'s `enterAs()` — app start, login, registration,
  profile switch — compares it with who the app is about to show, and if
  that's anyone else `clearLocalData()` deletes the API and image caches
  and the saved schedule first; logging out always does. Anything new that
  keeps personal data on the phone has to be cleared there too. After
  clearing, `saveSignedIn()` puts the answer to `/auth/me` back, which is
  what the app starts from offline. Logging out takes effect
  on the phone first and tells the server second, so it works offline —
  the session is then ended at the next start (`nk-logout-pending`).
- **Schedule entries have their own offline copy** (`app/src/utils/
  offlineSchedule.ts`) — deliberately entries only, no media (an event's
  own JSON never embeds media, just a `has_media` flag; the media itself
  lives in a separate gallery fetched on demand). It's a flat,
  `localStorage`-backed list of every event object already seen, keyed by
  `id` (capped at 500, pruned to keep soonest-upcoming and
  most-recently-past first if it ever grows past that), so anything
  previously loaded stays available regardless of which sliding
  `from`/`to` window it was originally fetched under. It holds one
  person's schedule at a time, tagged with the same `personKey(user)`;
  reading it as anyone else returns nothing. That string is also
  `ScheduleManager`'s `key`, so switching profile starts the whole page
  from scratch. `load()`, `loadMorePast()` and `loadMoreFuture()` all go
  through `fetchBetween(from, to)`, whose answer replaces everything the
  page had for those dates, and an effect does the same to the saved copy
  whenever the list changes (marks included) — so a class that was called
  off doesn't come back offline. When a fetch fails, they fall back to
  `loadCachedSchedule(owner).filter(...)` for the requested date range
  instead of leaving the page blank or the scroll window stuck; `load()`
  does the same after 8 seconds without an answer. An answer can come
  long after that, so it only ever touches its own dates, and
  `fetchBetween()` asks again if something was changed on the page
  meanwhile (`changeEvents()` counts). A `useState` `offline`
  flag drives a small amber
  banner ("Offline — showing saved schedule") above the sticky header
  when a cached fallback is actually being shown; the initial-mount
  effect also listens for the browser's `online` event and re-runs
  `load()`, so the banner clears itself once connectivity returns
  without needing a manual reload.

### App icon & social image

An admin can upload a single image (More → Admin → App icon,
`app/src/pages/admin/AppIcon.tsx`) that becomes the app's home-screen
icon, favicon, apple-touch-icon, PWA manifest icon, *and* the preview
image shown when the site is shared on social media/iMessage/Slack —
one upload, all slots, no rebuild required.

- `nk_settings` (key/value table that's existed since the first
  migration) stores the chosen image's URL under key
  `branding_icon_url`. `api/src/routes/settings.js`
  (`authorize.requireAdmin`) exposes `GET`/`PATCH
  /admin/settings/branding-icon` to read/write it; the upload itself
  reuses the existing `POST /api/uploads` endpoint
  (`app/src/components/ui.tsx`'s `uploadFile`) the same way any other
  `MediaField` does.
- `api/src/routes/publicBranding.js`, mounted unauthenticated at
  `/api/public/branding/*`, serves the configured image at 7 fixed path
  aliases: `favicon-32.png`, `apple-touch-icon.png`, `icon-192.png`,
  `icon-512.png`, `icon-maskable-192.png`, `icon-maskable-512.png`, and
  `social-image.png`. It must be unauthenticated — PWA icon fetchers and
  social-media link-preview crawlers (Facebook/Twitter/Slack/iMessage)
  never carry the app's session cookie, so gating this behind
  `authorize()` (like the general `/api/uploads/files/*` static route
  is) would break every one of them. It resolves the configured
  filename from `nk_settings` and validates it against a strict
  `^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$` pattern before reading it off disk
  from `api/uploads/`, to rule out path traversal since this route has
  no auth layer to fall back on. Before any admin upload (or if
  `nk_settings` has no row yet), it falls back to a committed default
  (`api/src/assets/default-icon.jpg`).
- `index.html`'s favicon/apple-touch-icon `<link>`s and its OG/Twitter
  `<meta>` tags (`og:image`, `twitter:image`, absolute URL
  `https://nadakarate.com/api/public/branding/social-image.png` — OG
  crawlers read raw HTML only, no JS execution, so this has to be a real
  `<meta>` tag with an absolute URL, not something set client-side) and
  the PWA manifest's `icons[].src` (`vite.config.ts`) all point at these
  same 7 URLs. Because the URLs are stable and the bytes behind them
  are what changes, updating the admin-uploaded image takes effect
  immediately across app icon, favicon, and social preview — no new
  frontend deploy needed.
- Each of the 7 slots is rendered from the one configured source image
  on request via `sharp`, not served as raw passthrough bytes — this
  matters because Chrome/Android's PWA-installability check requires
  icons that are actually the declared pixel size and a real decodable
  `image/png`; serving arbitrary source dimensions/format at those URLs
  silently downgrades "Install app" to a plain bookmark-style "Add to
  Home Screen" instead of a real install. `favicon`/`icon-*`/
  `apple-touch-icon` use `fit: "cover"` (crop to fill); the two
  `icon-maskable-*` slots shrink the source to its inner ~80% ("safe
  zone") and pad the rest with the brand red (`#dc2626`) so Android's
  adaptive-icon mask can't clip anything important; `apple-touch-icon`
  is flattened onto the same brand red since iOS renders alpha as
  black; `social-image` is cropped to the OG-recommended 1200×630.
  Rendered per-request rather than precomputed at upload time, since
  traffic to these URLs is low — the `Cache-Control` header above keeps
  repeat fetches cheap.

## Suggested Page Structure (Mobile)

```
Bottom tabs:
  📅 Schedule    — today's sessions, upcoming week, tap to view/check-in
  👥 Athletes    — athlete list, search, tap for profile + grade history
  🥋 Grades      — upcoming gradings, recent results, belt tracker
  ⚙️ More        — competitions, announcements, settings, coach tools

Key flows:
  Coach opens app → sees today's sessions → taps a session → marks attendance
  Athlete opens app → sees their schedule → checks upcoming grading date
  Coach → Athletes → selects athlete → views grade history → records new grade
```

### Configurable bottom nav

The bottom nav's left "Profile" cut-corner section (`App.tsx`'s `Shell`)
is fixed and never scrolls; everything to its right lives in an
`overflow-x-auto` strip of fixed-width (`w-20 shrink-0`) tabs so it
scrolls horizontally once more tabs are configured than fit on screen.
Which tabs appear there, and in what order, is configurable rather than
hardcoded:

- `app/src/utils/navTabs.ts`'s `NAV_TAB_REGISTRY` is the single source
  of truth: a curated catalog of `{key, to, icon, label, end?,
  available(ctx)}` entries, filtered against a lightweight
  `NavRoleContext = {role, is_admin}` (not the full `User`) so the same
  registry/filtering logic serves both a real logged-in user and a
  synthetic athlete context (the club-override case below). It's
  deliberately a subset of `More.tsx`'s full tile list — the 9 everyday
  destinations (Schedule, Athletes, Grades, Osu, Clubs, Associations,
  Training, Schedule types, More), not every rare admin-configuration
  page — expandable later by adding registry entries.
  `schedule`/`more` (`MANDATORY_NAV_KEYS`) are always present and
  reorderable-but-not-removable: Schedule is the landing page, More is
  the only way back into the settings that configure this list.
- **Personal customization**: `nk_users.nav_tabs` (`JSONB`, nullable —
  `NULL` means "use the role-based default" computed by
  `defaultNavTabKeys`, which exactly matches the app's pre-feature
  hardcoded tab sets so nobody's nav changes on rollout unless they
  customize). `PATCH /api/auth/me/nav-tabs` `{nav_tabs: string[] |
  null}` is a separate endpoint from the general profile `PATCH` because
  it needs an explicit `null` ("reset to default") distinguishable from
  an omitted field, which the profile endpoint's `COALESCE`-based update
  can't express. Edited from `MenuSettings.tsx` (reachable via a
  "Customize menu" tile in `More.tsx`), using the shared
  `NavTabsEditor` component: a "Your tabs" list with ▲/▼ (reorder) and ✕
  (remove) icon buttons, plus an "Add a tab" list of the remaining
  options — icon buttons rather than drag-and-drop, since this is a
  touch-first app and native HTML5 drag-and-drop doesn't work well on
  touch without extra plumbing (the training-module wizard hit this
  same issue and switched to Back/Next buttons).
- **Club override**: `nk_clubs.forced_nav_tabs` (`JSONB`, nullable) lets
  a club manager (`isClubAdmin` — global admin, or a coach with
  `is_admin = TRUE` on that specific `nk_coach_clubs` row) force the
  same tab set on every one of the club's athlete members, taking
  priority over each athlete's own `nav_tabs`. Resolved server-side into
  a computed `club_forced_nav_tabs` field on the user object
  (`USER_SELECT_FIELDS` in `userFields.js`, a correlated subquery
  joining the active `athlete_id` through `nk_athlete_clubs`, only ever
  populated when an athlete profile is active — a coach/admin/referee
  viewing isn't subject to a club's athlete-menu override; if an athlete
  belongs to more than one club with an override set, the first one
  wins, arbitrarily). Set via the existing `PATCH /api/admin/clubs/:id`
  (same presence-based `"forced_nav_tabs" in req.body` dynamic
  `SET`-clause pattern as that route's venue sub-resource, so an
  explicit `null` clears the override rather than being ignored like an
  omitted field would be under `COALESCE`). Edited from a "Menu for this
  club's athletes" section in the club's detail drawer
  (`admin/Clubs.tsx`), reusing the same `NavTabsEditor` against a
  synthetic `{role: "athlete", is_admin: false}` context. When an
  override is active, `MenuSettings.tsx` renders the same tab list
  read-only with an explanatory note instead of the editable controls.
- Both call sites resolve stored keys into renderable tabs through
  `resolveNavTabs`/`resolveNavTabKeys` (`navTabs.ts`): drop any key the
  role no longer has access to or that no longer exists in the
  registry, then re-append any missing mandatory tab. `Shell` in
  `App.tsx` calls this with `user.club_forced_nav_tabs ?? user.nav_tabs
  ?? null` — the same override-then-personal-then-default precedence
  used everywhere this feature reads a tab list.

## Nginx

SSL is live via Certbot (auto-renews through `certbot.timer`). Full config
lives at [`nginx/nadakarate.com.conf`](../nginx/nadakarate.com.conf) and on
the server at `/etc/nginx/sites-available/nadakarate.com` — shape:

```nginx
server {
    server_name nadakarate.com www.nadakarate.com;
    root /var/www/nadakarate/frontend;
    index index.html;

    location ^~ /api/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
        client_max_body_size 50M;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }

    # sw.js/workbox-*.js keep stable filenames across deploys (unlike the
    # content-hashed app bundle below), so they're carved out of the 1y
    # cache - otherwise the browser never re-fetches them to notice a new
    # precache manifest, defeating registerType: "autoUpdate".
    location ^~ /sw.js {
        add_header Cache-Control "no-cache";
    }
    location ^~ /workbox- {
        add_header Cache-Control "no-cache";
    }

    location ~* \.(js|css|png|jpg|jpeg|gif|ico|svg|woff2|woff|ttf)$ {
        expires 1y;
        add_header Cache-Control "public, immutable";
    }

    listen 443 ssl; # managed by Certbot
    ssl_certificate /etc/letsencrypt/live/nadakarate.com/fullchain.pem; # managed by Certbot
    ssl_certificate_key /etc/letsencrypt/live/nadakarate.com/privkey.pem; # managed by Certbot
}

server {
    listen 80;
    server_name nadakarate.com www.nadakarate.com;
    return 301 https://$host$request_uri; # managed by Certbot
}
```

## Server Layout (Lightsail)

```
/var/www/nadakarate/             # App root
├── api/                         # Backend (Express)
│   └── uploads/                 # User-uploaded media (gitignored, persists
│                                 # across deploys — not touched by git pull)
├── app/                         # Frontend source (React)
├── frontend/                    # Built frontend (served by Nginx)
└── frontend-next/               # Screens of a release that is under way

/etc/nginx/sites-available/
└── nadakarate.com               # Nginx server config (already created)

PM2 processes:
  nadakarate-api (port 3001)     # Express backend
```

## Deploy

### CI/CD (GitHub Actions)

`.github/workflows/deploy.yml` has two jobs:

1. **check** — on every pull request and every push to `main`: builds the
   app, runs the API tests (`npm test` in `api/`, migrations included)
   against an empty Postgres, and the browser tests on a local copy.
2. **deploy** — only on `main`, and only when `check` has passed. It copies
   the screens that were just tested to `frontend-next/<commit>` on the
   server and runs that commit's `scripts/release.sh` there. Then
   `scripts/smoke-test.sh` checks from outside that this very commit
   answers, and the Playwright smoke suite (`app/tests/e2e/smoke.spec.ts`)
   looks at the live site. Both are read-only.

`release.sh` checks out the commit, installs the API's packages, runs the
migrations that haven't run there yet and restarts the API. Only when
`/api/health` answers (it also asks the database) does it copy the new
screens over the old ones. If a step fails, it goes back to the commit from
before, restarts the old API if it had been stopped, and the job turns red. Migrations are not undone, so
write them in such a way that the version before can still run on them.
`api/test/release.test.js` plays this through.

Runs on `main` wait for each other, so that a merge can't overtake the one
before it. A failure after the screens have been copied (smoke tests) does
not go back by itself: revert the merge. A failing Playwright run uploads
its report (`playwright-report/`) as a workflow artifact for debugging.

`/api/health` also says which commit is running.

**Version footer**: `app/vite.config.ts` runs `git rev-parse --short HEAD`
at build time (works identically in CI, since `actions/checkout` gives it
a real `.git`, and locally) and bakes the result into the bundle via
`define: { __APP_VERSION__, __BUILD_TIME__ }` (declared as ambient
globals in `vite-env.d.ts`). `More.tsx` renders both as a small muted
line below "Log out" (`v<sha> · built <date>`) — since the PWA's service
worker (`registerType: "autoUpdate"`) can leave a device on a stale
cached build for a while, this is how anyone (including without server
access) confirms whether what they're looking at actually is the latest
deploy, by comparing the shown SHA against the tip of `main`. Nginx's own
1-year `immutable` cache on static assets (see "Nginx" above) used to
make this worse than necessary — it was also catching `sw.js` and
`workbox-*.js`, which keep stable filenames across deploys unlike the
content-hashed app bundle, so the browser had no reason to ever re-fetch
them and notice a new precache manifest. Those two are now carved out
with their own `Cache-Control: no-cache` `location` blocks, so browsers
still check on their own cadence but at least aren't being told to
trust a year-old copy.

### API tests

`npm test` in `api/` runs `api/test/*.test.js` with Node's built-in test
runner. `startApi()` (`api/test/helpers/api.js`) creates an empty database
(`nk_test_…`), runs the real `scripts/migrate.js` on it, starts the real
`src/index.js` on a free port and registers an admin; `stop()` drops the
database again. Tests drive it over HTTP the way the app does
(`api.admin`, `api.session()`), with `api.query()` for checking or setting
up rows no endpoint reaches.

### Smoke tests

- `scripts/smoke-test.sh [base-url] [commit]` — bash + curl, no dependencies beyond
  `curl`/`grep`. Checks `/api/health`, that `/` and `/login` serve the SPA,
  and — the one regression-specific check — that a bogus
  `/api/uploads/files/*.png` path reaches Express (401/404 with a JSON
  `error` body) rather than getting swallowed by nginx's static-asset
  cache `location` block (see the "Media uploads" section above for why
  that block needs `^~`). Defaults to `https://nadakarate.com`.
- `app/tests/e2e/smoke.spec.ts` (Playwright, `npm run test:e2e` from
  `app/`) — the same core checks plus rendering assertions (login/register
  pages have the expected fields, an unauthenticated visit redirects to
  `/login`). `SMOKE_BASE_URL` picks the target (defaults to
  `http://localhost:5173`). An optional `describe` block additionally logs
  in and checks the bottom nav renders with no console errors, but only
  runs when `SMOKE_TEST_EMAIL`/`SMOKE_TEST_PASSWORD` are set (env vars
  locally, repo secrets in CI) — a dedicated test account, not a real
  coach/athlete's login. Neither suite ever creates, edits, or deletes
  data, so both are safe to run directly against production.

### Browser tests on a local copy

`npm run test:local` in `app/` builds the app and runs
`app/tests/local/*.spec.ts` (`playwright.local.config.ts`). `startApp()`
(`app/tests/local/app.ts`) serves that build, service worker included, in
front of the API tests' `startApi()`, so these tests can create, change
and delete whatever they need — which is why they live apart from
`tests/e2e`, the suite every deploy runs against production.

### Without the workflow

Build the app somewhere, copy `app/dist/` to `frontend-next/<commit>/` in
`/var/www/nadakarate` on the server, then run `git fetch origin main` and
`bash scripts/release.sh <commit>` there, with the same safeguards.

## Initial Server Setup

The Lightsail instance has been wiped and has these system packages pre-installed:
- Node.js 20.x
- Nginx 1.24 (nadakarate.com config already in place, needs SSL)
- PostgreSQL 14+
- PM2 (global)
- Certbot

### First-time setup

```bash
# 1. Create database
sudo -u postgres createuser nadakarate
sudo -u postgres createdb nadakarate -O nadakarate
sudo -u postgres psql -c "ALTER USER nadakarate PASSWORD 'your-password';"

# Required once per environment before migrate.js runs there for the
# first time after the Knowledge Base feature is deployed - the app's
# own DB role isn't superuser and can't run this itself (CREATE
# EXTENSION needs superuser or a "trusted" extension). Without it, the
# migrations that need it wait, and Osu has no knowledge base.
apt-get install -y postgresql-16-pgvector   # or your Postgres version's package
sudo -u postgres psql -d nadakarate -c "CREATE EXTENSION IF NOT EXISTS vector;"

# 2. Clone repo
cd /var/www/nadakarate
git clone https://github.com/<org>/<repo>.git .

# 3. API setup
cd api
cp .env.example .env
nano .env   # fill in DB credentials
npm install --production
npm run migrate
pm2 start ecosystem.config.js
pm2 save

# 4. Frontend build
cd ../app
npm install
npm run build
mkdir -p ../frontend
cp -r dist/* ../frontend/

# 5. SSL (after DNS A record points to server)
sudo certbot --nginx -d nadakarate.com -d www.nadakarate.com

# 6. Verify
curl -I https://nadakarate.com
```

## S3 Storage Setup

Uploads (`api/src/routes/uploads.js`) and the app icon
(`api/src/routes/publicBranding.js`) write to the local disk by default -
fine to start, but doesn't scale for video (fills the instance's disk,
every playback streams off that one small VM's bandwidth). Configuring
S3 (**More → Configuration → S3 storage**, admin-only, takes effect
immediately) moves new uploads there instead; uploads already made
before this was set up keep working from local disk either way, no
migration needed. `api/src/utils/s3.js`'s `getS3Config()` treats
bucket/region/access key/secret as all-or-nothing - if any one is
missing, uploads silently fall back to local disk rather than half-
configured behavior.

This needs two things created in the AWS console (or CLI) first, since
the app has no way to provision AWS resources itself:

**1. The bucket**, with public read via a bucket policy - not an object
ACL, since modern buckets default to Object Ownership "Bucket owner
enforced," which disables ACLs entirely (`uploads.js` never sets one on
`PutObject` for exactly this reason). Under the bucket's Permissions
tab, allow public bucket policies (uncheck the two "block public access"
policy checkboxes - it's fine to leave the ACL-related ones on), then
attach:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "PublicReadGetObject",
      "Effect": "Allow",
      "Principal": "*",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::YOUR-BUCKET-NAME/*"
    }
  ]
}
```

**2. An IAM user** (or role, if the server ever moves off Lightsail onto
something that supports instance profiles) with an inline policy scoped
to just this bucket - not full S3 access:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject"],
      "Resource": "arn:aws:s3:::YOUR-BUCKET-NAME/*"
    }
  ]
}
```

Generate an access key for that user and paste bucket/region/access key
ID/secret access key into the admin page. `public_base_url` is optional -
set it if a CDN (e.g. CloudFront) or custom domain fronts the bucket;
left blank, uploaded URLs point straight at the bucket's own
virtual-hosted-style endpoint (`https://<bucket>.s3.<region>.amazonaws.com/<key>`).

## Environment Variables

### API (`api/.env`)

```
PORT=3001
DB_HOST=localhost
DB_PORT=5432
DB_NAME=nadakarate
DB_USER=nadakarate
DB_PASSWORD=
NODE_ENV=production
ANTHROPIC_API_KEY=
BRAVE_API_KEY=
ASCENDAPI_KEY=
PUBLIC_APP_URL=https://nadakarate.com
GOOGLE_OAUTH_REDIRECT_URI=https://nadakarate.com/api/google-calendar/callback
GOOGLE_TOKEN_ENCRYPTION_KEY=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
# S3 storage - optional, all-or-nothing fallback for the admin-UI
# settings above (see "S3 Storage Setup"); uploads use local disk
# unless every one of these (or their nk_settings equivalent) is set.
AWS_S3_BUCKET=
AWS_REGION=
AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
S3_PUBLIC_BASE_URL=
```

## Git Conventions

- Branch: `main` for production
- Feature branches: `feature/description` or `fix/description`
- Commit messages: imperative tense, describe the why not the what
- A push to `main` goes live once its checks have passed
