import { useEffect, useState } from "react";
import { useApi } from "../../hooks/useApi";
import type { Role, Status } from "../../context/AuthContext";
import { ListStatus } from "../../components/ListStatus";
import { Picker } from "../../components/Picker";
import { Badge, Drawer, Field, DeleteButton } from "../../components/ui";

interface ManagedUser {
  id: number;
  email: string;
  role: Role | null;
  status: Status;
  is_admin: boolean;
  athlete_id: number | null;
  coach_id: number | null;
  referee_id: number | null;
  athlete_ids: number[];
  coach_ids: number[];
  referee_ids: number[];
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
}

interface Person {
  id: number;
  first_name: string;
  last_name: string;
}

type ProfileKind = "athlete" | "coach" | "referee";

const ROLES: Role[] = ["coach", "athlete", "referee"];
const STATUSES: Status[] = ["pending", "active", "disabled"];

export default function AdminUsers() {
  const api = useApi();
  const [users, setUsers] = useState<ManagedUser[] | null>(null);
  const [athletes, setAthletes] = useState<Person[]>([]);
  const [coaches, setCoaches] = useState<Person[]>([]);
  const [referees, setReferees] = useState<Person[]>([]);
  const [failed, setFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function load() {
    setFailed(false);
    Promise.all([
      api.get<{ users: ManagedUser[] }>("/admin/users"),
      api.get<{ athletes: Person[] }>("/athletes"),
      api.get<{ coaches: Person[] }>("/admin/coaches"),
      api.get<{ referees: Person[] }>("/admin/referees"),
    ])
      .then(([usersRes, athletesRes, coachesRes, refereesRes]) => {
        setUsers(usersRes.users);
        setAthletes(athletesRes.athletes);
        setCoaches(coachesRes.coaches);
        setReferees(refereesRes.referees);
      })
      .catch(() => setFailed(true));
  }

  async function updateUser(id: number, patch: Partial<ManagedUser>) {
    const { user } = await api.patch<{ user: ManagedUser }>(
      `/admin/users/${id}`,
      patch
    );
    setUsers((prev) =>
      prev ? prev.map((u) => (u.id === id ? { ...u, ...user } : u)) : prev
    );
  }

  async function deleteUser(id: number) {
    await api.del(`/admin/users/${id}`);
    setUsers((prev) => (prev ? prev.filter((u) => u.id !== id) : prev));
    setSelectedId(null);
  }

  const PROFILE_KEYS: Record<ProfileKind, keyof ManagedUser> = {
    athlete: "athlete_ids",
    coach: "coach_ids",
    referee: "referee_ids",
  };
  const PROFILE_PATHS: Record<ProfileKind, string> = {
    athlete: "athletes",
    coach: "coaches",
    referee: "referees",
  };
  const PROFILE_BODY_KEYS: Record<ProfileKind, string> = {
    athlete: "athleteIds",
    coach: "coachIds",
    referee: "refereeIds",
  };

  async function setLinkedProfiles(
    userId: number,
    kind: ProfileKind,
    nextIds: number[]
  ) {
    const key = PROFILE_KEYS[kind];
    const path = `/admin/users/${userId}/${PROFILE_PATHS[kind]}`;
    const body = { [PROFILE_BODY_KEYS[kind]]: nextIds };
    // The first profile gives an account its role, and the last one to go
    // takes it along.
    const { user } = await api.put<{ user?: Partial<ManagedUser> }>(path, body);
    setUsers((prev) =>
      prev
        ? prev.map((u) =>
            u.id === userId ? { ...u, ...user, [key]: nextIds } : u
          )
        : prev
    );
  }

  const editing = users?.find((u) => u.id === selectedId) ?? null;
  const q = query.trim().toLowerCase();
  const filteredUsers = (users ?? []).filter((u) =>
    `${u.first_name ?? ""} ${u.last_name ?? ""} ${u.email}`
      .toLowerCase()
      .includes(q)
  );

  return (
    <div className="flex flex-col gap-3 p-4">
      <h1 className="text-2xl font-bold tracking-tight">Users</h1>

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search users..."
        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
      />

      <div className="flex flex-col gap-2">
        <ListStatus
          what="users"
          loading={!users}
          failed={failed}
          onRetry={load}
          shown={filteredUsers.length}
          query={query}
          onClear={() => setQuery("")}
        />
        {filteredUsers.map((u) => (
          <button
            key={u.id}
            onClick={() => setSelectedId(u.id)}
            aria-current={editing?.id === u.id}
            className="flex min-h-[44px] items-center justify-between rounded-xl border border-stone-200 px-3 py-2 text-left lg:aria-[current=true]:ring-2 lg:aria-[current=true]:ring-red-600"
          >
            <span className="font-medium">
              {u.first_name || u.last_name
                ? `${u.first_name ?? ""} ${u.last_name ?? ""}`.trim()
                : u.email}
            </span>
            <Badge>{u.status}</Badge>
          </button>
        ))}
      </div>

      <Drawer
        open={editing !== null}
        of={editing?.id}
        onClose={() => setSelectedId(null)}
        title={editing?.email ?? ""}
      >
        {editing && (
          <div className="flex flex-col gap-4">
            <Field label="First name">
              <input
                defaultValue={editing.first_name ?? ""}
                onBlur={(e) => {
                  if (e.target.value !== (editing.first_name ?? "")) {
                    updateUser(editing.id, { first_name: e.target.value });
                  }
                }}
                className="min-h-[44px] rounded-xl border border-stone-300 px-3"
              />
            </Field>
            <Field label="Last name">
              <input
                defaultValue={editing.last_name ?? ""}
                onBlur={(e) => {
                  if (e.target.value !== (editing.last_name ?? "")) {
                    updateUser(editing.id, { last_name: e.target.value });
                  }
                }}
                className="min-h-[44px] rounded-xl border border-stone-300 px-3"
              />
            </Field>
            <Field label="Phone">
              <input
                defaultValue={editing.phone ?? ""}
                onBlur={(e) => {
                  if (e.target.value !== (editing.phone ?? "")) {
                    updateUser(editing.id, { phone: e.target.value });
                  }
                }}
                className="min-h-[44px] rounded-xl border border-stone-300 px-3"
              />
            </Field>
            <Field label="Role">
              <select
                value={editing.role ?? ""}
                onChange={(e) =>
                  updateUser(editing.id, {
                    role: (e.target.value || null) as Role,
                  })
                }
                className="min-h-[44px] rounded-xl border border-stone-300 px-3"
              >
                <option value="">No role</option>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Status">
              <select
                value={editing.status}
                onChange={(e) =>
                  updateUser(editing.id, { status: e.target.value as Status })
                }
                className="min-h-[44px] rounded-xl border border-stone-300 px-3"
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </Field>

            <label className="flex min-h-[44px] items-center gap-2 rounded-xl border border-stone-300 px-3">
              <input
                type="checkbox"
                checked={editing.is_admin}
                onChange={(e) =>
                  updateUser(editing.id, { is_admin: e.target.checked })
                }
              />
              Admin access
            </label>

            <Picker
              label="Linked athlete profiles"
              what="athletes"
              options={people(athletes)}
              picked={editing.athlete_ids}
              onChange={(ids) => setLinkedProfiles(editing.id, "athlete", ids)}
            />
            <Picker
              label="Linked coach profiles"
              what="coaches"
              options={people(coaches)}
              picked={editing.coach_ids}
              onChange={(ids) => setLinkedProfiles(editing.id, "coach", ids)}
            />
            <Picker
              label="Linked referee profiles"
              what="referees"
              options={people(referees)}
              picked={editing.referee_ids}
              onChange={(ids) => setLinkedProfiles(editing.id, "referee", ids)}
            />

            <DeleteButton
              onClick={() => deleteUser(editing.id)}
              itemLabel={
                editing.first_name || editing.last_name
                  ? `${editing.first_name ?? ""} ${editing.last_name ?? ""}`.trim()
                  : editing.email
              }
            />
          </div>
        )}
      </Drawer>
    </div>
  );
}

function people(options: Person[]) {
  return options.map((o) => ({
    id: o.id,
    name: `${o.first_name} ${o.last_name}`.trim() || "No name",
  }));
}
