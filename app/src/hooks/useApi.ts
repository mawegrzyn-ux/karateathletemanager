export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

// Sent when the server refuses something. See AuthContext.tsx, which looks
// into whether the account is still who the app takes it for.
export const REFUSED_EVENT = "nk-refused";

// Who the screen is showing (personKey), kept up to date by AuthContext.tsx.
// Every request says so, and the API refuses it when the account has become
// someone else in the meantime (middleware/actingAs.js). Except for those
// under /auth/, which are how the app finds out.
let shownPerson = "";
export function setShownPerson(person: string) {
  shownPerson = person;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (shownPerson && !path.startsWith("/auth/")) {
    headers["X-Acting-As"] = shownPerson;
  }
  const res = await fetch(`/api${path}`, { headers, ...init });

  const body = await res.json().catch(() => undefined);

  if (!res.ok) {
    if (res.status === 403) window.dispatchEvent(new Event(REFUSED_EVENT));
    const message = body?.error?.message ?? res.statusText;
    throw new ApiError(message, res.status);
  }

  return body as T;
}

export function useApi() {
  return {
    get: <T>(path: string) => request<T>(path),
    post: <T>(path: string, data: unknown) =>
      request<T>(path, { method: "POST", body: JSON.stringify(data) }),
    put: <T>(path: string, data: unknown) =>
      request<T>(path, { method: "PUT", body: JSON.stringify(data) }),
    patch: <T>(path: string, data: unknown) =>
      request<T>(path, { method: "PATCH", body: JSON.stringify(data) }),
    del: <T>(path: string) => request<T>(path, { method: "DELETE" }),
  };
}
