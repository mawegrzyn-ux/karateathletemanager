const crypto = require("crypto");
const { Router } = require("express");
const pool = require("../db/pool");
const authorize = require("../middleware/authorize");
const asyncHandler = require("../utils/asyncHandler");
const {
  isEventEditor,
  coachSharedAthleteIds,
  resolveAthleteIds,
} = require("../utils/permissions");
const googleCalendar = require("../utils/googleCalendar");
const { eventItemFor, sessionsToCopy } = require("../utils/moduleItems");

// Fires a Google Calendar sync without ever blocking or failing the
// caller's own response - a Google API hiccup must never break the
// underlying CRUD operation it's piggybacking on.
function syncToGoogleCalendar(fn) {
  fn().catch((err) => console.error("[google-calendar sync]", err));
}

const router = Router();

// Events and itinerary items share event_type/item_type keys - once a
// fixed global enum, now each club's own nk_event_types library (standard
// + custom, see isValidEventType/resolveEventClubId below), so there's no
// hardcoded list here any more.
const REPEAT_FREQS = ["daily", "weekly", "monthly"];
const MAX_REPEAT_OCCURRENCES = 60;
const STATUS_VALUES = ["pending", "completed", "failed"];

const EVENT_FIELDS = `id, title, event_type, club_id, start_date, end_date, start_time, end_time, daily_times, location, venue_id, kata_id, notes, training_module_id, recurrence_id, icon, created_at`;
const ITEM_FIELDS = `id, event_id, item_type, title, item_date, start_time, end_time, time_is_placeholder, notes, training_module_id, training_module_item_id, kata_id, recurrence_id`;

router.use(authorize());

