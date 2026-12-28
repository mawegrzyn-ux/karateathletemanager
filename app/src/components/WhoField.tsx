import type { AthleteGroup, Person } from "../hooks/useScheduleLists";
import { useSavedList } from "../hooks/useSavedList";
import { Picker } from "./Picker";

const all = (group: AthleteGroup, ids: number[]) =>
  group.athlete_ids.every((id) => ids.includes(id));

// Who something is for: a whole squad or group with one tap, and anyone by
// name. A second tap takes a group off again, except for those of it who are
// in another one that is on.
export function WhoField({
  athletes,
  groups,
  ids: saved,
  onChange,
}: {
  athletes: Person[];
  groups: AthleteGroup[];
  ids: number[];
  // Saves everyone who is picked now.
  onChange: (ids: number[]) => unknown;
}) {
  const { ids, change, error } = useSavedList(saved, onChange);
  const known = groups
    .map((g) => ({
      ...g,
      athlete_ids: g.athlete_ids.filter((id) => athletes.some((a) => a.id === id)),
    }))
    .filter((g) => g.athlete_ids.length > 0);
  const severalClubs = new Set(known.map((g) => g.club_id)).size > 1;

  function toggle(group: AthleteGroup) {
    if (!all(group, ids)) {
      change([...new Set([...ids, ...group.athlete_ids])]);
      return;
    }
    const others = known.filter((g) => g !== group && all(g, ids));
    const stay = others.flatMap((g) => g.athlete_ids);
    change(ids.filter((id) => !group.athlete_ids.includes(id) || stay.includes(id)));
  }

  return (
    <div className="flex flex-col gap-2">
      {known.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium text-stone-900">Who</span>
          <div className="flex flex-wrap gap-2">
            {known.map((g) => {
              const on = all(g, ids);
              return (
                <button
                  // A squad and a group can have the same id.
                  key={`${g.id} ${g.name}`}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(g)}
                  className={`min-h-[44px] rounded-full border px-4 text-left font-medium ${
                    on
                      ? "border-green-200 bg-green-50 text-green-800"
                      : "border-stone-300 text-stone-900"
                  }`}
                >
                  {on ? "✓" : "+"} {g.name}
                  {severalClubs && ` (${g.club_name})`}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <Picker
        label="Athletes"
        options={athletes.map((a) => ({
          id: a.id,
          name: `${a.first_name} ${a.last_name}`,
        }))}
        picked={ids}
        onChange={change}
      />
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
