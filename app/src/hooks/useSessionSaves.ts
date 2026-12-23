import { useRef, type Dispatch, type SetStateAction } from "react";
import { ApiError, useApi } from "./useApi";
import type {
  TrainingModule,
  TrainingModuleItem,
} from "../components/TrainingModuleView";

export type ItemFields = Omit<TrainingModuleItem, "id" | "position">;

interface Changes {
  values: Record<string, unknown>;
  unsent: Set<string>;
}

// Saves changes to training sessions as they are made: a field of a session,
// or what changed about one exercise, and nothing else. So a coach never
// undoes what somebody else did to the rest of it, and changes don't have to
// wait for each other.
//
// `setModules` gets each change at once. The page keeps this, and not the
// editor: that can be closed and opened again while something is on its way.
//
// An exercise that is added gets an id below zero, which it keeps until the
// page loads its sessions again. The server knows it by a name made from that
// (itemId, below), so there is no need to wait until it has arrived.
export function useSessionSaves(
  setModules: Dispatch<SetStateAction<TrainingModule[] | null>>,
  onError: (err: unknown) => void
) {
  const api = useApi();
  // What the coach has changed each session and exercise to, by its path, and
  // which of those fields the server doesn't have yet.
  const changes = useRef(new Map<string, Changes>());
  // The last request about each path. It's the one to send again if any of them
  // didn't get through, as soon as something else does. Also when an earlier
  // one was still on its way: that may have arrived after it.
  const requests = useRef(new Map<string, () => Promise<unknown>>());
  const failed = useRef(new Set<string>());
  // The exercises added to each session that may not have arrived yet, in the
  // order they were added.
  const added = useRef(new Map<number, number[]>());

  function update(
    sessionId: number,
    change: (session: TrainingModule) => Partial<TrainingModule>
  ) {
    setModules((prev) =>
      prev
        ? prev.map((m) => (m.id === sessionId ? { ...m, ...change(m) } : m))
        : prev
    );
  }

  async function send(path: string, request: () => Promise<unknown>) {
    requests.current.set(path, request);
    failed.current.delete(path);
    try {
      await request();
    } catch (err) {
      onError(err);
      if (!isRefusal(err)) {
        failed.current.add(path);
        return;
      }
    }
    const last = requests.current.get(path)!;
    if (last !== request) send(path, last);
    for (const path of [...failed.current]) {
      send(path, requests.current.get(path)!);
    }
  }

  function noteChanges(path: string, fields: object) {
    const change = changes.current.get(path) ?? { values: {}, unsent: new Set() };
    changes.current.set(path, change);
    Object.assign(change.values, fields);
    Object.keys(fields).forEach((name) => change.unsent.add(name));
  }

  // Makes the request with what is unsent about `path`.
  async function sendChanges<T>(
    path: string,
    request: (fields: object) => Promise<T>
  ) {
    const change = changes.current.get(path);
    if (!change?.unsent.size) return; // went along with another, or is gone
    const { unsent } = change;
    const names = [...unsent];
    const sent = Object.fromEntries(names.map((n) => [n, change.values[n]]));
    unsent.clear();
    try {
      const answer = await request(sent);
      names
        .filter((name) => change.values[name] !== sent[name])
        .forEach((name) => unsent.add(name));
      return answer;
    } catch (err) {
      if (!isRefusal(err)) names.forEach((name) => unsent.add(name));
      throw err;
    }
  }

  function saveFields(sessionId: number, fields: Partial<TrainingModule>) {
    const path = sessionPath(sessionId);
    update(sessionId, () => fields);
    noteChanges(path, fields);
    send(path, async () => {
      const saved = await sendChanges(path, (fields) =>
        api.patch<{ module: TrainingModule }>(path, fields)
      );
      if (!saved) return;
      const { type_id, type_name, type_icon, type_icon_url, type_bg_color } =
        saved.module;
      update(sessionId, (m) =>
        m.type_id === type_id
          ? { type_name, type_icon, type_icon_url, type_bg_color }
          : {}
      );
    });
  }

  // Whichever request about the exercises gets there first adds the new ones,
  // all of them, so that they end up in the right order.
  async function withAdded(
    sessionId: number,
    request: (extra: { added?: ItemId[] }) => Promise<unknown>
  ) {
    const ids = added.current.get(sessionId) ?? [];
    try {
      await request(ids.length > 0 ? { added: ids.map(itemId) } : {});
      forgetAdded(sessionId, ids);
    } finally {
      // One that was removed in the meantime may have been added after that.
      ids
        .map((id) => itemPath(sessionId, id))
        .filter((path) => !changes.current.has(path))
        .forEach(sendRemoval);
    }
  }

  function forgetAdded(sessionId: number, ids: number[]) {
    const all = added.current.get(sessionId) ?? [];
    added.current.set(sessionId, all.filter((id) => !ids.includes(id)));
  }

  function addItem(sessionId: number, id: number, fields: ItemFields) {
    update(sessionId, ({ items }) => ({
      items: [...items, { id, position: items.length, ...fields }],
    }));
    added.current.set(sessionId, [...(added.current.get(sessionId) ?? []), id]);
    // Not what is still empty: this may arrive after what is filled in next.
    saveItem(
      sessionId,
      id,
      Object.fromEntries(Object.entries(fields).filter(([, value]) => value))
    );
  }

  function saveItem(sessionId: number, id: number, fields: Partial<ItemFields>) {
    const path = itemPath(sessionId, id);
    update(sessionId, ({ items }) => ({
      items: items.map((it) => (it.id === id ? { ...it, ...fields } : it)),
    }));
    noteChanges(path, fields);
    send(path, () =>
      sendChanges(path, (fields) =>
        withAdded(sessionId, (extra) => api.patch(path, { ...fields, ...extra }))
      )
    );
  }

  function removeItem(sessionId: number, id: number) {
    const path = itemPath(sessionId, id);
    update(sessionId, ({ items }) => ({
      items: items.filter((it) => it.id !== id),
    }));
    changes.current.delete(path);
    forgetAdded(sessionId, [id]);
    sendRemoval(path);
  }

  const sendRemoval = (path: string) => send(path, () => api.del(path));

  function orderItems(sessionId: number, ids: number[]) {
    const path = `${sessionPath(sessionId)}/item-order`;
    update(sessionId, ({ items }) => ({
      items: [...items].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)),
    }));
    send(path, () =>
      withAdded(sessionId, (extra) =>
        api.put(path, { item_ids: ids.map(itemId), ...extra })
      )
    );
  }

  return { saveFields, addItem, saveItem, removeItem, orderItems };
}

const sessionPath = (id: number) => `/training-modules/${id}`;
const itemPath = (sessionId: number, id: number) =>
  `${sessionPath(sessionId)}/items/${itemId(id)}`;

// "new-lq3x8k2f9a-1": never the same again, on this phone or another.
type ItemId = number | string;
const itemId = (id: number): ItemId => (id > 0 ? id : `${THIS_START}${id}`);
const THIS_START = `new-${Date.now().toString(36)}${Math.random()
  .toString(36)
  .slice(2)}`;

// The API has said no, and asking the same again won't help.
function isRefusal(err: unknown) {
  return err instanceof ApiError && err.status < 500;
}