function addUTCDays(date, days) {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

function addUTCMonths(date, months) {
  const d = new Date(date);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d;
}

function toDateStr(d) {
  return d.toISOString().slice(0, 10);
}

function daysBetween(startDateStr, endDateStr) {
  const start = new Date(`${startDateStr}T00:00:00Z`);
  const end = new Date(`${endDateStr}T00:00:00Z`);
  return Math.round((end.getTime() - start.getTime()) / 86400000);
}

// Expands a `repeat` request into the list of occurrence dates
// ('YYYY-MM-DD' strings) starting from item_date, or throws a
// {status, message} error. Caps at MAX_REPEAT_OCCURRENCES.
//
// repeat shape: {
//   freq: 'daily' | 'weekly' | 'monthly',
//   interval?: number (>=1, default 1 - "every N days/weeks/months"),
//   weekdays?: number[] (0-6, weekly only; defaults to item_date's weekday),
//   day_of_month?: number (1-31, monthly only; defaults to item_date's day
//     - months too short for that day are skipped, e.g. day 31 in April),
//   end: { type: 'until', date: 'YYYY-MM-DD' } | { type: 'count', count: number },
// }
function resolveOccurrenceDates(itemDate, repeat) {
  const { freq, interval, weekdays, day_of_month, end } = repeat ?? {};

  if (!REPEAT_FREQS.includes(freq)) {
    throw { status: 400, message: "Invalid repeat.freq" };
  }
  const step = Number.isInteger(interval) && interval > 0 ? interval : 1;
  if (step > 52) {
    throw { status: 400, message: "repeat.interval is too large" };
  }

  const start = new Date(`${itemDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime())) {
    throw { status: 400, message: "Invalid item_date" };
  }

  let untilDate = null;
  let count = null;
  if (end?.type === "until") {
    untilDate = new Date(`${end.date}T00:00:00Z`);
    if (Number.isNaN(untilDate.getTime()) || untilDate < start) {
      throw { status: 400, message: "Invalid repeat.end.date" };
    }
  } else if (end?.type === "count") {
    count = Number.isInteger(end.count) ? end.count : NaN;
    if (!(count > 0) || count > MAX_REPEAT_OCCURRENCES) {
      throw {
        status: 400,
        message: `repeat.end.count must be between 1 and ${MAX_REPEAT_OCCURRENCES}`,
      };
    }
  } else {
    throw { status: 400, message: "repeat.end is required" };
  }

  if (freq === "weekly" && weekdays !== undefined) {
    if (
      !Array.isArray(weekdays) ||
      weekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)
    ) {
      throw { status: 400, message: "Invalid repeat.weekdays" };
    }
  }
  if (freq === "monthly" && day_of_month !== undefined) {
    if (!Number.isInteger(day_of_month) || day_of_month < 1 || day_of_month > 31) {
      throw { status: 400, message: "Invalid repeat.day_of_month" };
    }
  }

  const dates = [];

  if (freq === "daily") {
    let cursor = start;
    while (untilDate ? cursor <= untilDate : dates.length < count) {
      dates.push(toDateStr(cursor));
      if (dates.length > MAX_REPEAT_OCCURRENCES) {
        throw {
          status: 400,
          message: `Too many occurrences (max ${MAX_REPEAT_OCCURRENCES})`,
        };
      }
      cursor = addUTCDays(cursor, step);
    }
  } else if (freq === "weekly") {
    const allowedWeekdays =
      Array.isArray(weekdays) && weekdays.length > 0
        ? new Set(weekdays)
        : new Set([start.getUTCDay()]);
    // Weeks are counted from the Monday on or before `start`, so that "every
    // 2 weeks on Saturday and Sunday" is a weekend.
    const weekAnchor = addUTCDays(start, -((start.getUTCDay() + 6) % 7));
    const scanLimit = addUTCDays(start, 366 * 5);
    let cursor = start;
    while (untilDate ? cursor <= untilDate : dates.length < count) {
      if (cursor > scanLimit) {
        throw { status: 400, message: "repeat.end is unreachable" };
      }
      const weeksSinceAnchor = Math.floor(
        (cursor.getTime() - weekAnchor.getTime()) / (7 * 86400000)
      );
      if (allowedWeekdays.has(cursor.getUTCDay()) && weeksSinceAnchor % step === 0) {
        dates.push(toDateStr(cursor));
        if (dates.length > MAX_REPEAT_OCCURRENCES) {
          throw {
            status: 400,
            message: `Too many occurrences (max ${MAX_REPEAT_OCCURRENCES})`,
          };
        }
        if (count !== null && dates.length >= count) break;
      }
      cursor = addUTCDays(cursor, 1);
    }
  } else if (freq === "monthly") {
    const dom =
      Number.isInteger(day_of_month) && day_of_month >= 1 && day_of_month <= 31
        ? day_of_month
        : start.getUTCDate();
    let monthCursor = new Date(
      Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1)
    );
    const scanLimitMonths = 12 * 10;
    let monthsScanned = 0;
    while (true) {
      if (monthsScanned++ > scanLimitMonths) {
        throw { status: 400, message: "repeat.end is unreachable" };
      }
      const daysInMonth = new Date(
        Date.UTC(monthCursor.getUTCFullYear(), monthCursor.getUTCMonth() + 1, 0)
      ).getUTCDate();
      if (dom <= daysInMonth) {
        const candidate = new Date(
          Date.UTC(monthCursor.getUTCFullYear(), monthCursor.getUTCMonth(), dom)
        );
        if (candidate >= start) {
          if (untilDate && candidate > untilDate) break;
          dates.push(toDateStr(candidate));
          if (dates.length > MAX_REPEAT_OCCURRENCES) {
            throw {
              status: 400,
              message: `Too many occurrences (max ${MAX_REPEAT_OCCURRENCES})`,
            };
          }
          if (count !== null && dates.length >= count) break;
        }
      }
      monthCursor = addUTCMonths(monthCursor, step);
    }
  }

  if (dates.length === 0) {
    throw { status: 400, message: "repeat produced no occurrences" };
  }

  return dates;
}

// How something repeats, without when it ends: that is another day the next
// time it's added.
function repeatRule({ freq, interval, weekdays, day_of_month }) {
  return { freq, interval, weekdays, day_of_month };
}

async function getEventDateRange(eventId) {
  const { rows } = await pool.query(
    `SELECT start_date, end_date FROM nk_events WHERE id = $1`,
    [eventId]
  );
  return rows[0] ?? null;
}

// Wraps within a single day (24h) - fine here since a training session's
// exercise count is small enough that minute-per-item never realistically
// crosses midnight.
function addMinutesToTime(time, minutes) {
  const [h, m] = String(time).split(":").map(Number);
  const total = (((h * 60 + m + minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(
    total % 60
  ).padStart(2, "0")}`;
}

// Copies a training module's exercise/rest items into an event's own
// itinerary (nk_event_items) at creation time, one row per module item, so
// each becomes an independently checkable-off itinerary entry (same
// swipe/tap completion as any other item, see ItemsSection in
// Schedule.tsx) rather than a read-only reflection of the shared module.
// Each item gets a placeholder start/end time (item times are NOT NULL)
// stepping forward one minute per item from the event's own start_time (or
// 09:00) - these aren't meant to be realistic per-exercise clock times,
// just distinct enough to keep the module's own ordering when the
// itinerary sorts by item_date/start_time. time_is_placeholder says so,
// until a coach sets a time.
async function copyModuleItemsToEventItems(
  client,
  eventId,
  moduleItems,
  itemDate,
  eventStartTime
) {
  let cursor = eventStartTime || "09:00";
  for (const mi of moduleItems) {
    const start = cursor;
    const durationMinutes = mi.duration_seconds
      ? Math.max(1, Math.ceil(mi.duration_seconds / 60))
      : 1;
    const end = addMinutesToTime(start, durationMinutes);
    const { item_type, title, notes } = eventItemFor(mi);
    await client.query(
      `INSERT INTO nk_event_items
         (event_id, item_type, title, item_date, start_time, end_time,
          time_is_placeholder, notes, training_module_item_id)
       VALUES ($1, $2, $3, $4, $5, $6, true, $7, $8)`,
      [eventId, item_type, title, itemDate, start, end, notes, mi.id ?? null]
    );
    cursor = end;
  }
}

// Itinerary items live within their parent event's date span - an item
// dated outside it would show up detached from the event it belongs to
// on every calendar view. `dates` is one or more 'YYYY-MM-DD' strings
// (a single item_date, or every generated occurrence of a repeat).
function datesWithinRange(dates, range) {
  return dates.every((d) => d >= range.start_date && d <= range.end_date);
}

// Splits `eventAthletes` into what `user` may see and may edit: admins and
// coaches see the whole roster (coaches can only edit athletes they share a
// club with), an athlete sees/edits only their own entry.
async function athleteVisibility(user, eventAthletes) {
  let visible = [];
  let editableIds = new Set();
  if (user.is_admin) {
    visible = eventAthletes;
    editableIds = new Set(eventAthletes.map((a) => a.id));
  } else if (user.role === "coach" && user.coach_id) {
    visible = eventAthletes;
    editableIds = await coachSharedAthleteIds(
      user.coach_id,
      eventAthletes.map((a) => a.id)
    );
  } else if (user.role === "athlete" && user.athlete_id) {
    const self = eventAthletes.find((a) => a.id === user.athlete_id);
    if (self) {
      visible = [self];
      editableIds = new Set([user.athlete_id]);
    }
  }
  return { visible, editableIds };
}

// Attaches each item's per-athlete status/notes to it, scoped to what
// `user` is allowed to see (see `athleteVisibility`).
async function attachAthleteStatus(user, items, eventAthletes) {
  const itemIds = items.map((i) => i.id);
  const statusByItem = new Map();
  if (itemIds.length > 0) {
    const { rows } = await pool.query(
      `SELECT item_id, athlete_id, status, notes
       FROM nk_event_item_athlete_status
       WHERE item_id = ANY($1::int[])`,
      [itemIds]
    );
    for (const row of rows) {
      if (!statusByItem.has(row.item_id)) statusByItem.set(row.item_id, new Map());
      statusByItem.get(row.item_id).set(row.athlete_id, row);
    }
  }

  const { visible, editableIds } = await athleteVisibility(user, eventAthletes);

  return items.map((item) => {
    const byAthlete = statusByItem.get(item.id);
    return {
      ...item,
      athlete_status: visible.map((a) => {
        const row = byAthlete?.get(a.id);
        return {
          athlete_id: a.id,
          status: row?.status ?? "pending",
          notes: row?.notes ?? null,
          can_edit: editableIds.has(a.id),
        };
      }),
    };
  });
}

// Where an event is. It comes with the event because GET /venues, which is
// for choosing one, leaves out the venues of clubs the viewer doesn't coach
// at. The contact at a club's own venue is somebody's own number, so that
// one is only for coaches and admins.
async function venueOf(user, event) {
  if (event.venue_id == null) return null;
  const { rows } = await pool.query(
    `SELECT name, address, club_id, contact_name, contact_phone, contact_email
     FROM nk_venues WHERE id = $1`,
    [event.venue_id]
  );
  if (rows.length === 0) return null;
  const { club_id, name, address, ...contact } = rows[0];
  const seesContact =
    club_id == null || user.role === "coach" || user.is_admin;
  return { name, address, ...(seesContact && contact) };
}

// What an opened event needs on top of its own row: its venue, and a
// per-athlete status/notes record - same idea as `attachAthleteStatus`,
// since a simple single-block event (no itemized itinerary) still needs
// those of its own.
async function attachEventDetails(user, event, eventAthletes) {
  const { rows } = await pool.query(
    `SELECT athlete_id, status, notes
     FROM nk_event_athlete_status
     WHERE event_id = $1`,
    [event.id]
  );
  const byAthlete = new Map(rows.map((r) => [r.athlete_id, r]));

  const { visible, editableIds } = await athleteVisibility(user, eventAthletes);

  return {
    ...event,
    venue: await venueOf(user, event),
    athlete_status: visible.map((a) => {
      const row = byAthlete.get(a.id);
      return {
        athlete_id: a.id,
        status: row?.status ?? "pending",
        notes: row?.notes ?? null,
        can_edit: editableIds.has(a.id),
      };
    }),
  };
}

// For an athlete viewer: their own mark for each event in a list, the same
// one their coach sees and sets on the event. Items don't count here, see
// markEventAfterLastItem. Drives the swipe-to-complete/fail gesture and the
// status on the Schedule List view's event rows. Returns `my_status: null`
// for non-athlete viewers (coach/admin), since a bulk swipe on someone
// else's behalf isn't a supported gesture.
async function attachMyEventStatus(user, events) {
  if (user.role !== "athlete" || !user.athlete_id || events.length === 0) {
    return events.map((e) => ({ ...e, my_status: null, my_result_place: null }));
  }

  const eventIds = events.map((e) => e.id);
  const { rows: eventStatusRows } = await pool.query(
    `SELECT event_id, status FROM nk_event_athlete_status
     WHERE athlete_id = $1 AND event_id = ANY($2::int[])`,
    [user.athlete_id, eventIds]
  );
  const eventStatusByEvent = new Map(eventStatusRows.map((r) => [r.event_id, r.status]));

  // The athlete's own most recent recorded place for a competition-type
  // event, surfaced as a badge on the Schedule List view's tile (see the
  // deep-swipe "Record result" gesture on that row) - only competition
  // events carry one, and only ever the current athlete's own result.
  const competitionEventIds = events
    .filter((e) => e.event_type === "competition")
    .map((e) => e.id);
  const placeByEvent = new Map();
  if (competitionEventIds.length > 0) {
    const { rows: resultRows } = await pool.query(
      `SELECT DISTINCT ON (event_id) event_id, final_position
       FROM nk_competition_results
       WHERE athlete_id = $1 AND event_id = ANY($2::int[])
       ORDER BY event_id, created_at DESC`,
      [user.athlete_id, competitionEventIds]
    );
    for (const r of resultRows) placeByEvent.set(r.event_id, r.final_position);
  }

  return events.map((e) => ({
    ...e,
    my_status: eventStatusByEvent.get(e.id) ?? "pending",
    my_result_place: placeByEvent.get(e.id) ?? null,
  }));
}

// Whoever has marked every item of an event needn't mark the event as well:
// it's done if any of them was done. Only if the event has no mark yet,
// because one that somebody set is theirs to change. Returns the event's new
// mark, if it got one.
async function markEventAfterLastItem(eventId, athleteId) {
  const { rows } = await pool.query(
    `INSERT INTO nk_event_athlete_status AS mark (event_id, athlete_id, status)
     SELECT i.event_id, $2::int,
            CASE WHEN bool_or(s.status = 'completed') THEN 'completed' ELSE 'failed' END
     FROM nk_event_items i
     LEFT JOIN nk_event_item_athlete_status s
       ON s.item_id = i.id AND s.athlete_id = $2::int
     WHERE i.event_id = $1
     GROUP BY i.event_id
     HAVING bool_and(COALESCE(s.status, 'pending') <> 'pending')
     ON CONFLICT (event_id, athlete_id)
       DO UPDATE SET status = EXCLUDED.status, updated_at = NOW()
       WHERE mark.status = 'pending'
     RETURNING status`,
    [eventId, athleteId]
  );
  return rows[0]?.status;
}

// Takes an event off the Google Calendars of athletes who are no longer on it.
async function takeOffGoogleCalendar(eventId, removed, stillOn) {
  const [removedUserIds, keptUserIds] = await Promise.all([
    googleCalendar.connectedUserIdsForAthletes(removed),
    googleCalendar.connectedUserIdsForAthletes(stillOn),
  ]);
  // A removed athlete's user might still see this event through a different
  // athlete profile they also own and that's still on the roster - only
  // actually delete for users with no remaining tie to this event.
  const usersToRemove = removedUserIds.filter((id) => !keptUserIds.includes(id));
  if (usersToRemove.length === 0) return;
  const { rows: links } = await pool.query(
    `SELECT gca.user_id, gca.calendar_id, gce.google_event_id, gce.event_id
     FROM nk_google_calendar_events gce
     JOIN nk_google_calendar_accounts gca ON gca.user_id = gce.user_id
     WHERE gce.event_id = $1 AND gce.user_id = ANY($2::int[])`,
    [eventId, usersToRemove]
  );
  await googleCalendar.deleteEventFromConnectedUsers(links);
}

// Resolves which club an event belongs to, for the purpose of picking
// whose event-type library (standard + custom, icon/bg_color) applies. An
// explicit club_id is honored if the caller actually has some relationship
// to that club (admin, or any nk_coach_clubs row - not just the club
// admins the way isClubAdmin requires, since scheduling an event doesn't
// need club-admin rights); otherwise it's derived best-effort from the
// first assigned athlete's first club. Returns null if neither yields a
// club - event_type then only validates against standard/global keys.
async function resolveEventClubId(user, requestedClubId, athleteIds) {
  const requested = Number(requestedClubId);
  if (Number.isInteger(requested)) {
    if (user.is_admin) return requested;
    if (user.role === "coach" && user.coach_id) {
      const { rows } = await pool.query(
        `SELECT 1 FROM nk_coach_clubs WHERE club_id = $1 AND coach_id = $2`,
        [requested, user.coach_id]
      );
      if (rows.length > 0) return requested;
    }
  }
  if (Array.isArray(athleteIds) && athleteIds.length > 0) {
    const { rows } = await pool.query(
      `SELECT ac.club_id FROM nk_athlete_clubs ac
       WHERE ac.athlete_id = ANY($1::int[])
       ORDER BY ac.athlete_id, ac.club_id LIMIT 1`,
      [athleteIds]
    );
    if (rows.length > 0) return rows[0].club_id;
  }
  return null;
}

// Confirms `key` is a usable event/item type for `clubId` - either a row
// in that club's own nk_event_types library, or (when clubId is unknown,
// e.g. an event with no determinable club) any is_standard row sharing
// the key, since standard keys/labels are consistent across every club
// even though clubId is what actually resolves icon/bg_color at read time.
async function isValidEventType(clubId, key) {
  if (typeof key !== "string" || key.length === 0) return false;
  if (Number.isInteger(clubId)) {
    const { rows } = await pool.query(
      `SELECT 1 FROM nk_event_types WHERE club_id = $1 AND key = $2`,
      [clubId, key]
    );
    return rows.length > 0;
  }
  const { rows } = await pool.query(
    `SELECT 1 FROM nk_event_types WHERE key = $1 AND is_standard = true LIMIT 1`,
    [key]
  );
  return rows.length > 0;
}

// What's in an event has the same types, and there's the rest between two
// exercises, which isn't something to put on the schedule by itself.
async function isValidItemType(clubId, key) {
  return key === "rest" || isValidEventType(clubId, key);
}

// A session of a programme that several people are on. They all may change an
// event they're on, but of a programme an athlete moves or removes only their
// own part (trainingPrograms.js).
async function isGroupsProgramme(user, eventId) {
  if (user.is_admin || user.role !== "athlete") return false;
  const { rows } = await pool.query(
    `SELECT 1 FROM nk_events e
     WHERE e.id = $1 AND e.sequence_index IS NOT NULL
       AND (SELECT COUNT(*) FROM nk_event_athletes WHERE event_id = e.id) > 1`,
    [eventId]
  );
  return rows.length > 0;
}

const notAGroupsProgramme = asyncHandler(async (req, res, next) => {
  if (await isGroupsProgramme(req.user, req.params.id)) {
    return res.status(403).json({
      error: { message: "This session is for a group. Only a coach can change it." },
    });
  }
  next();
});

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Schedule.tsx's list view only loads a rolling window (2 weeks back/
// forward by default, lazy-loaded further on scroll) rather than the
// entire schedule - `from`/`to` are both optional so any other caller (or
// an older client) still gets everything, unfiltered, as before.
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const { from, to } = req.query;
    const hasRange = ISO_DATE_RE.test(from) && ISO_DATE_RE.test(to);

    let query;
    let params;

    // Role-scoped branches are checked before the is_admin fallback:
    // is_admin is a durable privilege that bypasses *route* authorization
    // regardless of active role (see authorize.js), but it must not also
    // bypass *data scoping* here - an admin account that's actively
    // switched to role: 'athlete' (e.g. to view their own linked profile,
    // or a guardian's) should see exactly that athlete's own schedule,
    // the same as any plain athlete would, not every event in the club.
    // is_admin only gets the unfiltered view as a last resort, when the
    // active role isn't one of the scoped ones at all.
    if (req.user.role === "athlete" && req.user.athlete_id) {
      query = `SELECT ${EVENT_FIELDS} FROM nk_events e
               WHERE EXISTS (
                 SELECT 1 FROM nk_event_athletes ea
                 WHERE ea.event_id = e.id AND ea.athlete_id = $1
               )
               ${hasRange ? "AND e.end_date >= $2 AND e.start_date <= $3" : ""}
               ORDER BY start_date`;
      params = hasRange
        ? [req.user.athlete_id, from, to]
        : [req.user.athlete_id];
    } else if (req.user.role === "coach" && req.user.coach_id) {
      query = `SELECT DISTINCT ${EVENT_FIELDS} FROM nk_events e
               WHERE EXISTS (
                 SELECT 1 FROM nk_event_athletes ea
                 JOIN nk_athlete_clubs ac ON ac.athlete_id = ea.athlete_id
                 JOIN nk_coach_clubs cc ON cc.club_id = ac.club_id
                 WHERE ea.event_id = e.id AND cc.coach_id = $1
               )
               ${hasRange ? "AND e.end_date >= $2 AND e.start_date <= $3" : ""}
               ORDER BY start_date`;
      params = hasRange ? [req.user.coach_id, from, to] : [req.user.coach_id];
    } else if (req.user.is_admin) {
      query = `SELECT ${EVENT_FIELDS} FROM nk_events e
               ${hasRange ? "WHERE e.end_date >= $1 AND e.start_date <= $2" : ""}
               ORDER BY start_date`;
      params = hasRange ? [from, to] : [];
    } else {
      return res.json({ events: [] });
    }

    const { rows } = await pool.query(query, params);
    const events = await attachMyEventStatus(req.user, rows);

    // `has_media` powers the 📷 badge on the Schedule List view's row -
    // a fast way to see which events already have something captured
    // (see the List view's shallow-right "quick capture" swipe) without
    // opening the gallery. Visible to every viewer role, not just the
    // capturing athlete, since coaches/admins can view the gallery too.
    let mediaEventIds = new Set();
    if (events.length > 0) {
      const { rows: mediaRows } = await pool.query(
        `SELECT DISTINCT event_id FROM nk_event_media WHERE event_id = ANY($1::int[])`,
        [events.map((e) => e.id)]
      );
      mediaEventIds = new Set(mediaRows.map((r) => r.event_id));
    }

    // Whoever adds things for others sees how many each one is for.
    const athleteIds = new Map();
    if (req.user.role !== "athlete") {
      const { rows: rosters } = await pool.query(
        `SELECT event_id, array_agg(athlete_id ORDER BY athlete_id) AS athlete_ids
         FROM nk_event_athletes WHERE event_id = ANY($1::int[]) GROUP BY event_id`,
        [events.map((e) => e.id)]
      );
      for (const r of rosters) athleteIds.set(r.event_id, r.athlete_ids);
    }

    res.json({
      events: events.map((e) => ({
        ...e,
        has_media: mediaEventIds.has(e.id),
        athlete_ids: athleteIds.get(e.id),
      })),
    });
  })
);

