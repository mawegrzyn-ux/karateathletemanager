import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useApi } from "../../hooks/useApi";
import { useAuth } from "../../context/AuthContext";
import {
  AddToggle,
  ExpandingRow,
  FormSection,
  Rows,
  SectionButton,
  useRows,
} from "../../components/FormSection";
import { ListStatus } from "../../components/ListStatus";
import { Picker } from "../../components/Picker";
import { ShareLink, useSharedToken } from "../../components/ShareLink";
import {
  Drawer,
  AddButton,
  DeleteButton,
  Field,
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

interface Approved {
  athlete_id: number | null;
  coach_id: number | null;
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
    id: number
  ) {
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

  // Someone let in from the form is a member right away: saving the members
  // sends the whole list, and would throw them out again.
  function letIn(clubId: number, person: Approved) {
    setMemberships((prev) => {
      const current = prev[clubId];
      if (!current) return prev;
      const add = (ids: number[], id: number | null) =>
        id === null || ids.includes(id) ? ids : [...ids, id];
      return {
        ...prev,
        [clubId]: {
          ...current,
          athleteIds: add(current.athleteIds, person.athlete_id),
          coachIds: add(current.coachIds, person.coach_id),
        },
      };
    });
    load(); // for their name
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
  const isClubAdmin =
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
          <Picker
            single
            label="Association"
            what="associations"
            options={associations}
            picked={form.association_id ? [Number(form.association_id)] : []}
            onPick={(id, wasPicked) =>
              setForm({ ...form, association_id: wasPicked ? "" : String(id) })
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
            {isClubAdmin && (
              <PendingMembers
                clubId={editing.id}
                onApproved={(person) => letIn(editing.id, person)}
              />
            )}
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
            <Picker
              single
              label="Association"
              what="associations"
              options={associations}
              picked={editing.association_id ? [editing.association_id] : []}
              onPick={(id, wasPicked) =>
                updateClub(editing.id, { association_id: wasPicked ? null : id })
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

            <Picker
              label="Styles"
              options={styles}
              picked={clubStyleIds[editing.id] ?? []}
              onPick={(id, wasPicked) =>
                wasPicked
                  ? removeClubStyle(editing.id, id)
                  : addClubStyle(editing.id, id)
              }
            />

            <FormSection title="Members">
              <div className="flex flex-col gap-4">
                <MemberEditor
                  label="Athletes"
                  ids={editingMembership.athleteIds}
                  options={allAthletes}
                  onAdd={(id) => addMember(editing.id, "athlete", id)}
                  onRemove={(id) => removeMember(editing.id, "athlete", id)}
                />
                <MemberEditor
                  label="Coaches"
                  ids={editingMembership.coachIds}
                  options={allCoaches}
                  onAdd={(id) => addMember(editing.id, "coach", id)}
                  onRemove={(id) => removeMember(editing.id, "coach", id)}
                  adminIds={editingMembership.coachAdminIds}
                  onToggleAdmin={
                    isAdmin
                      ? (id, nextIsAdmin) =>
                          toggleCoachAdmin(editing.id, id, nextIsAdmin)
                      : undefined
                  }
                />
              </div>
            </FormSection>
            {isClubAdmin && <JoinLink clubId={editing.id} />}

            <ClubCollectionSection
              clubId={editing.id}
              kind="squads"
              title="Squads"
              singular="squad"
              athletes={allAthletes}
            />
            <ClubCollectionSection
              clubId={editing.id}
              kind="groups"
              title="Groups"
              singular="group"
              athletes={allAthletes}
            />
            <ClubVenuesSection clubId={editing.id} />
            <ClubGradesSection clubId={editing.id} />

            <FormSection
              title="Athletes' menu"
              action={
                editing.forced_nav_tabs ? (
                  <SectionButton
                    onClick={() =>
                      updateClub(editing.id, { forced_nav_tabs: null })
                    }
                  >
                    Let them choose
                  </SectionButton>
                ) : (
                  <SectionButton
                    onClick={() =>
                      updateClub(editing.id, {
                        forced_nav_tabs: resolveNavTabKeys(
                          { role: "athlete", is_admin: false },
                          null
                        ),
                      })
                    }
                  >
                    Set for all
                  </SectionButton>
                )
              }
            >
              {editing.forced_nav_tabs ? (
                <NavTabsEditor
                  ctx={{ role: "athlete", is_admin: false }}
                  value={editing.forced_nav_tabs}
                  onChange={(next) =>
                    updateClub(editing.id, { forced_nav_tabs: next })
                  }
                />
              ) : (
                <p className="text-sm text-stone-600">
                  Each athlete chooses their own tabs.
                </p>
              )}
            </FormSection>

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
  const link = useSharedToken(`/admin/clubs/${clubId}/join-link`, "join_token");
  if (link.refused) return null;

  return (
    <FormSection
      title="Join link"
      loading={link.loading}
      failed={link.failed}
      onRetry={link.reload}
      action={
        !link.token && (
          <SectionButton onClick={link.generate}>Generate link</SectionButton>
        )
      }
    >
      <p className="text-sm text-stone-600">
        Anyone with this link can sign up as an athlete here. You approve them
        first.
      </p>
      {link.token && (
        <ShareLink
          url={`${window.location.origin}/register?join=${link.token}`}
          onRegenerate={link.generate}
          onRevoke={link.revoke}
        />
      )}
    </FormSection>
  );
}

// Who is waiting to be let in. Nobody most of the time, and then there's
// nothing here at all.
function PendingMembers({
  clubId,
  onApproved,
}: {
  clubId: number;
  onApproved: (person: Approved) => void;
}) {
  const api = useApi();
  const { rows, setRows, failed, refused, retry } = useRows<PendingMember>(
    `/admin/clubs/${clubId}/pending-members`,
    "pendingMembers"
  );

  async function approve(userId: number) {
    const { user } = await api.post<{ user: Approved }>(
      `/admin/clubs/${clubId}/pending-members/${userId}/approve`,
      {}
    );
    setRows((prev) => (prev ? prev.filter((p) => p.id !== userId) : prev));
    onApproved(user);
  }

  if (refused || (!failed && !rows?.length)) return null;

  return (
    <FormSection
      title="Pending members"
      count={rows?.length}
      failed={failed}
      onRetry={retry}
    >
      <Rows>
        {rows?.map((p) => (
          <div key={p.id} className="flex items-center justify-between gap-3 py-2">
            <div className="flex min-w-0 flex-col">
              <span className="break-words font-medium">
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
              className="min-h-[44px] shrink-0 rounded-full bg-red-600 px-4 text-sm font-medium text-white"
            >
              Approve
            </button>
          </div>
        ))}
      </Rows>
    </FormSection>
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
  onAdd: (id: number) => void;
  onRemove: (id: number) => void;
  adminIds?: number[];
  onToggleAdmin?: (id: number, nextIsAdmin: boolean) => void;
}) {
  const isAdmin = (id: number) => adminIds?.includes(id) ?? false;
  return (
    <Picker
      label={label}
      options={options.map((o) => ({
        id: o.id,
        name: `${o.first_name} ${o.last_name}`.trim() || "No name",
        mark: isAdmin(o.id) ? " ★" : "",
      }))}
      picked={ids}
      onPick={(id, wasPicked) => (wasPicked ? onRemove(id) : onAdd(id))}
      beside={
        onToggleAdmin &&
        ((id) => (
          <button
            type="button"
            onClick={() => onToggleAdmin(id, !isAdmin(id))}
            title={isAdmin(id) ? "Remove admin" : "Make admin"}
            className={`flex min-h-[44px] min-w-[44px] items-center justify-center text-lg ${
              isAdmin(id) ? "text-amber-800" : "text-stone-600"
            }`}
          >
            {isAdmin(id) ? "★" : "☆"}
          </button>
        ))
      }
    />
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
  title,
  singular,
  athletes,
}: {
  clubId: number;
  kind: "squads" | "groups";
  title: string;
  singular: string;
  athletes: Person[];
}) {
  const api = useApi();
  const {
    rows: items,
    setRows: setItems,
    failed,
    refused,
    retry,
  } = useRows<CollectionItem>(`/admin/clubs/${clubId}/${kind}`, kind);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");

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

  if (refused) return null;

  return (
    <FormSection
      title={title}
      count={items?.length}
      loading={items === null}
      failed={failed}
      onRetry={retry}
      action={<AddToggle name={`Add ${singular}`} open={adding} onChange={setAdding} />}
    >
      {adding && (
        <NameForm
          placeholder={`New ${singular} name`}
          value={newName}
          onChange={setNewName}
          onAdd={create}
        />
      )}
      <Rows>
        {items?.map((item) => (
          <ExpandingRow
            key={item.id}
            open={expandedId === item.id}
            onToggle={() =>
              setExpandedId(expandedId === item.id ? null : item.id)
            }
            face={
              <>
                <span className="font-medium">{item.name}</span>
                <span className="text-stone-600">{item.athlete_ids.length}</span>
              </>
            }
          >
            <Field label="Name">
              <input
                defaultValue={item.name}
                onBlur={(e) => {
                  if (e.target.value.trim() && e.target.value !== item.name) {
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
              onAdd={(id) => setMembers(item.id, [...item.athlete_ids, id])}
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
          </ExpandingRow>
        ))}
      </Rows>
    </FormSection>
  );
}

// The blank form of something that starts with only a name.
function NameForm({
  placeholder,
  value,
  onChange,
  onAdd,
}: {
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onAdd: () => void;
}) {
  return (
    <div className="flex gap-2">
      <input
        autoFocus
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-stone-300 px-3"
      />
      <button
        type="button"
        onClick={onAdd}
        className="min-h-[44px] rounded-full bg-red-600 px-5 font-medium text-white"
      >
        Add
      </button>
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
  const {
    rows: grades,
    setRows: setGrades,
    failed,
    refused,
    retry,
  } = useRows<ClubGrade>(`/admin/clubs/${clubId}/grades`, "grades");
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [newGrade, setNewGrade] = useState(EMPTY_GRADE_FORM);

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

  if (refused) return null;

  return (
    <FormSection
      title="Grades"
      count={grades?.length}
      loading={grades === null}
      failed={failed}
      onRetry={retry}
      action={<AddToggle name="Add club grade" open={adding} onChange={setAdding} />}
    >
      <p className="text-sm text-stone-600">
        {grades?.length
          ? "This club's athletes use these instead of the standard list."
          : "This club uses the standard list. Add a grade to give it its own."}
      </p>
      {adding && (
        <div className="flex flex-col gap-4 pb-2">
          <Field label="Name">
            <input
              autoFocus
              value={newGrade.name}
              onChange={(e) => setNewGrade({ ...newGrade, name: e.target.value })}
              className="min-h-[44px] rounded-xl border border-stone-300 px-3"
            />
          </Field>
          <GradeRankFields
            kind={newGrade.kind}
            belt={newGrade.belt_color}
            onChange={(patch) => setNewGrade({ ...newGrade, ...patch })}
            rank={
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
            }
          />
          <button
            type="button"
            onClick={create}
            className="min-h-[44px] rounded-full bg-red-600 font-medium text-white"
          >
            Add
          </button>
        </div>
      )}
      <Rows>
        {[...(grades ?? [])]
          .sort((a, b) => a.rank_order - b.rank_order)
          .map((g) => (
            <ExpandingRow
              key={g.id}
              open={expandedId === g.id}
              onToggle={() => setExpandedId(expandedId === g.id ? null : g.id)}
              face={
                <span className="flex items-center gap-2 font-medium">
                  <BeltSwatch color={g.belt_color} />
                  {g.name}
                </span>
              }
            >
              <Field label="Name">
                <input
                  defaultValue={g.name}
                  onBlur={(e) => {
                    if (e.target.value.trim() && e.target.value !== g.name) {
                      update(g.id, { name: e.target.value });
                    }
                  }}
                  className="min-h-[44px] rounded-xl border border-stone-300 px-3"
                />
              </Field>
              <GradeRankFields
                kind={g.kind}
                belt={g.belt_color}
                onChange={(patch) => update(g.id, patch)}
                rank={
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
                }
              />
              <DeleteButton onClick={() => remove(g.id)} itemLabel={g.name} />
            </ExpandingRow>
          ))}
      </Rows>
    </FormSection>
  );
}

function GradeRankFields({
  kind,
  belt,
  rank,
  onChange,
}: {
  kind: string;
  belt: string;
  // Typed, so it saves in its own way.
  rank: ReactNode;
  onChange: (patch: { kind?: string; belt_color?: string }) => void;
}) {
  return (
    <>
      <Field label="Kind">
        <select
          value={kind}
          onChange={(e) => onChange({ kind: e.target.value })}
          className="min-h-[44px] rounded-xl border border-stone-300 px-3"
        >
          <option value="kyu">Kyu</option>
          <option value="dan">Dan</option>
        </select>
      </Field>
      <Field label="Rank order">{rank}</Field>
      <Field label="Belt color">
        <select
          value={belt}
          onChange={(e) => onChange({ belt_color: e.target.value })}
          className="min-h-[44px] rounded-xl border border-stone-300 px-3"
        >
          {BELT_COLOR_OPTIONS.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </Field>
    </>
  );
}

function ClubVenuesSection({ clubId }: { clubId: number }) {
  const api = useApi();
  const {
    rows: venues,
    setRows: setVenues,
    failed,
    refused,
    retry,
  } = useRows<Venue>(`/admin/clubs/${clubId}/venues`, "venues");
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");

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

  if (refused) return null;

  return (
    <FormSection
      title="Venues"
      count={venues?.length}
      loading={venues === null}
      failed={failed}
      onRetry={retry}
      action={<AddToggle name="Add venue" open={adding} onChange={setAdding} />}
    >
      {adding && (
        <NameForm
          placeholder="New venue name"
          value={newName}
          onChange={setNewName}
          onAdd={create}
        />
      )}
      <Rows>
        {venues?.map((v) => (
          <ExpandingRow
            key={v.id}
            open={expandedId === v.id}
            onToggle={() => setExpandedId(expandedId === v.id ? null : v.id)}
            face={<span className="font-medium">{v.name}</span>}
          >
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
          </ExpandingRow>
        ))}
      </Rows>
    </FormSection>
  );
}
