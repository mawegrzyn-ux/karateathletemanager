import { useEffect, useState, type FormEvent } from "react";
import { useApi } from "../../hooks/useApi";
import { ListStatus } from "../../components/ListStatus";
import {
  Drawer,
  AddButton,
  DeleteButton,
  Field,
  AddressField,
} from "../../components/ui";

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

const EMPTY_FORM = {
  name: "",
  address: "",
  notes: "",
  contact_name: "",
  contact_phone: "",
  contact_email: "",
};

export default function Venues() {
  const api = useApi();
  const [venues, setVenues] = useState<Venue[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [drawer, setDrawer] = useState<"closed" | "create" | Venue>("closed");
  const [form, setForm] = useState(EMPTY_FORM);

  useEffect(() => {
    load();
  }, []);

  function load() {
    setFailed(false);
    api
      .get<{ venues: Venue[] }>("/admin/venues")
      .then((res) => setVenues(res.venues))
      .catch(() => setFailed(true));
  }

  function openCreate() {
    setForm(EMPTY_FORM);
    setDrawer("create");
  }

  async function createVenue(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) return;
    const { venue } = await api.post<{ venue: Venue }>("/admin/venues", form);
    setVenues((prev) => (prev ? [...prev, venue] : [venue]));
    setDrawer("closed");
  }

  async function updateVenue(id: number, patch: Record<string, unknown>) {
    const { venue } = await api.patch<{ venue: Venue }>(
      `/admin/venues/${id}`,
      patch
    );
    setVenues((prev) => (prev ? prev.map((v) => (v.id === id ? venue : v)) : prev));
    setDrawer((prev) =>
      prev !== "closed" && prev !== "create" && prev.id === id ? venue : prev
    );
  }

  async function deleteVenue(id: number) {
    await api.del(`/admin/venues/${id}`);
    setVenues((prev) => (prev ? prev.filter((v) => v.id !== id) : prev));
    setDrawer("closed");
  }

  const editing = drawer !== "closed" && drawer !== "create" ? drawer : null;
  const filtered = (venues ?? []).filter((v) =>
    v.name.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Venues</h1>
        <AddButton onClick={openCreate} />
      </div>

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search venues..."
        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
      />

      <div className="flex flex-col gap-2">
        <ListStatus
          what="venues"
          loading={!venues}
          failed={failed}
          onRetry={load}
          shown={filtered.length}
          query={query}
          onClear={() => setQuery("")}
          canAdd
        />
        {filtered.map((v) => (
          <button
            key={v.id}
            onClick={() => setDrawer(v)}
            aria-current={editing?.id === v.id}
            className="flex min-h-[44px] items-center rounded-2xl bg-white px-4 py-3 text-left font-medium shadow-card"
          >
            {v.name}
          </button>
        ))}
      </div>

      <Drawer
        open={drawer === "create"}
        onClose={() => setDrawer("closed")}
        title="New venue"
      >
        <form onSubmit={createVenue} className="flex flex-col gap-4">
          <Field label="Name">
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="min-h-[44px] rounded-xl border border-stone-300 px-3"
            />
          </Field>
          <AddressField
            label="Address"
            value={form.address}
            onChange={(address) => setForm({ ...form, address })}
          />
          <Field label="Notes">
            <input
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="min-h-[44px] rounded-xl border border-stone-300 px-3"
            />
          </Field>
          <Field label="Contact name">
            <input
              value={form.contact_name}
              onChange={(e) => setForm({ ...form, contact_name: e.target.value })}
              className="min-h-[44px] rounded-xl border border-stone-300 px-3"
            />
          </Field>
          <Field label="Contact phone">
            <input
              type="tel"
              value={form.contact_phone}
              onChange={(e) => setForm({ ...form, contact_phone: e.target.value })}
              className="min-h-[44px] rounded-xl border border-stone-300 px-3"
            />
          </Field>
          <Field label="Contact email">
            <input
              type="email"
              value={form.contact_email}
              onChange={(e) => setForm({ ...form, contact_email: e.target.value })}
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
        of={editing?.id}
        onClose={() => setDrawer("closed")}
        title={editing?.name ?? ""}
      >
        {editing && (
          <div className="flex flex-col gap-4">
            <Field label="Name">
              <input
                defaultValue={editing.name}
                onBlur={(e) => {
                  if (e.target.value !== editing.name) {
                    updateVenue(editing.id, { name: e.target.value });
                  }
                }}
                className="min-h-[44px] rounded-xl border border-stone-300 px-3"
              />
            </Field>
            <AddressField
              label="Address"
              value={editing.address ?? ""}
              onChange={(address) => updateVenue(editing.id, { address })}
            />
            <Field label="Notes">
              <input
                defaultValue={editing.notes ?? ""}
                onBlur={(e) => {
                  if (e.target.value !== (editing.notes ?? "")) {
                    updateVenue(editing.id, { notes: e.target.value });
                  }
                }}
                className="min-h-[44px] rounded-xl border border-stone-300 px-3"
              />
            </Field>
            <Field label="Contact name">
              <input
                defaultValue={editing.contact_name ?? ""}
                onBlur={(e) => {
                  if (e.target.value !== (editing.contact_name ?? "")) {
                    updateVenue(editing.id, { contact_name: e.target.value });
                  }
                }}
                className="min-h-[44px] rounded-xl border border-stone-300 px-3"
              />
            </Field>
            <Field label="Contact phone">
              <input
                type="tel"
                defaultValue={editing.contact_phone ?? ""}
                onBlur={(e) => {
                  if (e.target.value !== (editing.contact_phone ?? "")) {
                    updateVenue(editing.id, { contact_phone: e.target.value });
                  }
                }}
                className="min-h-[44px] rounded-xl border border-stone-300 px-3"
              />
            </Field>
            <Field label="Contact email">
              <input
                type="email"
                defaultValue={editing.contact_email ?? ""}
                onBlur={(e) => {
                  if (e.target.value !== (editing.contact_email ?? "")) {
                    updateVenue(editing.id, { contact_email: e.target.value });
                  }
                }}
                className="min-h-[44px] rounded-xl border border-stone-300 px-3"
              />
            </Field>
            <DeleteButton
              onClick={() => deleteVenue(editing.id)}
              itemLabel={editing.name}
            />
          </div>
        )}
      </Drawer>
    </div>
  );
}