// What this person last added themselves, each with who it was for: the form
// for a new event offers to add it again, and fills in the usual length and
// place from it. A series counts as one, by its first event. As an athlete
// (a guardian too) it's only what that athlete is in.
router.get(
  "/recent",
  asyncHandler(async (req, res) => {
    const asAthlete = req.user.role === "athlete";
    const { rows } = await pool.query(
      `WITH mine AS (
         SELECT e.*,
           COALESCE(e.recurrence_id::text, e.id::text) AS series
         FROM nk_events e
         WHERE e.created_by_user_id = $1
           AND ($2::int IS NULL OR EXISTS (
             SELECT 1 FROM nk_event_athletes ea
             WHERE ea.event_id = e.id AND ea.athlete_id = $2
           ))
       ), numbered AS (
         SELECT mine.*,
           ROW_NUMBER() OVER (PARTITION BY series ORDER BY start_date, id) AS n,
           MAX(start_date) OVER (PARTITION BY series) AS last_date
         FROM mine
       )
       SELECT ${EVENT_FIELDS}, repeat_rule, last_date,
         ARRAY(SELECT athlete_id FROM nk_event_athletes WHERE event_id = numbered.id) AS athlete_ids
       FROM numbered WHERE n = 1
       ORDER BY created_at DESC, id DESC LIMIT 20`,
      [req.user.id, asAthlete ? req.user.athlete_id ?? 0 : null]
    );
    res.json({ events: rows });
  })
);

