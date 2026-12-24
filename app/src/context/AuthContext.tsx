import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import { REFUSED_EVENT, setShownPerson, useApi } from "../hooks/useApi";
import {
  clearLocalData,
  isLocalDataOf,
  isLogoutPending,
  personKey,
  saveSignedIn,
  setLogoutPending,
} from "../utils/localData";

export type Role = "admin" | "coach" | "athlete" | "referee";
export type Status = "pending" | "active" | "disabled";

export interface User {
  id: number;
  email: string;
  role: Role | null;
  status: Status;
  is_admin: boolean;
  athlete_id: number | null;
  coach_id: number | null;
  referee_id: number | null;
  athlete_name: string | null;
  coach_name: string | null;
  referee_name: string | null;
  athlete_photo_url: string | null;
  coach_photo_url: string | null;
  referee_photo_url: string | null;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  photo_url: string | null;
  date_of_birth: string | null;
  wants_athlete: boolean;
  nav_tabs: string[] | null;
  club_forced_nav_tabs: string[] | null;
}

export interface ProfileUpdate {
  first_name?: string;
  last_name?: string;
  phone?: string;
  photo_url?: string;
  date_of_birth?: string;
}

export interface RegisterOptions {
  wants_athlete?: boolean;
  wants_coach?: boolean;
  wants_referee?: boolean;
  requested_club_id?: number | null;
  invite_token?: string;
  guardian_invite_token?: string;
}

export interface GuardianAthlete {
  id: number;
  first_name: string;
  last_name: string;
}

export interface Profile {
  id: number;
  first_name: string;
  last_name: string;
}

export interface AthleteProfile extends Profile {
  is_guardian_link: boolean;
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (
    email: string,
    password: string,
    options?: RegisterOptions
  ) => Promise<void>;
  logout: () => Promise<void>;
  updateProfile: (update: ProfileUpdate) => Promise<void>;
  switchRole: (
    role: "athlete" | "coach" | "referee",
    profileId?: number
  ) => Promise<void>;
  linkGuardian: (token: string) => Promise<GuardianAthlete>;
  fetchMyProfiles: () => Promise<{
    athletes: AthleteProfile[];
    coaches: Profile[];
    referees: Profile[];
  }>;
  updateNavTabs: (navTabs: string[] | null) => Promise<void>;
}

// A request that got lost on the way mustn't hold up everything after it.
function atMost5s(earlier: Promise<void>) {
  const enough = new Promise<void>((resolve) => setTimeout(resolve, 5000));
  return Promise.race([earlier, enough]);
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: PropsWithChildren) {
  const api = useApi();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  // What a log in or registration has to wait for: finding out at the start
  // who's signed in, or a log out that's still on its way. Either would put
  // the new person out again.
  const settlingRef = useRef<Promise<void>>(Promise.resolve());
  const switchingRef = useRef<Promise<void>>(Promise.resolve());

  // In a layout effect, so that it's there before any page asks for anything.
  useLayoutEffect(() => setShownPerson(personKey(user)), [user]);

  // Every way of becoming someone - log in, register, switch profile, or
  // just opening the app and finding out who's signed in - ends here. What
  // the phone kept for anyone else goes first.
  const enterAs = useCallback(async (next: User | null) => {
    const person = personKey(next);
    if (!isLocalDataOf(person)) {
      await clearLocalData(person);
      if (next) await saveSignedIn(next);
    }
    setUser(next);
  }, []);

  // Ends the session on the server. Without a connection it can't, so it
  // stays pending and refresh() sees to it the next time the app starts.
  const endSession = useCallback(async () => {
    await api.post("/auth/logout", {});
    setLogoutPending(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refresh = useCallback(async () => {
    try {
      // A reply that was slower than the last log out was kept after all.
      if (isLocalDataOf("")) await clearLocalData("");
      if (isLogoutPending()) await endSession();
      const { user } = await api.get<{ user: User | null }>("/auth/me");
      await enterAs(user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    settlingRef.current = refresh();
  }, [refresh]);

  // An account can change while the app is open: a guardian is removed, a
  // sign-up approved, a profile switched on another phone. Checked when the
  // app comes back to the front and when the server refuses something. If
  // it's someone else now, the app starts over. Someone who has just been
  // approved goes on where they are: they may be filling in their profile.
  useEffect(() => {
    if (!user) return;
    let current = true;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      await atMost5s(switchingRef.current);
      const now = await api
        .get<{ user: User | null }>("/auth/me")
        .then((res) => res.user)
        .catch(() => null);
      if (!current || !now) return;
      if (personKey(now) === personKey(user) && now.status === user.status) {
        return;
      }
      if (user.status === "pending") await enterAs(now);
      else window.location.reload();
    };
    document.addEventListener("visibilitychange", check);
    window.addEventListener(REFUSED_EVENT, check);
    return () => {
      current = false;
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener(REFUSED_EVENT, check);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const login = useCallback(async (email: string, password: string) => {
    await settlingRef.current;
    const { user } = await api.post<{ user: User }>("/auth/login", {
      email,
      password,
    });
    setLogoutPending(false);
    await enterAs(user);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const register = useCallback(
    async (email: string, password: string, options?: RegisterOptions) => {
      await settlingRef.current;
      const { user } = await api.post<{ user: User }>("/auth/register", {
        email,
        password,
        ...options,
      });
      setLogoutPending(false);
      await enterAs(user);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  // Takes effect on this phone at once, connection or not; the server hears
  // about it second. Clears again after that, for replies that were still on
  // their way the first time.
  const logout = useCallback(() => {
    setLogoutPending(true);
    setUser(null);
    settlingRef.current = clearLocalData("")
      .then(endSession)
      .catch(() => {})
      .then(() => clearLocalData(""));
    return settlingRef.current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateProfile = useCallback(async (update: ProfileUpdate) => {
    const { user } = await api.patch<{ user: User }>("/auth/me", update);
    await enterAs(user);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // One at a time, so that the server and the app both end up with the last
  // one asked for. If one turns out to be on its way still, the API refuses
  // what comes next and the app starts over (check(), above).
  const switchRole = useCallback(
    (role: "athlete" | "coach" | "referee", profileId?: number) => {
      const switching = atMost5s(switchingRef.current).then(async () => {
        const { user } = await api.post<{ user: User }>("/auth/switch-role", {
          role,
          profile_id: profileId,
        });
        await enterAs(user);
      });
      switchingRef.current = switching.catch(() => {});
      return switching;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const fetchMyProfiles = useCallback(async () => {
    return api.get<{
      athletes: AthleteProfile[];
      coaches: Profile[];
      referees: Profile[];
    }>("/auth/my-profiles");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const linkGuardian = useCallback(async (token: string) => {
    const { athlete, user } = await api.post<{
      athlete: GuardianAthlete;
      user?: User; // not from an API that's a version behind, mid-deploy
    }>("/auth/link-guardian", { token });
    if (user) await enterAs(user);
    return athlete;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateNavTabs = useCallback(async (navTabs: string[] | null) => {
    const { user } = await api.patch<{ user: User }>("/auth/me/nav-tabs", {
      nav_tabs: navTabs,
    });
    await enterAs(user);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        register,
        logout,
        updateProfile,
        switchRole,
        linkGuardian,
        fetchMyProfiles,
        updateNavTabs,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
