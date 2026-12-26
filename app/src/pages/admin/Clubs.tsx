import { useEffect, useState, type FormEvent } from "react";
import { useApi } from "../../hooks/useApi";
import { useAuth } from "../../context/AuthContext";
import { ListStatus } from "../../components/ListStatus";
import {
  Spinner,
  Drawer,
  AddButton,
  DeleteButton,
  Field,
  Toast,
  BeltSwatch,
  BELT_COLOR_OPTIONS,
  AddressField,
} from "../../components/ui";
import { NavTabsEditor } from "../../components/NavTabsEditor";
import { resolveNavTabKeys } from "../../utils/navTabs";

interface Association {
  id: number;
  name: string;
}

interface Person {
  id: number;
  first_name: string;
  last_name: string;
}

interface Club {
  id: number;
  name: string;
  association_id: number | null;
  association_name: string | null;
  location: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  forced_nav_tabs: string[] | null;
}

interface Membership {
  athleteIds: number[];
  coachIds: number[];
  coachAdminIds: number[];
}

interface PendingMember {
  id: number;
  email: string;
  first_name: string | null;
  last_name: string | null;
  wants_athlete: boolean;
  wants_coach: boolean;
}

interface KarateStyle {
  id: number;
  name: string;
}

const EMPTY_FORM = {
  name: "",
  location: "",
  contact_email: "",
  contact_phone: "",
  association_id: "",
};