router.post(
  "/",
  asyncHandler(async (req, res) => {
    const {
      title,
      event_type,
      start_date,
      end_date,
      start_time,
      end_time,
      daily_times,
      location,
      venue_id,
      notes,
      training_module_id,
      kata_id,
      icon,
      repeat,
    } = req.body ?? {};

    if (typeof title !== "string" || title.trim().length === 0) {
      return res.status(400).json({ error: { message: "Title is required" } });
    }
    if (!start_date || !end_date) {
      return res
        .status(400)
        .json({ error: { message: "start_date and end_date are required" } });
    }
    if (icon != null && (typeof icon !== "string" || icon.length > 8)) {
      return res
        .status(400)
        .json({ error: { message: "icon must be a string of 8 characters or fewer" } });
    }

    // A recurring event is generated the same way a recurring itinerary
    // item is - one independent, independently editable/deletable row per
    // occurrence - except each occurrence keeps the same day-span as the
    // original (a 2-day event repeating weekly generates a new 2-day
    // event each week, anchored to start_date).
    const spanDays = daysBetween(start_date, end_date);
    if (spanDays < 0) {
      return res
        .status(400)
        .json({ error: { message: "end_date must not be before start_date" } });
    }

    let startDates = [start_date];
    let recurrenceId = null;
    if (repeat) {
      try {
        startDates = resolveOccurrenceDates(start_date, repeat);
      } catch (err) {
        if (err.status) {
          return res.status(err.status).json({ error: { message: err.message } });
        }
        throw err;
      }
      recurrenceId = crypto.randomUUID();
    }

    let athleteIds;
    try {
      athleteIds = await resolveAthleteIds(req.user, req.body?.athlete_ids);
    } catch (err) {
      if (err.status) {
        return res.status(err.status).json({ error: { message: err.message } });
      }
      throw err;
    }

    const clubId = await resolveEventClubId(req.user, req.body?.club_id, athleteIds);
    if (!(await isValidEventType(clubId, event_type))) {
      return res.status(400).json({ error: { message: "Invalid event_type" } });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const [session] =
        event_type === "training" && training_module_id
          ? (await sessionsToCopy(client, [training_module_id])).values()
          : [];
      const events = [];
      for (const occurrenceStart of startDates) {
        const occurrenceEnd = toDateStr(addUTCDays(occurrenceStart, spanDays));
        const { rows } = await client.query(
          `INSERT INTO nk_events
             (title, event_type, club_id, start_date, end_date, start_time, end_time, daily_times, location,
              venue_id, kata_id, notes, training_module_id, recurrence_id, icon, created_by_user_id, repeat_rule)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
           RETURNING ${EVENT_FIELDS}`,
          [
            title,
            event_type,
            clubId,
            occurrenceStart,
            occurrenceEnd,
            start_time ?? null,
            end_time ?? null,
            daily_times === true,
            location,
            venue_id ?? null,
            event_type === "kata_performance" ? kata_id ?? null : null,
            notes,
            event_type === "training" ? training_module_id ?? null : null,
            recurrenceId,
            icon || null,
            req.user.id,
            repeat ? JSON.stringify(repeatRule(repeat)) : null,
          ]
        );
        const event = rows[0];
        for (const athleteId of athleteIds) {
          await client.query(
            `INSERT INTO nk_event_athletes (event_id, athlete_id) VALUES ($1, $2)`,
            [event.id, athleteId]
          );
        }
        if (session) {
          await copyModuleItemsToEventItems(
            client,
            event.id,
            session.items,
            occurrenceStart,
            start_time
          );
        }
        events.push({ ...event, athlete_ids: athleteIds });
      }

      await client.query("COMMIT");
      for (const event of events) {
        syncToGoogleCalendar(() => googleCalendar.syncEventToConnectedUsers(event, athleteIds));
      }
      if (repeat) {
        res.status(201).json({ events, athleteIds });
      } else {
        res.status(201).json({ event: events[0], athleteIds });
      }
    } catch (err) {
      await client.query("ROLLBACK");
      if (err.code === "23503") {
        return res.status(400).json({
          error: { message: "One or more athlete IDs, the venue, or the kata do not exist" },
        });
      }
      throw err;
    } finally {
      client.release();
    }
  })
);

