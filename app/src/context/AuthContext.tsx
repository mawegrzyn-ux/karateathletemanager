import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import { useApi } from "../hooks/useApi";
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
    setUser(user);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // One at a time, so that the server and the app both end up with the last
  // one asked for.
  const switchRole = useCallback(
    (role: "athlete" | "coach" | "referee", profileId?: number) => {
      const switching = switchingRef.current.then(async () => {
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
    const { athlete } = await api.post<{ athlete: GuardianAthlete }>(
      "/auth/link-guardian",
      { token }
    );
    return athlete;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateNavTabs = useCallback(async (navTabs: string[] | null) => {
    const { user } = await api.patch<{ user: User }>("/auth/me/nav-tabs", {
      nav_tabs: navTabs,
    });
    setUser(user);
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