export default function Clubs() {
  const api = useApi();
  const { user } = useAuth();
  const isAdmin = !!user?.is_admin;
  const [clubs, setClubs] = useState<Club[] | null>(null);
  const [associations, setAssociations] = useState<Association[]>([]);
  const [allAthletes, setAllAthletes] = useState<Person[]>([]);
  const [allCoaches, setAllCoaches] = useState<Person[]>([]);
  const [styles, setStyles] = useState<KarateStyle[]>([]);
  const [clubStyleIds, setClubStyleIds] = useState<Record<number, number[]>>(
    {}
  );
  const [memberships, setMemberships] = useState<Record<number, Membership>>(
    {}
  );
  const [failed, setFailed] = useState(false);
  const [drawer, setDrawer] = useState<"closed" | "create" | Club>("closed");
  const [form, setForm] = useState(EMPTY_FORM);
  const [query, setQuery] = useState("");

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function load() {
    setFailed(false);
    try {
      const [clubsRes, associationsRes, athletesRes, coachesRes, stylesRes] =
        await Promise.all([
          api.get<{ clubs: Club[] }>("/admin/clubs"),
          api.get<{ associations: Association[] }>("/admin/associations"),
          api.get<{ athletes: Person[] }>("/athletes"),
          api.get<{ coaches: Person[] }>("/admin/coaches"),
          api.get<{ styles: KarateStyle[] }>("/karate-styles"),
        ]);
      setClubs(clubsRes.clubs);
      setAssociations(associationsRes.associations);
      setAllAthletes(athletesRes.athletes);
      setAllCoaches(coachesRes.coaches);
      setStyles(stylesRes.styles);

      const entries = await Promise.all(
        clubsRes.clubs.map(async (c) => {
          const [athletes, coaches] = await Promise.all([
            api.get<{ athleteIds: number[] }>(`/admin/clubs/${c.id}/athletes`),
            api.get<{ coaches: { id: number; is_admin: boolean }[] }>(
              `/admin/clubs/${c.id}/coaches`
            ),
          ]);
          return [
            c.id,
            {
              athleteIds: athletes.athleteIds,
              coachIds: coaches.coaches.map((co) => co.id),
              coachAdminIds: coaches.coaches
                .filter((co) => co.is_admin)
                .map((co) => co.id),
            },
          ] as const;
        })
      );
      setMemberships(Object.fromEntries(entries));

      const styleEntries = await Promise.all(
        clubsRes.clubs.map(async (c) => {
          const res = await api.get<{ styleIds: number[] }>(
            `/admin/clubs/${c.id}/styles`
          );
          return [c.id, res.styleIds] as const;
        })
      );
      setClubStyleIds(Object.fromEntries(styleEntries));
    } catch {
      // Not with half of it: people who didn't arrive would look like nobody.
      setClubs(null);
      setFailed(true);
    }
  }

  function openCreate() {
    setForm(EMPTY_FORM);
    setDrawer("create");
  }

  async function createClub(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) return;
    const { club } = await api.post<{ club: Club }>("/admin/clubs", {
      ...form,
      association_id: form.association_id ? Number(form.association_id) : null,
    });
    setClubs((prev) => (prev ? [...prev, club] : [club]));
    setMemberships((prev) => ({
      ...prev,
      [club.id]: { athleteIds: [], coachIds: [], coachAdminIds: [] },
    }));
    setClubStyleIds((prev) => ({ ...prev, [club.id]: [] }));
    setDrawer("closed");
  }

  async function addClubStyle(clubId: number, styleId: number) {
    const current = clubStyleIds[clubId] ?? [];
    if (current.includes(styleId)) return;
    const next = [...current, styleId];
    await api.put(`/admin/clubs/${clubId}/styles`, { styleIds: next });
    setClubStyleIds((prev) => ({ ...prev, [clubId]: next }));
  }

  async function removeClubStyle(clubId: number, styleId: number) {
    const current = clubStyleIds[clubId] ?? [];
    const next = current.filter((id) => id !== styleId);
    await api.put(`/admin/clubs/${clubId}/styles`, { styleIds: next });
    setClubStyleIds((prev) => ({ ...prev, [clubId]: next }));
  }

  async function updateClub(id: number, patch: Record<string, unknown>) {
    const { club } = await api.patch<{ club: Club }>(
      `/admin/clubs/${id}`,
      patch
    );
    setClubs((prev) => (prev ? prev.map((c) => (c.id === id ? club : c)) : prev));
    setDrawer((prev) =>
      prev !== "closed" && prev !== "create" && prev.id === id ? club : prev
    );
  }

  async function deleteClub(id: number) {
    await api.del(`/admin/clubs/${id}`);
    setClubs((prev) => (prev ? prev.filter((c) => c.id !== id) : prev));
    setDrawer("closed");
  }

  async function addMember(
    clubId: number,
    kind: "athlete" | "coach",
    idValue: string
  ) {
    const id = Number(idValue);
    if (!Number.isInteger(id) || id <= 0) return;
    const current = memberships[clubId] ?? { athleteIds: [], coachIds: [], coachAdminIds: [] };
    const key = kind === "athlete" ? "athleteIds" : "coachIds";
    if (current[key].includes(id)) return;
    const nextIds = [...current[key], id];
    const path =
      kind === "athlete"
        ? `/admin/clubs/${clubId}/athletes`
        : `/admin/clubs/${clubId}/coaches`;
    const body = kind === "athlete" ? { athleteIds: nextIds } : { coachIds: nextIds };
    await api.put(path, body);
    setMemberships((prev) => ({ ...prev, [clubId]: { ...current, [key]: nextIds } }));
  }

  async function removeMember(
    clubId: number,
    kind: "athlete" | "coach",
    id: number
  ) {
    const current = memberships[clubId] ?? { athleteIds: [], coachIds: [], coachAdminIds: [] };
    const key = kind === "athlete" ? "athleteIds" : "coachIds";
    const nextIds = current[key].filter((existing) => existing !== id);
    const path =
      kind === "athlete"
        ? `/admin/clubs/${clubId}/athletes`
        : `/admin/clubs/${clubId}/coaches`;
    const body = kind === "athlete" ? { athleteIds: nextIds } : { coachIds: nextIds };
    await api.put(path, body);
    // A club admin who comes back is an ordinary coach.
    const coachAdminIds =
      kind === "coach"
        ? current.coachAdminIds.filter((existing) => existing !== id)
        : current.coachAdminIds;
    setMemberships((prev) => ({
      ...prev,
      [clubId]: { ...current, [key]: nextIds, coachAdminIds },
    }));
  }

  async function toggleCoachAdmin(
    clubId: number,
    coachId: number,
    nextIsAdmin: boolean
  ) {
    await api.patch(`/admin/clubs/${clubId}/coaches/${coachId}`, {
      is_admin: nextIsAdmin,
    });
    setMemberships((prev) => {
      const current = prev[clubId] ?? {
        athleteIds: [],
        coachIds: [],
        coachAdminIds: [],
      };
      const coachAdminIds = nextIsAdmin
        ? [...current.coachAdminIds, coachId]
        : current.coachAdminIds.filter((id) => id !== coachId);
      return { ...prev, [clubId]: { ...current, coachAdminIds } };
    });
  }

  const editing = drawer !== "closed" && drawer !== "create" ? drawer : null;
  const editingMembership = editing
    ? memberships[editing.id] ?? { athleteIds: [], coachIds: [], coachAdminIds: [] }
    : null;
  const canSeePending =
    editingMembership !== null &&
    (isAdmin ||
      (user?.coach_id != null &&
        editingMembership.coachAdminIds.includes(user.coach_id)));

  const filteredClubs = (clubs ?? []).filter((c) =>
    c.name.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Clubs</h1>
        {isAdmin && <AddButton onClick={openCreate} />}
      </div>

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search clubs..."
        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
      />

      <div className="flex flex-col gap-2">
        <ListStatus
          what="clubs"
          loading={!clubs}
          failed={failed}
          onRetry={load}
          shown={filteredClubs.length}
          query={query}
          onClear={() => setQuery("")}
          canAdd={isAdmin}
        />
        {filteredClubs.map((c) => (
          <button
            key={c.id}
            onClick={() => setDrawer(c)}
            className="flex min-h-[44px] items-center rounded-2xl bg-white px-4 py-3 text-left font-medium shadow-card"
          >
            {c.name}
          </button>
        ))}
      </div>

      <Drawer
        open={drawer === "create"}
        onClose={() => setDrawer("closed")}
        title="New club"
      >
        <form onSubmit={createClub} className="flex flex-col gap-4">
          <Field label="Name">
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="min-h-[44px] rounded-xl border border-stone-300 px-3"
            />
          </Field>
          <Field label="Location">
            <input
              value={form.location}
              onChange={(e) => setForm({ ...form, location: e.target.value })}
              className="min-h-[44px] rounded-xl border border-stone-300 px-3"
            />
          </Field>
          <AssociationPicker
            selectedId={form.association_id ? Number(form.association_id) : null}
            options={associations}
            onSelect={(id) =>
              setForm({ ...form, association_id: id ? String(id) : "" })
            }
          />
          <Field label="Contact email">
            <input
              type="email"
              value={form.contact_email}
              onChange={(e) =>
                setForm({ ...form, contact_email: e.target.value })
              }
              className="min-h-[44px] rounded-xl border border-stone-300 px-3"
            />
          </Field>
          <Field label="Contact phone">
            <input
              value={form.contact_phone}
              onChange={(e) =>
                setForm({ ...form, contact_phone: e.target.value })
              }
              className="min-h-[44px] rounded-xl border border-stone-300 px-3"
            />
          </Field>
          <button
            type="submit"
            className="min-h-[44px] rounded-full bg-red-600 font-medium text-white"
          >
            Create
          </button>
        </form>
      </Drawer>

      <Drawer
        open={editing !== null}
        onClose={() => setDrawer("closed")}
        title={editing?.name ?? ""}
      >
        {editing && editingMembership && (
          <div className="flex flex-col gap-4">
            <Field label="Name">
              <input
                defaultValue={editing.name}
                onBlur={(e) => {
                  if (e.target.value !== editing.name) {
                    updateClub(editing.id, { name: e.target.value });
                  }
                }}
                className="min-h-[44px] rounded-xl border border-stone-300 px-3"
              />
            </Field>
            <Field label="Location">
              <input
                defaultValue={editing.location ?? ""}
                onBlur={(e) => {
                  if (e.target.value !== (editing.location ?? "")) {
                    updateClub(editing.id, { location: e.target.value });
                  }
                }}
                className="min-h-[44px] rounded-xl border border-stone-300 px-3"
              />
            </Field>
            <AssociationPicker
              selectedId={editing.association_id}
              options={associations}
              onSelect={(id) =>
                updateClub(editing.id, { association_id: id })
              }
            />
            <Field label="Contact email">
              <input
                defaultValue={editing.contact_email ?? ""}
                onBlur={(e) => {
                  if (e.target.value !== (editing.contact_email ?? "")) {
                    updateClub(editing.id, { contact_email: e.target.value });
                  }
                }}
                className="min-h-[44px] rounded-xl border border-stone-300 px-3"
              />
            </Field>
            <Field label="Contact phone">
              <input
                defaultValue={editing.contact_phone ?? ""}
                onBlur={(e) => {
                  if (e.target.value !== (editing.contact_phone ?? "")) {
                    updateClub(editing.id, { contact_phone: e.target.value });
                  }
                }}
                className="min-h-[44px] rounded-xl border border-stone-300 px-3"
              />
            </Field>

            <StylePicker
              ids={clubStyleIds[editing.id] ?? []}
              options={styles}
              onAdd={(id) => addClubStyle(editing.id, id)}
              onRemove={(id) => removeClubStyle(editing.id, id)}
            />

            <ClubCollectionSection
              clubId={editing.id}
              kind="squads"
              label="Squads"
              singular="squad"
              athletes={allAthletes}
            />
            <ClubCollectionSection
              clubId={editing.id}
              kind="groups"
              label="Groups"
              singular="group"
              athletes={allAthletes}
            />
            <ClubVenuesSection clubId={editing.id} />
            <ClubGradesSection clubId={editing.id} />

            <MemberEditor
              label="Athletes"
              ids={editingMembership.athleteIds}
              options={allAthletes}
              onAdd={(value) => addMember(editing.id, "athlete", value)}
              onRemove={(id) => removeMember(editing.id, "athlete", id)}
            />
            <MemberEditor
              label="Coaches"
              ids={editingMembership.coachIds}
              options={allCoaches}
              onAdd={(value) => addMember(editing.id, "coach", value)}
              onRemove={(id) => removeMember(editing.id, "coach", id)}
              adminIds={editingMembership.coachAdminIds}
              onToggleAdmin={
                isAdmin
                  ? (id, nextIsAdmin) =>
                      toggleCoachAdmin(editing.id, id, nextIsAdmin)
                  : undefined
              }
            />

            {canSeePending && <JoinLink clubId={editing.id} />}

            {canSeePending && <PendingMembers clubId={editing.id} />}

            <div className="flex flex-col gap-2 rounded-xl bg-stone-50 p-2">
              <span className="text-sm font-medium text-stone-600">
                Menu for this club's athletes
              </span>
              {editing.forced_nav_tabs ? (
                <>
                  <NavTabsEditor
                    ctx={{ role: "athlete", is_admin: false }}
                    value={editing.forced_nav_tabs}
                    onChange={(next) =>
                      updateClub(editing.id, { forced_nav_tabs: next })
                    }
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateClub(editing.id, { forced_nav_tabs: null })
                    }
                    className="min-h-[44px] rounded-xl border border-stone-300 font-medium text-stone-900"
                  >
                    Clear override (let athletes choose their own)
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    updateClub(editing.id, {
                      forced_nav_tabs: resolveNavTabKeys(
                        { role: "athlete", is_admin: false },
                        null
                      ),
                    })
                  }
                  className="min-h-[44px] rounded-xl border border-stone-300 font-medium text-stone-900"
                >
                  Set a fixed menu for all athletes
                </button>
              )}
            </div>

            {isAdmin && (
              <DeleteButton
                onClick={() => deleteClub(editing.id)}
                itemLabel={editing.name}
              />
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}

function JoinLink({ clubId }: { clubId: number }) {
  const api = useApi();
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    setToken(undefined);
    api
      .get<{ join_token: string | null }>(`/admin/clubs/${clubId}/join-link`)
      .then((res) => setToken(res.join_token))
      .catch(() => setToken(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clubId]);

  function showToast(message: string) {
    setToast(message);
    setTimeout(() => setToast(null), 2500);
  }

  async function generate() {
    const res = await api.post<{ join_token: string }>(
      `/admin/clubs/${clubId}/join-link`,
      {}
    );
    setToken(res.join_token);
  }

  async function revoke() {
    await api.del(`/admin/clubs/${clubId}/join-link`);
    setToken(null);
  }

  function copyLink(joinUrl: string) {
    navigator.clipboard
      .writeText(joinUrl)
      .then(() => showToast("Link copied"))
      .catch(() => showToast("Couldn't copy link"));
  }

  const joinUrl = token ? `${window.location.origin}/register?join=${token}` : null;

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-stone-50 p-2">
      <span className="text-sm font-medium text-stone-600">Join link</span>
      <p className="text-sm text-stone-600">
        Share this link to let people register directly as an athlete
        assigned to this club.
      </p>
      {token === undefined ? (
        <Spinner />
      ) : joinUrl ? (
        <>
          <div className="flex gap-2">
            <input
              readOnly
              value={joinUrl}
              onFocus={(e) => e.target.select()}
              className="min-h-[44px] flex-1 rounded-xl border border-stone-300 bg-white px-3 text-sm"
            />
            <button
              type="button"
              onClick={() => copyLink(joinUrl)}
              className="min-h-[44px] rounded-xl border border-stone-300 px-3 text-sm font-medium"
            >
              Copy
            </button>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={generate}
              className="min-h-[44px] flex-1 rounded-xl border border-stone-300 text-sm font-medium"
            >
              Regenerate
            </button>
            <button
              type="button"
              onClick={revoke}
              className="min-h-[44px] flex-1 rounded-xl border border-red-200 text-sm font-medium text-red-700"
            >
              Revoke
            </button>
          </div>
        </>
      ) : (
        <button
          type="button"
          onClick={generate}
          className="min-h-[44px] rounded-xl border border-stone-300 text-sm font-medium"
        >
          Generate join link
        </button>
      )}
      {toast && <Toast message={toast} />}
    </div>
  );
}

function PendingMembers({ clubId }: { clubId: number }) {
  const api = useApi();
  const [pending, setPending] = useState<PendingMember[] | null>(null);

  useEffect(() => {
    setPending(null);
    api
      .get<{ pendingMembers: PendingMember[] }>(
        `/admin/clubs/${clubId}/pending-members`
      )
      .then((res) => setPending(res.pendingMembers))
      .catch(() => setPending([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clubId]);

  async function approve(userId: number) {
    await api.post(
      `/admin/clubs/${clubId}/pending-members/${userId}/approve`,
      {}
    );
    setPending((prev) => (prev ? prev.filter((p) => p.id !== userId) : prev));
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-stone-50 p-2">
      <span className="text-sm font-medium text-stone-600">
        Pending members{pending ? ` (${pending.length})` : ""}
      </span>
      {pending === null ? (
        <Spinner />
      ) : (
        <div className="flex flex-col gap-1">
          {pending.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between gap-2 rounded-xl border border-stone-200 px-3 py-2"
            >
              <div className="flex flex-col">
                <span className="font-medium">
                  {p.first_name || p.last_name
                    ? `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim()
                    : p.email}
                </span>
                <span className="text-sm text-stone-600">
                  {[p.wants_athlete && "athlete", p.wants_coach && "coach"]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </div>
              <button
                type="button"
                onClick={() => approve(p.id)}
                className="min-h-[44px] rounded-full bg-red-600 px-3 text-sm font-medium text-white"
              >
                Approve
              </button>
            </div>
          ))}
          {pending.length === 0 && (
            <p className="px-1 py-2 text-sm text-stone-600">
              No pending requests.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function AssociationPicker({
  selectedId,
  options,
  onSelect,
}: {
  selectedId: number | null;
  options: Association[];
  onSelect: (id: number | null) => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const results = options.filter((o) => o.name.toLowerCase().includes(q));

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-stone-50 p-2">
      <span className="text-sm font-medium text-stone-600">Association</span>
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search associations..."
        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
      />
      <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
        {results.map((o) => {
          const selected = selectedId === o.id;
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => onSelect(selected ? null : o.id)}
              className={`flex min-h-[44px] items-center justify-between rounded-xl border px-3 text-left ${
                selected
                  ? "border-green-200 bg-green-50 text-green-800"
                  : "border-stone-200"
              }`}
            >
              <span>{o.name}</span>
              <span className="text-sm">
                {selected ? "✓ Selected" : "Select"}
              </span>
            </button>
          );
        })}
        {results.length === 0 && (
          <p className="px-1 py-2 text-sm text-stone-600">No matches.</p>
        )}
      </div>
    </div>
  );
}

function MemberEditor({
  label,
  ids,
  options,
  onAdd,
  onRemove,
  adminIds,
  onToggleAdmin,
}: {
  label: string;
  ids: number[];
  options: Person[];
  onAdd: (value: string) => void;
  onRemove: (id: number) => void;
  adminIds?: number[];
  onToggleAdmin?: (id: number, nextIsAdmin: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const results = options.filter((o) =>
    `${o.first_name} ${o.last_name}`.toLowerCase().includes(q)
  );

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-stone-50 p-2">
      <span className="text-sm font-medium text-stone-600">
        {label} ({ids.length})
      </span>
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={`Search ${label.toLowerCase()}...`}
        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
      />
      <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
        {results.map((o) => {
          const added = ids.includes(o.id);
          const isRowAdmin = adminIds?.includes(o.id) ?? false;
          return (
            <div
              key={o.id}
              className={`flex items-center gap-1 rounded-xl border px-3 ${
                added
                  ? "border-green-200 bg-green-50 text-green-800"
                  : "border-stone-200"
              }`}
            >
              <button
                type="button"
                onClick={() => (added ? onRemove(o.id) : onAdd(String(o.id)))}
                className="flex min-h-[44px] flex-1 items-center justify-between text-left"
              >
                <span>
                  {o.first_name} {o.last_name}
                </span>
                <span className="text-sm">{added ? "✓ Added" : "+ Add"}</span>
              </button>
              {added && onToggleAdmin && (
                <button
                  type="button"
                  onClick={() => onToggleAdmin(o.id, !isRowAdmin)}
                  title={isRowAdmin ? "Remove admin" : "Make admin"}
                  className={`flex min-h-[44px] min-w-[44px] items-center justify-center text-lg ${
                    isRowAdmin ? "text-amber-800" : "text-stone-600"
                  }`}
                >
                  {isRowAdmin ? "★" : "☆"}
                </button>
              )}
            </div>
          );
        })}
        {results.length === 0 && (
          <p className="px-1 py-2 text-sm text-stone-600">No matches.</p>
        )}
      </div>
    </div>
  );
}

interface CollectionItem {
  id: number;
  name: string;
  athlete_ids: number[];
}

function ClubCollectionSection({
  clubId,
  kind,
  label,
  singular,
  athletes,
}: {
  clubId: number;
  kind: "squads" | "groups";
  label: string;
  singular: string;
  athletes: Person[];
}) {
  const api = useApi();
  const [items, setItems] = useState<CollectionItem[] | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");

  useEffect(() => {
    setItems(null);
    setExpandedId(null);
    setAdding(false);
    setNewName("");
    api
      .get<Record<string, CollectionItem[]>>(`/admin/clubs/${clubId}/${kind}`)
      .then((res) => setItems(res[kind]))
      .catch(() => setItems([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clubId, kind]);

  async function create() {
    if (!newName.trim()) return;
    const res = await api.post<Record<string, CollectionItem>>(
      `/admin/clubs/${clubId}/${kind}`,
      { name: newName }
    );
    const created = Object.values(res)[0];
    setItems((prev) => (prev ? [...prev, created] : [created]));
    setNewName("");
    setAdding(false);
  }

  async function rename(id: number, name: string) {
    await api.patch(`/admin/clubs/${clubId}/${kind}/${id}`, { name });
    setItems((prev) =>
      prev ? prev.map((i) => (i.id === id ? { ...i, name } : i)) : prev
    );
  }

  async function remove(id: number) {
    await api.del(`/admin/clubs/${clubId}/${kind}/${id}`);
    setItems((prev) => (prev ? prev.filter((i) => i.id !== id) : prev));
    setExpandedId((prev) => (prev === id ? null : prev));
  }

  async function setMembers(id: number, athleteIds: number[]) {
    await api.put(`/admin/clubs/${clubId}/${kind}/${id}/athletes`, {
      athleteIds,
    });
    setItems((prev) =>
      prev
        ? prev.map((i) => (i.id === id ? { ...i, athlete_ids: athleteIds } : i))
        : prev
    );
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-stone-50 p-2">
      <span className="text-sm font-medium text-stone-600">
        {label} ({items?.length ?? 0})
      </span>
      {items === null ? (
        <Spinner />
      ) : (
        <div className="flex flex-col gap-1">
          {items.map((item) => {
            const expanded = expandedId === item.id;
            return (
              <div
                key={item.id}
                className="rounded-xl border border-stone-200 bg-white"
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : item.id)}
                  className="flex min-h-[44px] w-full items-center justify-between px-3 text-left font-medium"
                >
                  <span>{item.name}</span>
                  <span className="text-sm text-stone-600">
                    {item.athlete_ids.length} {expanded ? "▲" : "▼"}
                  </span>
                </button>
                {expanded && (
                  <div className="flex flex-col gap-3 border-t border-stone-100 p-3">
                    <Field label="Name">
                      <input
                        defaultValue={item.name}
                        onBlur={(e) => {
                          if (
                            e.target.value.trim() &&
                            e.target.value !== item.name
                          ) {
                            rename(item.id, e.target.value);
                          }
                        }}
                        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
                      />
                    </Field>
                    <MemberEditor
                      label="Athletes"
                      ids={item.athlete_ids}
                      options={athletes}
                      onAdd={(value) =>
                        setMembers(item.id, [...item.athlete_ids, Number(value)])
                      }
                      onRemove={(id) =>
                        setMembers(
                          item.id,
                          item.athlete_ids.filter((a) => a !== id)
                        )
                      }
                    />
                    <DeleteButton
                      onClick={() => remove(item.id)}
                      itemLabel={item.name}
                    />
                  </div>
                )}
              </div>
            );
          })}
          {items.length === 0 && !adding && (
            <p className="px-1 py-2 text-sm text-stone-600">
              No {label.toLowerCase()} yet.
            </p>
          )}
          {adding ? (
            <div className="flex gap-2 p-1">
              <input
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={`New ${singular} name`}
                className="min-h-[44px] flex-1 rounded-xl border border-stone-300 px-3"
              />
              <button
                type="button"
                onClick={create}
                className="min-h-[44px] rounded-xl bg-red-600 px-3 text-sm font-medium text-white"
              >
                Add
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="min-h-[44px] rounded-xl border border-dashed border-stone-300 text-sm font-medium text-stone-600"
            >
              + Add {singular}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

interface Venue {
  id: number;
  club_id: number | null;
  name: string;
  address: string | null;
  notes: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
}

interface ClubGrade {
  id: number;
  club_id: number;
  kind: string;
  rank_order: number;
  name: string;
  belt_color: string;
}

const EMPTY_GRADE_FORM = {
  name: "",
  kind: "kyu",
  rank_order: 1,
  belt_color: "white",
};

function ClubGradesSection({ clubId }: { clubId: number }) {
  const api = useApi();
  const [grades, setGrades] = useState<ClubGrade[] | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [newGrade, setNewGrade] = useState(EMPTY_GRADE_FORM);

  useEffect(() => {
    setGrades(null);
    setExpandedId(null);
    setAdding(false);
    setNewGrade(EMPTY_GRADE_FORM);
    api
      .get<{ grades: ClubGrade[] }>(`/admin/clubs/${clubId}/grades`)
      .then((res) => setGrades(res.grades))
      .catch(() => setGrades([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clubId]);

  async function create() {
    if (!newGrade.name.trim()) return;
    const { grade } = await api.post<{ grade: ClubGrade }>(
      `/admin/clubs/${clubId}/grades`,
      newGrade
    );
    setGrades((prev) => (prev ? [...prev, grade] : [grade]));
    setNewGrade(EMPTY_GRADE_FORM);
    setAdding(false);
  }

  async function update(id: number, patch: Record<string, unknown>) {
    const { grade } = await api.patch<{ grade: ClubGrade }>(
      `/admin/clubs/${clubId}/grades/${id}`,
      patch
    );
    setGrades((prev) =>
      prev ? prev.map((g) => (g.id === id ? grade : g)) : prev
    );
  }

  async function remove(id: number) {
    await api.del(`/admin/clubs/${clubId}/grades/${id}`);
    setGrades((prev) => (prev ? prev.filter((g) => g.id !== id) : prev));
    setExpandedId((prev) => (prev === id ? null : prev));
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-stone-50 p-2">
      <span className="text-sm font-medium text-stone-600">
        Grades ({grades?.length ?? 0})
      </span>
      <p className="px-1 text-sm text-stone-600">
        Overrides the standard grade list for this club's athletes. Leave
        empty to use the standard list.
      </p>
      {grades === null ? (
        <Spinner />
      ) : (
        <div className="flex flex-col gap-1">
          {[...grades]
            .sort((a, b) => a.rank_order - b.rank_order)
            .map((g) => {
              const expanded = expandedId === g.id;
              return (
                <div
                  key={g.id}
                  className="rounded-xl border border-stone-200 bg-white"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedId(expanded ? null : g.id)}
                    className="flex min-h-[44px] w-full items-center justify-between px-3 text-left font-medium"
                  >
                    <span className="flex items-center gap-2">
                      <BeltSwatch color={g.belt_color} />
                      {g.name}
                    </span>
                    <span className="text-sm text-stone-600">
                      {expanded ? "▲" : "▼"}
                    </span>
                  </button>
                  {expanded && (
                    <div className="flex flex-col gap-3 border-t border-stone-100 p-3">
                      <Field label="Name">
                        <input
                          defaultValue={g.name}
                          onBlur={(e) => {
                            if (
                              e.target.value.trim() &&
                              e.target.value !== g.name
                            ) {
                              update(g.id, { name: e.target.value });
                            }
                          }}
                          className="min-h-[44px] rounded-xl border border-stone-300 px-3"
                        />
                      </Field>
                      <Field label="Kind">
                        <select
                          value={g.kind}
                          onChange={(e) =>
                            update(g.id, { kind: e.target.value })
                          }
                          className="min-h-[44px] rounded-xl border border-stone-300 px-3"
                        >
                          <option value="kyu">Kyu</option>
                          <option value="dan">Dan</option>
                        </select>
                      </Field>
                      <Field label="Rank order">
                        <input
                          type="number"
                          defaultValue={g.rank_order}
                          onBlur={(e) => {
                            const value = Number(e.target.value);
                            if (Number.isInteger(value) && value !== g.rank_order) {
                              update(g.id, { rank_order: value });
                            }
                          }}
                          className="min-h-[44px] rounded-xl border border-stone-300 px-3"
                        />
                      </Field>
                      <Field label="Belt color">
                        <select
                          value={g.belt_color}
                          onChange={(e) =>
                            update(g.id, { belt_color: e.target.value })
                          }
                          className="min-h-[44px] rounded-xl border border-stone-300 px-3"
                        >
                          {BELT_COLOR_OPTIONS.map((c) => (
                            <option key={c.value} value={c.value}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <DeleteButton onClick={() => remove(g.id)} itemLabel={g.name} />
                    </div>
                  )}
                </div>
              );
            })}
          {grades.length === 0 && !adding && (
            <p className="px-1 py-2 text-sm text-stone-600">
              No club-specific grades - using the standard list.
            </p>
          )}
          {adding ? (
            <div className="flex flex-col gap-3 rounded-xl border border-stone-200 bg-white p-3">
              <Field label="Name">
                <input
                  autoFocus
                  value={newGrade.name}
                  onChange={(e) =>
                    setNewGrade({ ...newGrade, name: e.target.value })
                  }
                  className="min-h-[44px] rounded-xl border border-stone-300 px-3"
                />
              </Field>
              <Field label="Kind">
                <select
                  value={newGrade.kind}
                  onChange={(e) =>
                    setNewGrade({ ...newGrade, kind: e.target.value })
                  }
                  className="min-h-[44px] rounded-xl border border-stone-300 px-3"
                >
                  <option value="kyu">Kyu</option>
                  <option value="dan">Dan</option>
                </select>
              </Field>
              <Field label="Rank order">
                <input
                  type="number"
                  value={newGrade.rank_order}
                  onChange={(e) =>
                    setNewGrade({
                      ...newGrade,
                      rank_order: Number(e.target.value) || 1,
                    })
                  }
                  className="min-h-[44px] rounded-xl border border-stone-300 px-3"
                />
              </Field>
              <Field label="Belt color">
                <select
                  value={newGrade.belt_color}
                  onChange={(e) =>
                    setNewGrade({ ...newGrade, belt_color: e.target.value })
                  }
                  className="min-h-[44px] rounded-xl border border-stone-300 px-3"
                >
                  {BELT_COLOR_OPTIONS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setAdding(false)}
                  className="min-h-[44px] flex-1 rounded-xl border border-stone-300 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={create}
                  className="min-h-[44px] flex-1 rounded-full bg-red-600 font-medium text-white"
                >
                  Add
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="min-h-[44px] rounded-xl border border-dashed border-stone-300 text-sm font-medium text-stone-600"
            >
              + Add club grade
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function ClubVenuesSection({ clubId }: { clubId: number }) {
  const api = useApi();
  const [venues, setVenues] = useState<Venue[] | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");

  useEffect(() => {
    setVenues(null);
    setExpandedId(null);
    setAdding(false);
    setNewName("");
    api
      .get<{ venues: Venue[] }>(`/admin/clubs/${clubId}/venues`)
      .then((res) => setVenues(res.venues))
      .catch(() => setVenues([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clubId]);

  async function create() {
    if (!newName.trim()) return;
    const { venue } = await api.post<{ venue: Venue }>(
      `/admin/clubs/${clubId}/venues`,
      { name: newName }
    );
    setVenues((prev) => (prev ? [...prev, venue] : [venue]));
    setNewName("");
    setAdding(false);
  }

  async function update(id: number, patch: Record<string, unknown>) {
    const { venue } = await api.patch<{ venue: Venue }>(
      `/admin/clubs/${clubId}/venues/${id}`,
      patch
    );
    setVenues((prev) =>
      prev ? prev.map((v) => (v.id === id ? venue : v)) : prev
    );
  }

  async function remove(id: number) {
    await api.del(`/admin/clubs/${clubId}/venues/${id}`);
    setVenues((prev) => (prev ? prev.filter((v) => v.id !== id) : prev));
    setExpandedId((prev) => (prev === id ? null : prev));
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-stone-50 p-2">
      <span className="text-sm font-medium text-stone-600">
        Venues ({venues?.length ?? 0})
      </span>
      {venues === null ? (
        <Spinner />
      ) : (
        <div className="flex flex-col gap-1">
          {venues.map((v) => {
            const expanded = expandedId === v.id;
            return (
              <div
                key={v.id}
                className="rounded-xl border border-stone-200 bg-white"
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : v.id)}
                  className="flex min-h-[44px] w-full items-center justify-between px-3 text-left font-medium"
                >
                  <span>{v.name}</span>
                  <span className="text-sm text-stone-600">
                    {expanded ? "▲" : "▼"}
                  </span>
                </button>
                {expanded && (
                  <div className="flex flex-col gap-3 border-t border-stone-100 p-3">
                    <Field label="Name">
                      <input
                        defaultValue={v.name}
                        onBlur={(e) => {
                          if (
                            e.target.value.trim() &&
                            e.target.value !== v.name
                          ) {
                            update(v.id, { name: e.target.value });
                          }
                        }}
                        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
                      />
                    </Field>
                    <AddressField
                      label="Address"
                      value={v.address ?? ""}
                      onChange={(address) => update(v.id, { address })}
                    />
                    <Field label="Notes">
                      <input
                        defaultValue={v.notes ?? ""}
                        onBlur={(e) => {
                          if (e.target.value !== (v.notes ?? "")) {
                            update(v.id, { notes: e.target.value });
                          }
                        }}
                        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
                      />
                    </Field>
                    <Field label="Contact name">
                      <input
                        defaultValue={v.contact_name ?? ""}
                        onBlur={(e) => {
                          if (e.target.value !== (v.contact_name ?? "")) {
                            update(v.id, { contact_name: e.target.value });
                          }
                        }}
                        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
                      />
                    </Field>
                    <Field label="Contact phone">
                      <input
                        type="tel"
                        defaultValue={v.contact_phone ?? ""}
                        onBlur={(e) => {
                          if (e.target.value !== (v.contact_phone ?? "")) {
                            update(v.id, { contact_phone: e.target.value });
                          }
                        }}
                        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
                      />
                    </Field>
                    <Field label="Contact email">
                      <input
                        type="email"
                        defaultValue={v.contact_email ?? ""}
                        onBlur={(e) => {
                          if (e.target.value !== (v.contact_email ?? "")) {
                            update(v.id, { contact_email: e.target.value });
                          }
                        }}
                        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
                      />
                    </Field>
                    <DeleteButton onClick={() => remove(v.id)} itemLabel={v.name} />
                  </div>
                )}
              </div>
            );
          })}
          {venues.length === 0 && !adding && (
            <p className="px-1 py-2 text-sm text-stone-600">No venues yet.</p>
          )}
          {adding ? (
            <div className="flex gap-2 p-1">
              <input
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="New venue name"
                className="min-h-[44px] flex-1 rounded-xl border border-stone-300 px-3"
              />
              <button
                type="button"
                onClick={create}
                className="min-h-[44px] rounded-xl bg-red-600 px-3 text-sm font-medium text-white"
              >
                Add
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="min-h-[44px] rounded-xl border border-dashed border-stone-300 text-sm font-medium text-stone-600"
            >
              + Add venue
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function StylePicker({
  ids,
  options,
  onAdd,
  onRemove,
}: {
  ids: number[];
  options: KarateStyle[];
  onAdd: (id: number) => void;
  onRemove: (id: number) => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const results = options.filter((o) => o.name.toLowerCase().includes(q));

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-stone-50 p-2">
      <span className="text-sm font-medium text-stone-600">
        Styles ({ids.length})
      </span>
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search styles..."
        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
      />
      <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
        {results.map((o) => {
          const added = ids.includes(o.id);
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => (added ? onRemove(o.id) : onAdd(o.id))}
              className={`flex min-h-[44px] items-center justify-between rounded-xl border px-3 text-left ${
                added
                  ? "border-green-200 bg-green-50 text-green-800"
                  : "border-stone-200"
              }`}
            >
              <span>{o.name}</span>
              <span className="text-sm">{added ? "✓ Added" : "+ Add"}</span>
            </button>
          );
        })}
        {results.length === 0 && (
          <p className="px-1 py-2 text-sm text-stone-600">No matches.</p>
        )}
      </div>
    </div>
  );
}