router.get(
  "/:id",
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rows } = await pool.query(
      `SELECT ${EVENT_FIELDS} FROM nk_events WHERE id = $1`,
      [req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: { message: "Event not found" } });
    }

    const { rows: athletes } = await pool.query(
      `SELECT a.id, a.first_name, a.last_name
       FROM nk_event_athletes ea
       JOIN nk_athletes a ON a.id = ea.athlete_id
       WHERE ea.event_id = $1
       ORDER BY a.last_name, a.first_name`,
      [req.params.id]
    );

    const { rows: items } = await pool.query(
      `SELECT ${ITEM_FIELDS} FROM nk_event_items
       WHERE event_id = $1
       ORDER BY item_date, start_time NULLS LAST`,
      [req.params.id]
    );
    const itemsWithStatus = await attachAthleteStatus(req.user, items, athletes);
    const { rows: mediaRows } = await pool.query(
      `SELECT 1 FROM nk_event_media WHERE event_id = $1 LIMIT 1`,
      [req.params.id]
    );
    const event = await attachEventDetails(
      req.user,
      { ...rows[0], has_media: mediaRows.length > 0 },
      athletes
    );

    // Whether a change can be for the whole series.
    const { rows: series } = await pool.query(
      `SELECT sequence_index IS NOT NULL AS in_programme,
              EXISTS (SELECT 1 FROM nk_events o
                      WHERE o.recurrence_id = e.recurrence_id AND o.id <> e.id) AS in_series
       FROM nk_events e WHERE id = $1`,
      [req.params.id]
    );

    res.json({
      event,
      athletes,
      items: itemsWithStatus,
      ...series[0],
      can_change: !(await isGroupsProgramme(req.user, req.params.id)),
    });
  })
);

// Every competition result tied to this event, whether captured against
// the event itself or against one of its nested itinerary items - same
// visibility gate as the event detail view itself (isEventEditor), so
// anyone who can see this schedule item's athlete list can see what's
// been recorded for it.
router.get(
  "/:id/competition-results",
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rows } = await pool.query(
      `SELECT r.id, r.athlete_id, a.first_name, a.last_name, r.event_id, r.event_item_id,
              r.competition_name, r.competition_date, r.location, r.rounds_completed,
              r.final_position, r.notes, r.created_at
       FROM nk_competition_results r
       JOIN nk_athletes a ON a.id = r.athlete_id
       WHERE r.event_id = $1
          OR r.event_item_id IN (SELECT id FROM nk_event_items WHERE event_id = $1)
       ORDER BY r.competition_date DESC, r.created_at DESC`,
      [req.params.id]
    );
    res.json({ results: rows });
  })
);

router.patch(
  "/:id",
  notAGroupsProgramme,
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const body = req.body ?? {};
    const {
      title,
      event_type,
      start_date,
      end_date,
      start_time,
      end_time,
      daily_times,
      location,
      venue_id,
      notes,
      training_module_id,
      kata_id,
      icon,
    } = body;

    if (icon !== undefined && icon != null && (typeof icon !== "string" || icon.length > 8)) {
      return res
        .status(400)
        .json({ error: { message: "icon must be a string of 8 characters or fewer" } });
    }

    if (event_type !== undefined) {
      const { rows: currentRows } = await pool.query(
        `SELECT club_id FROM nk_events WHERE id = $1`,
        [req.params.id]
      );
      if (currentRows.length === 0) {
        return res.status(404).json({ error: { message: "Event not found" } });
      }
      if (!(await isValidEventType(currentRows[0].club_id, event_type))) {
        return res.status(400).json({ error: { message: "Invalid event_type" } });
      }
    }

    const fields = {
      title,
      event_type,
      start_date,
      end_date,
      start_time,
      end_time,
      daily_times,
      location,
      venue_id,
      notes,
      training_module_id,
      kata_id,
      icon,
    };
    const setClauses = [];
    const values = [];
    for (const [key, value] of Object.entries(fields)) {
      if (key in body) {
        // An empty string means "clear the override, fall back to the
        // event type's shared icon" - store as NULL rather than "".
        values.push(key === "icon" && value === "" ? null : value);
        setClauses.push(`${key} = $${values.length}`);
      }
    }

    if (setClauses.length === 0) {
      return res.status(400).json({ error: { message: "No fields to update" } });
    }

    // Captured before the update below - if start_date is changing, this
    // event's itinerary items (nk_event_items.item_date, e.g. copied in
    // from a training module) need to shift by the same delta afterward,
    // or they detach from the event's new date entirely.
    let previousStartDate = null;
    if ("start_date" in body) {
      const { rows: currentRows } = await pool.query(
        `SELECT start_date FROM nk_events WHERE id = $1`,
        [req.params.id]
      );
      previousStartDate = currentRows[0]?.start_date ?? null;
    }

    values.push(req.params.id);
    const { rows } = await pool.query(
      `UPDATE nk_events SET ${setClauses.join(", ")}, updated_at = NOW()
       WHERE id = $${values.length}
       RETURNING ${EVENT_FIELDS}`,
      values
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: { message: "Event not found" } });
    }

    if (previousStartDate && previousStartDate !== rows[0].start_date) {
      await pool.query(
        `UPDATE nk_event_items
         SET item_date = item_date + ($2::date - $3::date)
         WHERE event_id = $1`,
        [req.params.id, rows[0].start_date, previousStartDate]
      );
    }

    const { rows: athletes } = await pool.query(
      `SELECT a.id, a.first_name, a.last_name
       FROM nk_event_athletes ea
       JOIN nk_athletes a ON a.id = ea.athlete_id
       WHERE ea.event_id = $1`,
      [req.params.id]
    );
    syncToGoogleCalendar(() =>
      googleCalendar.syncEventToConnectedUsers(rows[0], athletes.map((a) => a.id))
    );

    const event = await attachEventDetails(req.user, rows[0], athletes);
    res.json({ event });
  })
);

