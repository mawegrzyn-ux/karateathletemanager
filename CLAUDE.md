# CLAUDE.md

Guidance for Claude Code (or any future contributor) working in this repo.

## Project

Mobile-first web portal for managing karate athletes — schedules,
attendance, grades/belt progression, competition records. See
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full architecture,
domain model, and deployment reference, and [`README.md`](README.md) for
local dev commands.

## What this app is for

Four jobs decide what stays, what goes and what comes first:

1. **Plan and see** — the right person's schedule, on any date, with time
   and place.
2. **Train and tick** — open a session, follow it step by step, one tick
   per person. The coach's register is the same tick.
3. **Progress** — belt, gradings, results and recent attendance in one
   place.
4. **The right people in, everyone else out** — clubs, members, guardians
   and sign-in.

**The rule for saying no.** Build a new button, tile, page or setting only
if it makes one of these jobs quicker for people who do it every week. The
only other reasons are safety, privacy and recovery. It stays hidden until
it is set up. Anything else is parked.

**What works and must stay.** A pull request that changes one of these
says so in its first line and shows a screenshot before and after:

1. The app opens on today, with the red "TODAY" label.
2. A schedule row shows type colour, title, one badge, time, and a tick,
   cross or trophy.
3. The step-by-step player shows one exercise per screen, one main button
   and "2 / 7".
4. An invite link takes a new person to the schedule in seconds and says
   whose account it is.
5. One pattern everywhere: list, search, "+", tap a row, edit in place,
   saved as you go.
6. One tap adds a whole group to a class.
7. The competition page shows dates, address, contact and kit list.
8. The left swipe stays, as a shortcut beside the tick.

## UI convention: list + drawer

Every entity-management page (Users, Associations, Clubs, Athletes,
Coaches, Schedule, Training modules, Katas, Karate styles, and any
future one — Grades, Competitions, etc.) follows the same pattern.
Don't invent a new layout per page; extend this one.

- **List rows show only the name** (or, where there's no guaranteed name,
  email + a status `Badge`) — nothing else. Rows are full-width tappable
  buttons, minimum 44px tall. Entities with a `photo_url` (athletes,
  coaches) prefix the name with an `Avatar` (`ui.tsx`) — the photo, or the
  name's initials if none is set — this is how the name is presented, not
  extra info on the row.
- **Adding a record**: a `+` icon (`AddButton`) in the top-right of the
  page header opens a `Drawer` with a blank form containing *every* field
  the entity supports. Submitting `POST`s, appends the new record to the
  list, and closes the drawer. (Skip this entirely for entities with no
  create flow — e.g. `Users`, since accounts self-register.)
- **Viewing/editing a record**: tapping a list row opens the same kind of
  `Drawer`, pre-filled with that record's current values. Fields use the
  existing `onBlur`-triggers-`PATCH` pattern (or `onChange` for
  `<select>`s/checkboxes) — no separate "Save" button, no dirty-state
  tracking. Each field saves itself the moment it's edited.
- **Deleting a record**: a `DeleteButton` (bin icon) at the bottom of the
  detail drawer. Never a bare text "Delete" button, never inline on the
  list row.
- **The `Drawer`** (`app/src/components/ui.tsx`) overtakes the full
  screen on mobile and becomes a right-side panel (`sm:` breakpoint) on
  wider viewports; on a computer it stands beside the list (see "on a
  computer"). It's a distinct component from `Modal` (which is a
  bottom-sheet, used for lighter-weight confirmations). It slides in
  from the right (a 300ms transform transition) rather than popping in,
  and stays mounted for one extra tick after closing so the close also
  slides out instead of vanishing instantly — don't reintroduce a bare
  `if (!open) return null` early-out, that skips the closing animation.
  Its header is also swipeable: dragging it rightward (the direction the
  drawer slides out) past a threshold and releasing dismisses it, the
  same as tapping ✕ — this lives on the shared component, so every
  drawer in the app gets it automatically; don't build a page-local
  swipe-to-close.
  A drawer that shows a record is given its id as `of`: on a wide screen the
  next row is one click away while this one is open, and without `of` the
  fields keep the first record's text and save it to the second.

Reusable pieces, all in `app/src/components/ui.tsx`: `Drawer`,
`AddButton`, `DeleteButton`, `Field`, `Badge`, `Spinner`, `Modal`, `Toast`,
`Avatar`, `MediaField`. Look at `app/src/pages/admin/Clubs.tsx` for the
fullest example.

