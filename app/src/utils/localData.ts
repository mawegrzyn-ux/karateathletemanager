import type { User } from "../context/AuthContext";
import { clearCachedSchedule } from "./offlineSchedule";

// What the app keeps on the phone about the person using it: the service
// worker's copies of API replies and photos (vite.config.ts's
// runtimeCaching) and the saved schedule (offlineSchedule.ts). It's only
// ever kept for one person at a time - see AuthContext.tsx - so nobody is
// shown somebody else's data, or left holding it.

// Nothing writes to events-cache any more; phones that had the app when
// something did may still hold one.
const PERSONAL_CACHES = ["api-cache", "image-cache", "events-cache"];
const PERSON_KEY = "nk-person";

// Who the app is showing: the account and the profile it's acting as, since
// one account can be several people (a guardian's two children, or a coach
// who also trains). Empty for nobody.
export function personKey(user: User | null) {
  if (!user) return "";
  const profileId = {
    athlete: user.athlete_id,
    coach: user.coach_id,
    referee: user.referee_id,
    admin: null,
  };
  return [user.id, user.role, user.role && profileId[user.role]].join(":");
}

// Whether what's on the phone was kept for this person. Never true on a
// phone that had the app before it kept track: that one may hold copies
// from everyone who ever signed in on it.
export function isLocalDataOf(person: string) {
  try {
    return localStorage.getItem(PERSON_KEY) === person;
  } catch {
    return false;
  }
}

// Deletes all of it, to start keeping things for `nextPerson` - noted last,
// so that if this is cut short it's done again the next time.
export async function clearLocalData(nextPerson: string) {
  clearCachedSchedule();
  try {
    await Promise.all(PERSONAL_CACHES.map((name) => caches.delete(name)));
    localStorage.setItem(PERSON_KEY, nextPerson);
  } catch {
    // No storage here (plain http, some private modes), so nothing in it
    // either.
  }
}

// Puts back the one answer the app can't open without when there's no
// connection, for the service worker to give then: who is signed in.
export async function saveSignedIn(user: User) {
  try {
    const cache = await caches.open("api-cache");
    await cache.put("/api/auth/me", new Response(JSON.stringify({ user })));
  } catch {
    // As above.
  }
}

// Logging out has to work without a connection, but only the server can end
// the session (its cookie is out of reach for scripts). Until it has, this
// marks the session as one to end at the next chance rather than resume.
const LOGOUT_PENDING_KEY = "nk-logout-pending";

export function setLogoutPending(pending: boolean) {
  try {
    if (pending) localStorage.setItem(LOGOUT_PENDING_KEY, "1");
    else localStorage.removeItem(LOGOUT_PENDING_KEY);
  } catch {
    // As above.
  }
}

export function isLogoutPending() {
  try {
    return localStorage.getItem(LOGOUT_PENDING_KEY) !== null;
  } catch {
    return false;
  }
}