// Applies the same field updates to every event sharing this event's
// recurrence_id (i.e. the whole series), not just this one occurrence -
// same recurrence_id grouping as the series delete below. start_date and
// end_date are deliberately never part of the UPDATE here even if present
// in the body: each occurrence keeps its own place in the series
// regardless of which fields the caller sends, so the client can reuse
// the exact same patch shape it already builds for the single-event PATCH
// without needing to strip anything itself.
router.patch(
  "/:id/series",
  notAGroupsProgramme,
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rows: currentRows } = await pool.query(
      `SELECT recurrence_id, club_id, sequence_index FROM nk_events WHERE id = $1`,
      [req.params.id]
    );
    if (currentRows.length === 0) {
      return res.status(404).json({ error: { message: "Event not found" } });
    }
    const recurrenceId = currentRows[0].recurrence_id;
    if (!recurrenceId) {
      return res
        .status(400)
        .json({ error: { message: "This event is not part of a recurring series" } });
    }

    const body = req.body ?? {};
    // The sessions of a programme differ in this.
    if (
      currentRows[0].sequence_index !== null &&
      ["title", "icon", "training_module_id"].some((key) => key in body)
    ) {
      return res.status(400).json({
        error: { message: "Each session of a programme has its own title and exercises" },
      });
    }
    const {
      title,
      event_type,
      start_time,
      end_time,
      daily_times,
      location,
      venue_id,
      notes,
      training_module_id,
      kata_id,
      icon,
    } = body;

    if (icon !== undefined && icon != null && (typeof icon !== "string" || icon.length > 8)) {
      return res
        .status(400)
        .json({ error: { message: "icon must be a string of 8 characters or fewer" } });
    }

    if (
      event_type !== undefined &&
      !(await isValidEventType(currentRows[0].club_id, event_type))
    ) {
      return res.status(400).json({ error: { message: "Invalid event_type" } });
    }

    const fields = {
      title,
      event_type,
      start_time,
      end_time,
      daily_times,
      location,
      venue_id,
      notes,
      training_module_id,
      kata_id,
      icon,
    };
    const setClauses = [];
    const values = [];
    for (const [key, value] of Object.entries(fields)) {
      if (key in body) {
        values.push(key === "icon" && value === "" ? null : value);
        setClauses.push(`${key} = $${values.length}`);
      }
    }

    if (setClauses.length === 0) {
      return res.status(400).json({ error: { message: "No fields to update" } });
    }

    values.push(recurrenceId);
    const { rows } = await pool.query(
      `UPDATE nk_events SET ${setClauses.join(", ")}, updated_at = NOW()
       WHERE recurrence_id = $${values.length}
       RETURNING ${EVENT_FIELDS}`,
      values
    );

    const events = [];
    for (const row of rows) {
      const { rows: athletes } = await pool.query(
        `SELECT a.id, a.first_name, a.last_name
         FROM nk_event_athletes ea
         JOIN nk_athletes a ON a.id = ea.athlete_id
         WHERE ea.event_id = $1`,
        [row.id]
      );
      syncToGoogleCalendar(() =>
        googleCalendar.syncEventToConnectedUsers(row, athletes.map((a) => a.id))
      );
      events.push(await attachEventDetails(req.user, row, athletes));
    }

    res.json({ events });
  })
);

// Deletes every event sharing this event's recurrence_id (i.e. the whole
// series it was generated as part of), not just this one occurrence - same
// idea as the itinerary item series delete below. An extra path segment
// so it can't be shadowed by the plain single-event delete.
router.delete(
  "/:id/series",
  notAGroupsProgramme,
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rows } = await pool.query(
      `SELECT recurrence_id FROM nk_events WHERE id = $1`,
      [req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: { message: "Event not found" } });
    }
    const recurrenceId = rows[0].recurrence_id;
    if (!recurrenceId) {
      return res
        .status(400)
        .json({ error: { message: "This event is not part of a recurring series" } });
    }

    // Captured before the delete below - nk_google_calendar_events.event_id
    // cascades on nk_events' own delete, so this is the only chance to read
    // which Google event(s) need cleaning up on each connected user's
    // calendar.
    const { rows: seriesIds } = await pool.query(
      `SELECT id FROM nk_events WHERE recurrence_id = $1`,
      [recurrenceId]
    );
    const { rows: links } = await pool.query(
      `SELECT gca.user_id, gca.calendar_id, gce.google_event_id, gce.event_id
       FROM nk_google_calendar_events gce
       JOIN nk_google_calendar_accounts gca ON gca.user_id = gce.user_id
       WHERE gce.event_id = ANY($1::int[])`,
      [seriesIds.map((r) => r.id)]
    );

    const { rows: deleted } = await pool.query(
      `DELETE FROM nk_events WHERE recurrence_id = $1 RETURNING id`,
      [recurrenceId]
    );
    syncToGoogleCalendar(() => googleCalendar.deleteEventFromConnectedUsers(links));
    res.json({ deleted_ids: deleted.map((r) => r.id) });
  })
);

router.delete(
  "/:id",
  notAGroupsProgramme,
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    // Same "capture before cascade deletes it" reasoning as the series
    // delete above.
    const { rows: links } = await pool.query(
      `SELECT gca.user_id, gca.calendar_id, gce.google_event_id, gce.event_id
       FROM nk_google_calendar_events gce
       JOIN nk_google_calendar_accounts gca ON gca.user_id = gce.user_id
       WHERE gce.event_id = $1`,
      [req.params.id]
    );

    const { rowCount } = await pool.query(`DELETE FROM nk_events WHERE id = $1`, [
      req.params.id,
    ]);
    if (rowCount === 0) {
      return res.status(404).json({ error: { message: "Event not found" } });
    }
    syncToGoogleCalendar(() => googleCalendar.deleteEventFromConnectedUsers(links));
    res.status(204).end();
  })
);

router.put(
  "/:id/athletes",
  notAGroupsProgramme,
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    let athleteIds;
    try {
      athleteIds = await resolveAthleteIds(req.user, req.body?.athlete_ids);
    } catch (err) {
      if (err.status) {
        return res.status(err.status).json({ error: { message: err.message } });
      }
      throw err;
    }

    // Snapshotted before the roster is replaced below, so the sync hook
    // after COMMIT can diff old vs. new to know who to add/remove on
    // Google's side rather than re-syncing everyone on every edit.
    const { rows: oldAthleteRows } = await pool.query(
      `SELECT athlete_id FROM nk_event_athletes WHERE event_id = $1`,
      [req.params.id]
    );
    const oldAthleteIds = oldAthleteRows.map((r) => r.athlete_id);

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`DELETE FROM nk_event_athletes WHERE event_id = $1`, [
        req.params.id,
      ]);
      for (const athleteId of athleteIds) {
        await client.query(
          `INSERT INTO nk_event_athletes (event_id, athlete_id) VALUES ($1, $2)`,
          [req.params.id, athleteId]
        );
      }
      // One that Osu made has no club until someone takes part.
      await client.query(
        `UPDATE nk_events SET club_id = $2 WHERE id = $1 AND club_id IS NULL`,
        [req.params.id, await resolveEventClubId(req.user, undefined, athleteIds)]
      );
      await client.query("COMMIT");
      syncToGoogleCalendar(async () => {
        const added = athleteIds.filter((id) => !oldAthleteIds.includes(id));
        const removed = oldAthleteIds.filter((id) => !athleteIds.includes(id));

        if (added.length > 0) {
          const { rows: eventRows } = await pool.query(
            `SELECT ${EVENT_FIELDS} FROM nk_events WHERE id = $1`,
            [req.params.id]
          );
          if (eventRows.length > 0) {
            await googleCalendar.syncEventToConnectedUsers(eventRows[0], added);
          }
        }

        if (removed.length > 0) {
          await takeOffGoogleCalendar(req.params.id, removed, athleteIds);
        }
      });
      res.json({ athleteIds });
    } catch (err) {
      await client.query("ROLLBACK");
      if (err.code === "23503") {
        return res
          .status(400)
          .json({ error: { message: "One or more athlete IDs do not exist" } });
      }
      throw err;
    } finally {
      client.release();
    }
  })
);

router.patch(
  "/:id/athletes/:athleteId",
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const athleteId = Number(req.params.athleteId);

    const { rows: rosterRows } = await pool.query(
      `SELECT 1 FROM nk_event_athletes WHERE event_id = $1 AND athlete_id = $2`,
      [req.params.id, athleteId]
    );
    if (rosterRows.length === 0) {
      return res
        .status(404)
        .json({ error: { message: "Athlete is not on this event" } });
    }

    let allowed = req.user.is_admin;
    if (!allowed && req.user.role === "athlete") {
      allowed = req.user.athlete_id === athleteId;
    }
    if (!allowed && req.user.role === "coach" && req.user.coach_id) {
      const shared = await coachSharedAthleteIds(req.user.coach_id, [athleteId]);
      allowed = shared.has(athleteId);
    }
    if (!allowed) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const body = req.body ?? {};
    const { status, notes } = body;
    if (status !== undefined && !STATUS_VALUES.includes(status)) {
      return res.status(400).json({ error: { message: "Invalid status" } });
    }

    const fields = { status, notes };
    const setClauses = [];
    const values = [];
    for (const [key, value] of Object.entries(fields)) {
      if (key in body) {
        values.push(value);
        setClauses.push(`${key} = $${values.length}`);
      }
    }
    if (setClauses.length === 0) {
      return res.status(400).json({ error: { message: "No fields to update" } });
    }

    await pool.query(
      `INSERT INTO nk_event_athlete_status (event_id, athlete_id)
       VALUES ($1, $2) ON CONFLICT (event_id, athlete_id) DO NOTHING`,
      [req.params.id, athleteId]
    );

    values.push(req.params.id, athleteId);
    const { rows } = await pool.query(
      `UPDATE nk_event_athlete_status
       SET ${setClauses.join(", ")}, updated_at = NOW()
       WHERE event_id = $${values.length - 1} AND athlete_id = $${values.length}
       RETURNING event_id, athlete_id, status, notes`,
      values
    );

    res.json({ status: { ...rows[0], can_edit: true } });
  })
);