## UI convention: on a computer

The app is made for phones first, and from 1024 px (`lg:`) it has a layout of
its own. Both show the same things in the same order; nothing is on one only.

- **Tabs at the left, the page beside them, the open `Drawer` beside that.**
  The widths are in `app/src/index.css` (`--tabs`, `--page`, `--panel`), and
  the three make 90rem together. A page needs nothing for it: write it for a
  phone and it gets 48rem at most. One that needs all the room, like a week,
  marks its root `data-wide`.
- **What floats over a page on a phone** ("+", "up to today") is up in the
  page's bar on a computer (`lg:hidden` and its twin).
- **The row whose record is open** says so with `aria-current`; the red frame
  is in `index.css`.
- **Escape** closes a panel or a question, the top one first, and leaves a
  field before that. `Drawer` and `Modal` have it; anything else that lies
  over the page calls `useEscape`.
- Classes first. `useWide` (`app/src/hooks/useWide.ts`) is for a view that is
  drawn differently, like the schedule's week and month (`WideCalendar.tsx`).
- The mouse can drag a row like a finger swipes it, but nobody tries that. Give
  a new swipe a button as well.

`app/tests/local/computer.spec.ts` covers it. Before changing a page, look at
it at 390 and at 1440 px.

## UI convention: long forms

A form gets longer with every box in it, so only what can be typed in,
picked or pressed has an edge. All of it is in
`app/src/components/FormSection.tsx`:

- The plain fields come first. Anything that holds records of its own
  (squads, gradings, a link) is a `FormSection`: a thin line, a heading and
  at most one button beside it (`AddToggle`, `SectionButton`), never a grey
  panel. With nothing in it, it's one line.
- Its records are `Rows` (a line between them, the first three if there are
  more than four, then "Show all 10") of `ExpandingRow`, which opens in place.
