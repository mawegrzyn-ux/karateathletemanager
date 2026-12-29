import { useEffect, useState, type FormEvent } from "react";
import { useApi } from "../../hooks/useApi";
import { inkOn } from "../../components/Icon";
import { ListStatus } from "../../components/ListStatus";
import {
  Drawer,
  AddButton,
  DeleteButton,
  Field,
  MediaField,
  TypeIcon,
  Toast,
} from "../../components/ui";

interface TrainingModuleType {
  id: number;
  name: string;
  icon: string | null;
  icon_url: string | null;
  bg_color: string;
}

const EMPTY_FORM = { name: "", icon: "", icon_url: "", bg_color: "#78716c" };

export default function TrainingModuleTypes() {
  const api = useApi();
  const [types, setTypes] = useState<TrainingModuleType[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [drawer, setDrawer] = useState<"closed" | "create" | TrainingModuleType>(
    "closed"
  );
  const [form, setForm] = useState(EMPTY_FORM);
  const [toast, setToast] = useState<string | null>(null);

  function showToast(message: string) {
    setToast(message);
    setTimeout(() => setToast(null), 4000);
  }

  useEffect(() => {
    load();
  }, []);

  function load() {
    setFailed(false);
    api
      .get<{ types: TrainingModuleType[] }>("/training-module-types")
      .then((res) => setTypes(res.types))
      .catch(() => setFailed(true));
  }

  function openCreate() {
    setForm(EMPTY_FORM);
    setDrawer("create");
  }

  async function createType(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) return;
    const { type } = await api.post<{ type: TrainingModuleType }>(
      "/training-module-types",
      form
    );
    setTypes((prev) => (prev ? [...prev, type] : [type]));
    setDrawer("closed");
  }

  async function updateType(id: number, patch: Record<string, unknown>) {
    const { type } = await api.patch<{ type: TrainingModuleType }>(
      `/training-module-types/${id}`,
      patch
    );
    setTypes((prev) =>
      prev ? prev.map((t) => (t.id === id ? type : t)) : prev
    );
    setDrawer((prev) =>
      prev !== "closed" && prev !== "create" && prev.id === id ? type : prev
    );
  }

  async function deleteType(id: number) {
    await api.del(`/training-module-types/${id}`);
    setTypes((prev) => (prev ? prev.filter((t) => t.id !== id) : prev));
    setDrawer("closed");
  }

  const editing = drawer !== "closed" && drawer !== "create" ? drawer : null;
  const filtered = (types ?? []).filter((t) =>
    t.name.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Training labels</h1>
        <AddButton onClick={openCreate} />
      </div>

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search training labels..."
        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
      />

      <div className="flex flex-col gap-2">
        <ListStatus
          what="training labels"
          loading={!types}
          failed={failed}
          onRetry={load}
          shown={filtered.length}
          query={query}
          onClear={() => setQuery("")}
          canAdd
        />
        {filtered.map((t) => (
          <button
            key={t.id}
            onClick={() => setDrawer(t)}
            aria-current={editing?.id === t.id}
            className="flex min-h-[44px] items-center gap-3 rounded-2xl bg-white px-4 py-3 text-left shadow-card"
          >
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg"
              style={{ backgroundColor: t.bg_color, color: inkOn(t.bg_color) }}
            >
              <TypeIcon icon={t.icon} iconUrl={t.icon_url} size={20} />
            </span>
            <span className="font-medium">{t.name}</span>
          </button>
        ))}
      </div>

      <Drawer
        open={drawer === "create"}
        onClose={() => setDrawer("closed")}
        title="New training label"
      >
        <form onSubmit={createType} className="flex flex-col gap-4">
          <Field label="Name">
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="min-h-[44px] rounded-xl border border-stone-300 px-3"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Icon (optional)">
              <input
                value={form.icon}
                onChange={(e) => setForm({ ...form, icon: e.target.value })}
                maxLength={4}
                className="min-h-[44px] rounded-xl border border-stone-300 px-3 text-center text-xl"
              />
            </Field>
            <Field label="Colour">
              <input
                type="color"
                value={form.bg_color}
                onChange={(e) => setForm({ ...form, bg_color: e.target.value })}
                className="h-[44px] w-full rounded-xl border border-stone-300"
              />
            </Field>
          </div>
          <MediaField
            label="Custom icon image (optional - overrides the emoji above)"
            kind="image"
            value={form.icon_url}
            onChange={(url) => setForm({ ...form, icon_url: url })}
            onError={showToast}
          />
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
                    updateType(editing.id, { name: e.target.value });
                  }
                }}
                className="min-h-[44px] rounded-xl border border-stone-300 px-3"
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Icon (optional)">
                <input
                  key={editing.icon ?? ""}
                  defaultValue={editing.icon ?? ""}
                  onBlur={(e) => {
                    if (e.target.value !== (editing.icon ?? "")) {
                      updateType(editing.id, { icon: e.target.value });
                    }
                  }}
                  maxLength={4}
                  className="min-h-[44px] rounded-xl border border-stone-300 px-3 text-center text-xl"
                />
              </Field>
              <Field label="Colour">
                <input
                  type="color"
                  value={editing.bg_color}
                  onChange={(e) => updateType(editing.id, { bg_color: e.target.value })}
                  className="h-[44px] w-full rounded-xl border border-stone-300"
                />
              </Field>
            </div>
            <MediaField
              label="Custom icon image (optional - overrides the emoji above)"
              kind="image"
              value={editing.icon_url ?? ""}
              onChange={(url) => updateType(editing.id, { icon_url: url })}
              onError={showToast}
            />
            <DeleteButton
              onClick={() => deleteType(editing.id)}
              itemLabel={editing.name}
            />
          </div>
        )}
      </Drawer>

      {toast && <Toast message={toast} />}
    </div>
  );
}