router.get(
  "/:id/items",
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rows: athletes } = await pool.query(
      `SELECT a.id, a.first_name, a.last_name
       FROM nk_event_athletes ea
       JOIN nk_athletes a ON a.id = ea.athlete_id
       WHERE ea.event_id = $1`,
      [req.params.id]
    );

    const { rows } = await pool.query(
      `SELECT ${ITEM_FIELDS} FROM nk_event_items
       WHERE event_id = $1
       ORDER BY item_date, start_time NULLS LAST`,
      [req.params.id]
    );
    const items = await attachAthleteStatus(req.user, rows, athletes);
    res.json({ items });
  })
);

router.post(
  "/:id/items",
  notAGroupsProgramme,
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const {
      item_type,
      title,
      item_date,
      start_time,
      end_time,
      notes,
      training_module_id,
      training_module_item_id,
      kata_id,
      repeat,
    } = req.body ?? {};

    const { rows: parentRows } = await pool.query(
      `SELECT club_id FROM nk_events WHERE id = $1`,
      [req.params.id]
    );
    if (parentRows.length === 0) {
      return res.status(404).json({ error: { message: "Event not found" } });
    }
    if (!(await isValidItemType(parentRows[0].club_id, item_type))) {
      return res.status(400).json({ error: { message: "Invalid item_type" } });
    }
    if (typeof title !== "string" || title.trim().length === 0) {
      return res.status(400).json({ error: { message: "Title is required" } });
    }
    if (!item_date) {
      return res.status(400).json({ error: { message: "item_date is required" } });
    }
    if (!start_time || !end_time) {
      return res
        .status(400)
        .json({ error: { message: "start_time and end_time are required" } });
    }

    let dates = [item_date];
    let recurrenceId = null;
    if (repeat) {
      try {
        dates = resolveOccurrenceDates(item_date, repeat);
      } catch (err) {
        if (err.status) {
          return res.status(err.status).json({ error: { message: err.message } });
        }
        throw err;
      }
      recurrenceId = crypto.randomUUID();
    }

    const eventRange = await getEventDateRange(req.params.id);
    if (!eventRange) {
      return res.status(404).json({ error: { message: "Event not found" } });
    }
    if (!datesWithinRange(dates, eventRange)) {
      return res.status(400).json({
        error: {
          message: `Itinerary items must fall within the event's date range (${eventRange.start_date} to ${eventRange.end_date})`,
        },
      });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const items = [];
      for (const date of dates) {
        const { rows } = await client.query(
          `INSERT INTO nk_event_items
             (event_id, item_type, title, item_date, start_time, end_time, notes,
              training_module_id, training_module_item_id, kata_id, recurrence_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           RETURNING ${ITEM_FIELDS}`,
          [
            req.params.id,
            item_type,
            title,
            date,
            start_time,
            end_time,
            notes,
            training_module_id ?? null,
            training_module_item_id ?? null,
            kata_id ?? null,
            recurrenceId,
          ]
        );
        items.push(rows[0]);
      }
      await client.query("COMMIT");

      const { rows: athletes } = await pool.query(
        `SELECT a.id, a.first_name, a.last_name
         FROM nk_event_athletes ea
         JOIN nk_athletes a ON a.id = ea.athlete_id
         WHERE ea.event_id = $1`,
        [req.params.id]
      );
      const itemsWithStatus = await attachAthleteStatus(req.user, items, athletes);

      if (repeat) {
        res.status(201).json({ items: itemsWithStatus });
      } else {
        res.status(201).json({ item: itemsWithStatus[0] });
      }
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  })
);

router.patch(
  "/:id/items/:itemId",
  notAGroupsProgramme,
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const body = req.body ?? {};
    const {
      item_type,
      title,
      item_date,
      start_time,
      end_time,
      notes,
      training_module_id,
      training_module_item_id,
      kata_id,
    } = body;

    if (item_type !== undefined) {
      const { rows: parentRows } = await pool.query(
        `SELECT club_id FROM nk_events WHERE id = $1`,
        [req.params.id]
      );
      if (parentRows.length === 0) {
        return res.status(404).json({ error: { message: "Event not found" } });
      }
      if (!(await isValidItemType(parentRows[0].club_id, item_type))) {
        return res.status(400).json({ error: { message: "Invalid item_type" } });
      }
    }
    if ("start_time" in body && !start_time) {
      return res.status(400).json({ error: { message: "start_time is required" } });
    }
    if ("end_time" in body && !end_time) {
      return res.status(400).json({ error: { message: "end_time is required" } });
    }
    if ("item_date" in body && item_date) {
      const eventRange = await getEventDateRange(req.params.id);
      if (!eventRange) {
        return res.status(404).json({ error: { message: "Event not found" } });
      }
      if (!datesWithinRange([item_date], eventRange)) {
        return res.status(400).json({
          error: {
            message: `Itinerary items must fall within the event's date range (${eventRange.start_date} to ${eventRange.end_date})`,
          },
        });
      }
    }

    const fields = {
      item_type,
      title,
      item_date,
      start_time,
      end_time,
      notes,
      training_module_id,
      training_module_item_id,
      kata_id,
    };
    const setClauses = [];
    const values = [];
    for (const [key, value] of Object.entries(fields)) {
      if (key in body) {
        values.push(value);
        setClauses.push(`${key} = $${values.length}`);
      }
    }
    if ("start_time" in body || "end_time" in body) {
      setClauses.push("time_is_placeholder = false");
    }
    // A picked exercise brings its own text in place of another one's. A note
    // that a coach has typed stays.
    if (training_module_item_id && !("notes" in body)) {
      values.push(training_module_item_id);
      setClauses.push(
        `notes = CASE
           WHEN notes IN (SELECT explanation FROM nk_training_module_items)
           THEN (SELECT explanation FROM nk_training_module_items WHERE id = $${values.length})
           ELSE notes
         END`
      );
    }

    if (setClauses.length === 0) {
      return res.status(400).json({ error: { message: "No fields to update" } });
    }

    values.push(req.params.itemId, req.params.id);
    const { rows } = await pool.query(
      `UPDATE nk_event_items SET ${setClauses.join(", ")}
       WHERE id = $${values.length - 1} AND event_id = $${values.length}
       RETURNING ${ITEM_FIELDS}`,
      values
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: { message: "Item not found" } });
    }

    const { rows: athletes } = await pool.query(
      `SELECT a.id, a.first_name, a.last_name
       FROM nk_event_athletes ea
       JOIN nk_athletes a ON a.id = ea.athlete_id
       WHERE ea.event_id = $1`,
      [req.params.id]
    );
    const [item] = await attachAthleteStatus(req.user, rows, athletes);
    res.json({ item });
  })
);