- `useRows` loads them, and `FormSection` says so when that fails.
- What waits for an answer stands at the top (a club's pending members), and
  isn't there when nothing waits.
- `BesidePhoto` puts a person's photo beside their name, not above it.
- What is seldom needed goes under `MoreOptions`, at the end.
- Many small things in a row are written as a list, one line each, and not
  one form after another: `ExerciseList` takes "Mae-geri 3 x 10", Enter, the
  next. A tap opens a line for the rest of it.
- A new record starts with what is usually right, filled in from the last one
  like it. Who it's for is never guessed.

`app/tests/local/short-forms.spec.ts` keeps the club and athlete forms at
about two screens.

## UI convention: photo/video upload

Any field that holds a photo or video (athlete/coach `photo_url`, a
training-module exercise's `video_url`/`image_url` — see
`ExerciseList.tsx`) uses the shared `MediaField` (`ui.tsx`,
`kind: "image" | "video"`): a text input to paste a link, an "Upload"
button that posts the chosen file to `POST /api/uploads`, and a live
preview (YouTube links embed a player; other video/image URLs render a
native `<video>`/`<img>`). Don't build a page-local copy of this — extend
`MediaField` itself if the pattern needs to change. A spot that wants a
single field covering either media type (e.g. the Schedule swipe-to-post
composer, see `QuickPostDrawer` in `Schedule.tsx`) passes `kind="image"
allowVideo` instead of adding a second field — the action sheet gains a
"Record video" capture option alongside "Take photo"/"Choose from
library", and the preview auto-detects video vs. image from the stored
URL's extension (`isVideoUrl`, also exported from `ui.tsx` — use it
anywhere else an `image_url`-shaped field might now hold a video, e.g.
`PostCard`'s feed rendering). Anywhere a person's photo is displayed
instead of edited (list rows, read-only profile views), use `Avatar` — it
renders the photo if `photo_url` is set, otherwise a circle with the
name's initials; never leave a person-shaped field blank when there's no
photo.

Not every capture flow is a form field, though — the Schedule List view's
shallow-right swipe (`CaptureSheet` in `Schedule.tsx`) takes a photo/video
and attaches it straight to the event (`nk_event_media`, browsable via
the deep-right swipe's `GalleryDrawer`), with no title/body/post
involved. For a spot like that, reuse `uploadFile` (also exported from
`ui.tsx`) directly against your own action sheet rather than wrapping
`MediaField` around a value that doesn't actually have a form field to
live in.

## UI convention: delete confirmation

`DeleteButton` always confirms before deleting — it's self-contained, so
this is automatic wherever you use the component: tapping it opens a
`Modal` ("Delete {itemLabel}? This can't be undone.") with Cancel and
Delete actions, and only the Delete tap calls your `onClick` handler. A
`label` such as "Remove from my schedule" makes it "Remove {itemLabel}?".
Always pass `itemLabel` (the record's name) so the confirmation is
specific. Never wire a delete straight to an icon tap, and never build a
second confirmation mechanism — extend `DeleteButton` itself if the
pattern needs to change. For a spot that needs an icon-only trigger (no
text/border pill — e.g. a social post's top-right corner, see `PostCard`
in `AthleteSocialProfile.tsx`), pass `iconOnly` rather than rolling a
separate button; the confirm `Modal` behavior is unchanged either way.

For an entity that supports **archiving** (e.g. Training modules), the
list row has no icon-only tap control for it at all — archive/unarchive
is triggered by swiping the row (a deliberate deep swipe, since it's a
status change worth some intent behind it, even though it's reversible
and non-destructive so it needs no confirmation, unlike `DeleteButton`).
An archived row instead shows a plain, non-interactive box icon in its
top-right corner as a status indicator, not a second icon to tap. (On one
that isn't archived, a session plan has its "Add to schedule" button
there.)
Actual deletion moves entirely into the entity's detail `Drawer`, as a
full `DeleteButton` (not `iconOnly`) at the bottom, same placement as any
other detail-drawer delete. This still honors "never inline on the list
row" for the one truly destructive action; only the
reversible one gets a row-level shortcut.

## UI convention: search-based membership pickers

Any many-to-many assignment UI (e.g. the athlete/coach picker on a club's
detail drawer) is the shared `Picker` (`app/src/components/Picker.tsx`), not
a `<select>` dropdown and not a separate "current members" list:

- Closed, it's a field that says who is picked ("Marcus Lee, Hana Sato").
  It stays closed until it's tapped, and then the full option list opens
  right under it.
- A text input filters the option list by name as you type (substring,
  case-insensitive); an empty query shows everyone. A list that fits on the
  screen has none.
- A tap shows at once and saves the whole list, one save after another
  (`useSavedList`, `app/src/hooks/`). Use that hook wherever a list is saved
  whole: two saves side by side lose a tick.
- Those already picked stand first, in an order that doesn't change while
  the list is open.
- Every matching person appears in one scrollable result list. Already-
  assigned people are flagged in place ("✓ Added", tap to remove) rather
  than hidden or edited through a different control; not-yet-assigned
  people show "+ Add" (tap to add).
- Same pattern for a **single-select** relationship (e.g. a club's one
  optional association): `<Picker single>`, where the currently-selected
  row shows "✓ Selected" instead of "Added", selecting a different row
  replaces the selection rather than adding to it, and the list closes
  again. Never use a `<select>`
  dropdown for this kind of assignment, single- or multi-select.
- `orType` also takes what isn't in the list, like a hall nobody saved.
- Who something is for is `WhoField`: whole squads and groups as chips, and
  the athletes' `Picker` under them. Where it is, is `WhereField`
  (`AddToSchedule.tsx`). Never a second box for a typed place.

## UI convention: list filter search

Every top-level entity list (Associations, Clubs, Athletes, Coaches, and
any future one) gets a plain search `<input>` directly under the page
header, above the list — no submit button, filters instantly as you type
(substring, case-insensitive, empty query shows everyone). This is a
simpler sibling of the membership-picker search above: same box/feel, but
it just filters the page's own already-loaded list client-side rather
than adding/removing an assignment. `Athletes.tsx` is the one exception —
it round-trips to the server (`GET /athletes?q=`) instead of filtering
client-side, since athlete rosters can be large; new list pages should
default to the simple client-side filter unless there's a similar reason
not to.

## UI convention: nothing to show

A page never swaps itself for an error line or a bare spinner: its title,
search and tabs stay, and the message stands where the rows would. One
sentence says what happened, and at most one button gets on with it. All of
it is in `app/src/components/ListStatus.tsx`:

- `ListStatus` goes just before a list's rows and speaks up only when there
  are none: loading, didn't load ("Try again", which calls the page's own
  `load()`), nothing matches the search or filter ("Clear search"), nothing
  there yet. Give it `what` in the words of the page's title.
- `LoadFailed` for a single record, in a drawer or on a profile. It says so
  when the phone is offline, and tries again once it's back online.
- `Message` for anything else, with the button red (`urgent`) only when it's
  the way out.

Never let a failed request pass for an empty list (`.catch(() =>
setRows([]))`) or for a refusal ("private"): check the `ApiError`'s status.

## UI convention: type filter + grouping drawer

Beyond the plain search box above, a list with a natural "type" to slice
by (Schedule's event types; Training modules' module types) adds a
funnel-icon button in the header (next to `AddButton`, badge showing the
active-filter count) that opens a `Drawer` ("Filter <list>"):

- Any view-option checkboxes first (Schedule: "Hide done"; Training
  modules: "Show archived", "Group by label") — plain `<label>` rows with
  a checkbox, `bg-stone-50` background.
- A "Clear type filters" button, shown only once at least one type is
  selected.
- A grid of icon tiles, one per type (icon + name), tap to toggle —
  multi-select, not a `<select>` dropdown. Either layout is fine: a
  vertical icon-over-label square (`grid-cols-3`, Schedule's own filter)
  or a horizontal icon-left pill (`grid-cols-2`, Training modules) — pick
  whichever reads better for the list's type names. Either way, the
  selected tile fills with the type's own `bg_color` and its icon circle
  turns translucent white; an unselected tile stays plain white.
- Grouping toggles (e.g. "Group by label") aren't filters themselves —
  they don't count toward the header badge, only view options and type
  selections do — but they belong in the same drawer since they're still
  "how do I want to look at this list" controls. When grouping is on, the
  list renders as labeled sections instead of one flat list, keyed by
  type with an explicit "No type" bucket for records that don't have
  one. Each section header is an `<h2>` with the same classes as
  Schedule's own date-group headers (`text-sm font-semibold
  text-stone-600`) so the global `h2` rule (Oswald, uppercase, tracked)
  gives both an identical look. If rows elsewhere show a per-row type
  icon (see Training modules below), hide it while grouped — the section
  header's own icon already carries that context, so repeating it on
  every row underneath is redundant.
- Where it's worth surviving a refresh (Training modules does this;
  Schedule's own filter drawer doesn't yet), the drawer's state (selected
  types plus every view-option checkbox) persists to `localStorage` and
  reloads on mount — the plain search box above is deliberately excluded
  even then, since that's a one-off lookup rather than a saved view.

Reuse this shape rather than inventing a new filter UI per list; each
page keeps its own small funnel-icon SVG (matching the rest of the app's
per-page icon conventions) rather than sharing one component.

Every type-with-icon-and-color library (Schedule's `admin/EventTypes.tsx`,
Training modules' `admin/TrainingModuleTypes.tsx`) manages its own
`bg_color` the same way: an "Icon" + "Colour" field pair side by side
(`grid-cols-2`) in both the create form and the edit drawer, `<input
type="color">` for the color, and the list row itself shows the color as
a filled circle behind the icon so admins can preview their choice
without leaving the list. This `bg_color` is what feeds both the filter
tiles above and any per-row icon segment on the entity's own list (e.g.
Training modules' row icon, below).

Below that Icon/Colour pair, a `MediaField` (`kind="image"`) lets an admin
upload a real icon image instead of relying on an emoji glyph -
`icon_url`, admin-swappable the same way `photo_url`/`video_url` are
elsewhere, takes precedence over the plain-text `icon` column when set.
Render either via the shared `TypeIcon` (`ui.tsx`, `icon`/`iconUrl`/`size`
props) rather than printing `{type.icon}` directly, so every spot stays
in sync on which one wins. It also draws the emoji of the standard types
(see "icons" below). `TypeIcon` isn't usable inside a native
`<select><option>` though (browsers only render plain text there), so
those dropdowns use `typeOptionLabel` (`Icon.tsx`).

## UI convention: icons

Tabs, tiles and buttons use `Icon` (`app/src/components/Icon.tsx`), never
an emoji: one set of line icons in the colour of the text beside them.
Add a missing one to `PATHS` there (24 × 24, line only). The emoji that
standard types are stored with are drawn when shown (`EMOJI_ICONS`);
nothing stored changes, and any other emoji a club has picked stays that
emoji. On a type's own colour set `color: inkOn(bg_color)`, on white
`inkOf(bg_color)`, so that the icon always stands out.

## UI convention: text

- **Two inks.** `text-stone-900` for what people read, `text-stone-600` for
  what stands beside it (day headings, dates, hints). Nothing paler: 400
  and 500 are too faint on the page's grey. On white or grey, words that
  mean something are `text-red-700`, `text-green-800` or `text-amber-800`.
- **14 px (`text-sm`) is the smallest size.** Only the labels of tabs and
  badges are `text-xs`.
- **On a type's own colour**, words are `font-semibold` in
  `inkOn(bg_color)`, like the icon.
- **Dates go through `app/src/utils/dates.ts`**, never `.slice(0, 10)` on
  screen: `dateLabel` for a day on the schedule ("Today (23 Dec)"),
  `shortDateLabel` beside a title ("Mon 1 Mar"), `recordDateLabel` for
  something on record, such as a grading or a birthday ("1 Mar 2024").
  Times are always "18:00".
- **A week starts on Monday**: `WEEK` and `startOfWeek` in
  `app/src/utils/repeat.ts`. Stored weekdays are still numbered from Sunday, 0.

`app/tests/local/readable-text.spec.ts` measures all of this on the main
screens; add a new one to its list.

## UI convention: words

British spelling, plain words, and one word for one thing, on screen and in
the server's messages. What's in the code or the database keeps its name.

| Say | Not |
| --- | --- |
| schedule ("Google Calendar" only for Google's) | calendar |
| schedule type | event type, "Sched. type" |
| label (of a session plan or programme; optional) | training type |
| session plan (what a coach writes and keeps), exercise, rest | training session, module, activity, item |
| session (what takes place on a day: "Start session", "4 sessions") | session plan |
| timetable (what happens when, on an event) | plan, itinerary |
| training programme; add someone to it, move, remove | program; enrol, shift, unlink |
| done, missed, not marked | completed, failed, pending |
| place, rounds won (a result) | final position, rounds completed |
| create a link, new link, turn off | generate, regenerate, revoke |
| repeats, only this one, the whole series | recurring, occurrence |
| tabs | menu |
| switch profile | acting as |
| photos | gallery, capture |
| "Couldn't save the post" | "Failed to save post" |

`app/tests/local/words.spec.ts` reads every text in `app/src` for the words
on the right that are always wrong; add a new one there and here.

## UI convention: nested line items in a drawer

When a record has its own dated sub-entries (e.g. an event's day-by-day
itinerary — see `ItemsSection` in `app/src/pages/Schedule.tsx`), manage
them **inline within the same detail drawer**, not a second stacked
`Drawer` — two full-screen drawers stacked on mobile is disorienting.
Each sub-entry is a row that expands in place when tapped (accordion
style) to reveal its fields (same auto-save + `DeleteButton` pattern as
any other record); adding a new one reveals an inline form below the
list rather than opening anything else.

## UI convention: combined date+time picker

Wherever a record has a single date and time that get edited together
(an itinerary item's start, the Training tab's quick-add composer), use
`DateTimeField` (`app/src/components/ui.tsx`) instead of two side-by-side
`<input type="date">`/`<input type="time">` fields. It renders one
tappable field showing both values together ("Sat, Jul 25, 2026 ·
14:30") that opens a `Modal` with both the Date input and the Time input
(each with its own native picker — a calendar for date, a clock for
time) stacked and visible at once, so the user can set either or both
without switching between separate screens. Where a field only ever has
a time with no paired date (e.g. an itinerary item's "End time", which
shares the item's own date), leave it as a plain time `<input>` —
`DateTimeField` is for pairs, not a blanket replacement for every date or
time input.

Where a record has a *start and end* (an event), use `WhenField`
(`app/src/components/WhenField.tsx`) instead: one field that says "Tue 29 Dec
· 18:00" and "1 h 30 min, ends 19:30". It opens one `Modal` with the date,
both times, the length as a dial, "All day" and "Several days". The length
stays when the start moves, and closing it saves everything at once.

Don't wrap `DateTimeField`/`WhenField` themselves in `Field` (or
any other `<label>` wrapper): a `<label>` containing more than one
interactive control has a tendency to re-fire its implicit
click-forwarding onto the *first* control inside it whenever another
control inside the same label is clicked (observed here as clicking the
modal's "Done" button also re-triggering the trigger button's `onClick`,
reopening the modal it had just closed). Both components render their
own label `<span>`s instead of using `Field` for exactly this reason.

## UI convention: view/edit toggle for a self-service page

A full-page self-service view that mixes several distinct pieces (e.g.
the athlete's own `/profile` — the social-profile hero/bio/toggle from
`AthleteSocialProfile.tsx` plus `Profile.tsx`'s own "Account" form) can
default to **view-only** rather than always-editable, when there's more
read-only info to show at a glance than there is to edit. See
`AthleteSocialProfile`/`Profile.tsx` for the reference implementation:

- A single `editing` boolean lives in the top-level page component (not
  in any sub-component), passed down as `editing`/`onToggleEdit` props to
  whichever pieces need to react to it — this is what lets one icon gate
  multiple, structurally separate blocks of UI at once.
- The toggle itself is a circular icon button (a pencil / ✓ while editing)
  overlaid top-right on the page's hero image (`absolute right-4 top-4`,
  `bg-black/40 backdrop-blur`), not a text button or a separate row.
  `aria-label` swaps between `"Edit profile"` / `"Done editing"`.
- While not editing, fields that stay visible in view mode (e.g. the
  bio, a public/private status line) render as styled read-only text
  (reuse `ReadOnlyField` from `AthleteSelfProfile.tsx` for label/value
  rows) rather than a disabled input. Whole sections that are pure
  detail/edit affordances with nothing worth showing at a glance (e.g.
  `Profile.tsx`'s "My profile" card and "Account" form) are instead
  omitted entirely while not editing, not rendered read-only — only
  reappear, fully editable, once `editing` is true.
- This is opt-in per page/role, not a new default for every form in the
  app — most self-service and admin editors (`StaffSelfProfile`, the
  entity list+drawer pattern) stay always-editable; only add the toggle
  where a page is otherwise cluttered with more always-visible editable
  fields than a glance-first view needs.

## Other conventions

- Backend routes: one Express Router per resource in `api/src/routes/`,
  `asyncHandler`-wrapped, `authorize(...roles)`-gated. `PATCH` handlers
  build their `SET` clause from whichever keys are actually present in
  the request body (see `api/src/routes/adminUsers.js`) rather than
  `COALESCE`, so an explicit `null` (e.g. "unlink this") is applied
  instead of being indistinguishable from an omitted field.
- Migrations are a flat, append-only array of idempotent SQL statements
  in `api/scripts/migrate.js` (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN
  IF NOT EXISTS`) — never edit a past entry, only append new ones. Each
  runs once per database, so nothing may count on one running again, and
  the first that fails stops the release.
- A bug fix ships with a test that fails without it. API tests are
  `api/test/*.test.js` (`npm test` in `api/`, Node's built-in runner, no
  extra dependency): `startApi()` from `api/test/helpers/api.js` runs the
  real API against a throwaway database of its own. Browser tests that
  create data are `app/tests/local/*.spec.ts` (`npm run test:local` in
  `app/`) — never `app/tests/e2e`, which runs against production. The
  API and local browser tests run on every pull request, and nothing goes
  live unless they pass.
- Mobile-first, 44px minimum tap targets, bottom tab nav (at the left on a
  computer) — see the "Design Principles" section of `docs/ARCHITECTURE.md`.
- Bottom nav tabs: Profile (the round photo and first name of whoever's
  profile is open, links to `/profile`), plus a role-based default set from
  `app/src/utils/navTabs.ts`'s `NAV_TAB_REGISTRY`/`defaultNavTabKeys` —
  Schedule + Athletes + More for coach/admin (admin also gets Osu), just
  Schedule + More for a plain athlete (no default Athletes tab, since a
  plain athlete has no access to that directory anyway). Any user can
  personalize their own set from that same registry via `/menu-settings`
  (`resolveNavTabs`), and a club can force one onto all its athlete
  members (`nk_clubs.forced_nav_tabs`). Keep the tab bar to the handful
  of most-used destinations for the active role — anything else (Grades,
  admin pages, Training) lives under More as a tile instead of getting
  its own tab by default.
- The profile switcher (when an account has 2+ role identities, or
  multiple profiles of the same type) lives on `Profile.tsx`, reached via
  the bottom nav's Profile tab — not on `More.tsx`. A single-profile
  account just sees the plain edit form there; don't re-add a second
  switcher UI elsewhere.
