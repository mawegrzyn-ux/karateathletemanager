import { useState } from "react";
import type { TrainingModule } from "../components/TrainingModuleView";
import type { RepeatRule } from "../utils/repeat";
import type { EventTypeRow } from "../utils/scheduleTypes";
import { useApi } from "./useApi";

export interface Person {
  id: number;
  first_name: string;
  last_name: string;
}

export interface Kata {
  id: number;
  name: string;
  style: string | null;
  wkf_number: number | null;
}

export interface Venue {
  id: number;
  name: string;
  address: string | null;
  club_id: number | null;
  club_name: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
}

export interface AthleteGroup {
  id: number;
  name: string;
  club_id: number;
  club_name: string;
  athlete_ids: number[];
}

export interface Club {
  id: number;
  name: string;
  // This coach is in it.
  is_mine: boolean;
}

// An event this person added before (GET /events/recent).
export interface RecentEvent {
  id: number;
  title: string;
  event_type: string;
  club_id: number | null;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  daily_times: boolean;
  location: string | null;
  venue_id: number | null;
  notes: string | null;
  training_module_id: number | null;
  kata_id: number | null;
  icon: string | null;
  repeat_rule: RepeatRule | null;
  last_date: string;
  athlete_ids: number[];
}

const EMPTY = {
  athletes: [] as Person[],
  modules: [] as TrainingModule[],
  katas: [] as Kata[],
  venues: [] as Venue[],
  squads: [] as AthleteGroup[],
  groups: [] as AthleteGroup[],
  clubs: [] as Club[],
  types: [] as EventTypeRow[],
  recent: [] as RecentEvent[],
};
export type ScheduleLists = typeof EMPTY & {
  // Of the types, clubs and athletes, without which nothing can be added.
  loading: boolean;
  failed: boolean;
};
type List = keyof typeof EMPTY;

const PATHS: Record<List, string> = {
  athletes: "/athletes",
  modules: "/training-modules",
  katas: "/katas",
  venues: "/venues",
  squads: "/squads",
  groups: "/groups",
  clubs: "/admin/clubs",
  types: "/event-types",
  recent: "/events/recent",
};
const FOR_STAFF: List[] = ["athletes", "squads", "groups", "clubs"];
const NEEDED: List[] = ["types", "clubs", "athletes"];

// What can be chosen from when something is added to the schedule or changed
// on it. One that doesn't load leaves what was there before.
export function useScheduleLists(isStaff: boolean) {
  const api = useApi();
  const wanted = (Object.keys(PATHS) as List[]).filter(
    (list) => isStaff || !FOR_STAFF.includes(list)
  );
  const [lists, setLists] = useState(EMPTY);
  const [state, setState] = useState<Partial<Record<List, "loaded" | "failed">>>({});

  function load(names = wanted) {
    for (const name of names) {
      api
        .get<Record<string, never>>(PATHS[name])
        .then((res) => {
          // "/events/recent" answers with events, the rest with their name.
          const rows = name === "recent" ? res.events : res[name];
          setLists((prev) => ({ ...prev, [name]: rows }));
          setState((prev) => ({ ...prev, [name]: "loaded" }));
        })
        .catch(() =>
          setState((prev) => ({ ...prev, [name]: prev[name] ?? "failed" }))
        );
    }
  }

  const needed = NEEDED.filter((list) => wanted.includes(list));
  return {
    lists: {
      ...lists,
      loading: needed.some((list) => !state[list]),
      failed: needed.some((list) => state[list] === "failed"),
    } as ScheduleLists,
    load,
  };
}