router.patch(
  "/:id/items/:itemId/athletes/:athleteId",
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const athleteId = Number(req.params.athleteId);

    const { rows: itemRows } = await pool.query(
      `SELECT 1 FROM nk_event_items WHERE id = $1 AND event_id = $2`,
      [req.params.itemId, req.params.id]
    );
    if (itemRows.length === 0) {
      return res.status(404).json({ error: { message: "Item not found" } });
    }

    const { rows: rosterRows } = await pool.query(
      `SELECT 1 FROM nk_event_athletes WHERE event_id = $1 AND athlete_id = $2`,
      [req.params.id, athleteId]
    );
    if (rosterRows.length === 0) {
      return res
        .status(404)
        .json({ error: { message: "Athlete is not on this event" } });
    }

    let allowed = req.user.is_admin;
    if (!allowed && req.user.role === "athlete") {
      allowed = req.user.athlete_id === athleteId;
    }
    if (!allowed && req.user.role === "coach" && req.user.coach_id) {
      const shared = await coachSharedAthleteIds(req.user.coach_id, [athleteId]);
      allowed = shared.has(athleteId);
    }
    if (!allowed) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const body = req.body ?? {};
    const { status, notes } = body;
    if (status !== undefined && !STATUS_VALUES.includes(status)) {
      return res.status(400).json({ error: { message: "Invalid status" } });
    }

    const fields = { status, notes };
    const setClauses = [];
    const values = [];
    for (const [key, value] of Object.entries(fields)) {
      if (key in body) {
        values.push(value);
        setClauses.push(`${key} = $${values.length}`);
      }
    }
    if (setClauses.length === 0) {
      return res.status(400).json({ error: { message: "No fields to update" } });
    }

    await pool.query(
      `INSERT INTO nk_event_item_athlete_status (item_id, athlete_id)
       VALUES ($1, $2) ON CONFLICT (item_id, athlete_id) DO NOTHING`,
      [req.params.itemId, athleteId]
    );

    values.push(req.params.itemId, athleteId);
    const { rows } = await pool.query(
      `UPDATE nk_event_item_athlete_status
       SET ${setClauses.join(", ")}, updated_at = NOW()
       WHERE item_id = $${values.length - 1} AND athlete_id = $${values.length}
       RETURNING item_id, athlete_id, status, notes`,
      values
    );
    const event_status =
      status && status !== "pending"
        ? await markEventAfterLastItem(req.params.id, athleteId)
        : undefined;

    res.json({ status: { ...rows[0], can_edit: true }, event_status });
  })
);

router.patch(
  "/:id/status",
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }
    if (req.user.role !== "athlete" || !req.user.athlete_id) {
      return res.status(403).json({
        error: { message: "Only an assigned athlete can bulk-update their own status" },
      });
    }

    const { status } = req.body ?? {};
    if (!STATUS_VALUES.includes(status)) {
      return res.status(400).json({ error: { message: "Invalid status" } });
    }

    await pool.query(
      `WITH mark AS (
         INSERT INTO nk_event_athlete_status (event_id, athlete_id, status)
         VALUES ($1::int, $2::int, $3::varchar)
         ON CONFLICT (event_id, athlete_id)
           DO UPDATE SET status = EXCLUDED.status, updated_at = NOW()
       )
       INSERT INTO nk_event_item_athlete_status (item_id, athlete_id, status)
       SELECT id, $2::int, $3::varchar FROM nk_event_items WHERE event_id = $1::int
       ON CONFLICT (item_id, athlete_id)
         DO UPDATE SET status = EXCLUDED.status, updated_at = NOW()`,
      [req.params.id, req.user.athlete_id, status]
    );

    res.json({ status });
  })
);

// The right-swipe "quick capture" gallery: photos/videos an athlete
// attaches straight to the event, no post/title/body involved - see the
// List view's shallow-right (capture) and deep-right (view gallery)
// swipe actions. Visible to anyone who can see the event (isEventEditor,
// same as the detail drawer); only the assigned athlete can add to or
// remove from it, mirroring /status above.
router.get(
  "/:id/media",
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }
    const { rows } = await pool.query(
      `SELECT id, event_id, athlete_id, media_url, kind, created_at
       FROM nk_event_media WHERE event_id = $1 ORDER BY created_at DESC`,
      [req.params.id]
    );
    res.json({ media: rows });
  })
);

router.post(
  "/:id/media",
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }
    if (req.user.role !== "athlete" || !req.user.athlete_id) {
      return res.status(403).json({
        error: { message: "Only an assigned athlete can add to this event's gallery" },
      });
    }

    const { media_url, kind } = req.body ?? {};
    if (typeof media_url !== "string" || !media_url.trim()) {
      return res.status(400).json({ error: { message: "media_url is required" } });
    }
    if (kind !== "image" && kind !== "video") {
      return res.status(400).json({ error: { message: "kind must be image or video" } });
    }

    const { rows } = await pool.query(
      `INSERT INTO nk_event_media (event_id, athlete_id, media_url, kind)
       VALUES ($1, $2, $3, $4)
       RETURNING id, event_id, athlete_id, media_url, kind, created_at`,
      [req.params.id, req.user.athlete_id, media_url.trim(), kind]
    );
    res.status(201).json({ media: rows[0] });
  })
);

router.delete(
  "/:id/media/:mediaId",
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }
    if (req.user.role !== "athlete" || !req.user.athlete_id) {
      return res.status(403).json({
        error: { message: "Only an assigned athlete can remove from this event's gallery" },
      });
    }

    const { rowCount } = await pool.query(
      `DELETE FROM nk_event_media
       WHERE id = $1 AND event_id = $2 AND athlete_id = $3`,
      [req.params.mediaId, req.params.id, req.user.athlete_id]
    );
    if (rowCount === 0) {
      return res.status(404).json({ error: { message: "Not found" } });
    }
    res.status(204).end();
  })
);

// Deletes every item sharing this item's recurrence_id (i.e. the whole
// series it was generated as part of), not just this one occurrence.
// Registered ahead of the plain single-item delete below since it's a
// more specific path (an extra "series" segment) - no route-shadowing risk.
router.delete(
  "/:id/items/:itemId/series",
  notAGroupsProgramme,
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rows } = await pool.query(
      `SELECT recurrence_id FROM nk_event_items WHERE id = $1 AND event_id = $2`,
      [req.params.itemId, req.params.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: { message: "Item not found" } });
    }
    const recurrenceId = rows[0].recurrence_id;
    if (!recurrenceId) {
      return res
        .status(400)
        .json({ error: { message: "This item is not part of a recurring series" } });
    }

    const { rows: deleted } = await pool.query(
      `DELETE FROM nk_event_items WHERE event_id = $1 AND recurrence_id = $2 RETURNING id`,
      [req.params.id, recurrenceId]
    );
    res.json({ deleted_ids: deleted.map((r) => r.id) });
  })
);

router.delete(
  "/:id/items/:itemId",
  notAGroupsProgramme,
  asyncHandler(async (req, res) => {
    if (!(await isEventEditor(req.user, req.params.id))) {
      return res.status(403).json({ error: { message: "Forbidden" } });
    }

    const { rowCount } = await pool.query(
      `DELETE FROM nk_event_items WHERE id = $1 AND event_id = $2`,
      [req.params.itemId, req.params.id]
    );
    if (rowCount === 0) {
      return res.status(404).json({ error: { message: "Item not found" } });
    }
    res.status(204).end();
  })
);

// Reused by trainingPrograms.js's enroll route, which generates events the
// same way this file's own POST / repeat-handling does.
router.copyModuleItemsToEventItems = copyModuleItemsToEventItems;
router.syncToGoogleCalendar = syncToGoogleCalendar;
router.takeOffGoogleCalendar = takeOffGoogleCalendar;
router.resolveEventClubId = resolveEventClubId;
router.EVENT_FIELDS = EVENT_FIELDS;

module.exports = router;
