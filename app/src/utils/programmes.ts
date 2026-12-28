import { addDaysStr } from "./dates";
import { weekdayOf } from "./repeat";

export interface ProgramSession {
  id: number;
  weekday: number;
  position: number;
  training_module_id: number | null;
  module_title: string | null;
  module_icon: string | null;
}

// A week of training sessions that repeats.
export interface TrainingProgram {
  id: number;
  title: string;
  explanation: string | null;
  type_id: number | null;
  type_name: string | null;
  icon: string | null;
  duration_weeks: number;
  archived: boolean;
  sessions: ProgramSession[];
}

// The server adds no more than this at once (api/src/routes/trainingPrograms.js).
const MAX_SESSIONS = 40;

// What stops it from being started, if anything does.
export function programmeProblem({
  sessions,
  duration_weeks,
}: Pick<TrainingProgram, "sessions" | "duration_weeks">) {
  if (sessions.length === 0) return "It has no sessions yet.";
  const count = sessions.length * duration_weeks;
  if (count <= MAX_SESSIONS) return null;
  return `That's ${count} sessions, and the most at once is ${MAX_SESSIONS}. Choose fewer weeks.`;
}

// Every date of a programme that starts on this day, worked out the same way
// as the server does (sessionDates in api/src/routes/trainingPrograms.js).
export function programmeDates(
  { sessions, duration_weeks }: Pick<TrainingProgram, "sessions" | "duration_weeks">,
  start: string
) {
  const dates: string[] = [];
  for (let week = 0; week < duration_weeks; week++) {
    for (const { weekday } of sessions) {
      const days = (weekday - weekdayOf(start) + 7) % 7;
      dates.push(addDaysStr(start, days + week * 7));
    }
  }
  return dates.sort();
}
