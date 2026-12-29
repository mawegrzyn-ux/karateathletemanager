import {
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { NavLink, Outlet, Route, Routes } from "react-router-dom";
import { useAuth, type User } from "./context/AuthContext";
import { useProfileSwitching } from "./hooks/useProfileSwitching";
import { feedbackTick } from "./utils/feedback";
import { Avatar, Toast, SWIPE_THRESHOLD } from "./components/ui";
import { ProfileSwitchSheet } from "./components/ProfileSwitchSheet";
import { Icon } from "./components/Icon";
import Schedule from "./pages/Schedule";
import Athletes from "./pages/Athletes";
import Grades from "./pages/Grades";
import KataTracker from "./pages/KataTracker";
import More from "./pages/More";
import MenuSettings from "./pages/MenuSettings";
import Login from "./pages/Login";
import Register from "./pages/Register";
import Profile from "./pages/Profile";
import AthleteProfile from "./pages/AthleteProfile";
import AdminUsers from "./pages/admin/Users";
import AdminAssociations from "./pages/admin/Associations";
import AdminClubs from "./pages/admin/Clubs";
import AdminCoaches from "./pages/admin/Coaches";
import AdminReferees from "./pages/admin/Referees";
import AdminTrainingModules from "./pages/admin/TrainingModules";
import AdminKatas from "./pages/admin/Katas";
import AdminKarateStyles from "./pages/admin/KarateStyles";
import AdminTrainingModuleTypes from "./pages/admin/TrainingModuleTypes";
import AdminEventTypes from "./pages/admin/EventTypes";
import AdminVenues from "./pages/admin/Venues";
import AdminCoachRoles from "./pages/admin/CoachRoles";
import AdminAppIcon from "./pages/admin/AppIcon";
import AdminOsuApiKey from "./pages/admin/OsuApiKey";
import AdminBraveApiKey from "./pages/admin/BraveApiKey";
import AdminAscendApiKey from "./pages/admin/AscendApiKey";
import AdminVoyageApiKey from "./pages/admin/VoyageApiKey";
import AdminKnowledgeBase from "./pages/admin/KnowledgeBase";
import AdminS3Storage from "./pages/admin/S3Storage";
import AdminGoogleCalendarConfig from "./pages/admin/GoogleCalendarConfig";
import GoogleCalendarConnect from "./pages/GoogleCalendarConnect";
import Osu from "./pages/Osu";
import NotFound from "./pages/NotFound";
import RequireAuth from "./components/RequireAuth";
import RequireLogin from "./components/RequireLogin";
import { resolveNavTabs } from "./utils/navTabs";

// Tabs share the width of the bar, up to 112 px each. It only scrolls once
// they no longer fit, and the profile stays put.
const TAB =
  "my-2 flex min-h-[44px] max-w-28 shrink-0 grow basis-16 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-1.5 text-xs font-medium transition-colors first:ml-auto last:mr-auto lg:my-0 lg:max-w-none lg:grow-0 lg:basis-auto lg:flex-row lg:justify-start lg:gap-3 lg:rounded-xl lg:px-3 lg:text-base lg:first:ml-0 lg:last:mr-0 lg:hover:bg-stone-100";
const PROFILE_TAB = `${TAB} sticky left-0 z-10 min-w-0 bg-white lg:static lg:mb-3`;
const TAB_LABEL = "whitespace-nowrap font-display uppercase tracking-wide";

const tabClassName = ({ isActive }: { isActive: boolean }) =>
  `${TAB} ${isActive ? "bg-red-50 text-red-700" : "text-stone-600"}`;
const profileTabClassName = ({ isActive }: { isActive: boolean }) =>
  `${PROFILE_TAB} touch-none select-none [-webkit-touch-callout:none] ${
    isActive ? "lg:bg-red-50 lg:text-red-700" : "text-stone-600"
  }`;

const ROLE_LABELS = { athlete: "Athlete", coach: "Coach", referee: "Referee" };

const firstName = (name: string | null) => name?.trim().split(/\s+/)[0] ?? "";

// Whose profile is open. The tab says their first name, so that a guardian
// sees which child it is - or the role, for someone who is both coach and
// athlete.
function openProfile(user: User) {
  const account = [user.first_name, user.last_name].filter(Boolean).join(" ");
  if (!user.role || user.role === "admin") {
    return {
      name: account || user.email,
      label: firstName(account) || "Profile",
      photo: user.photo_url,
    };
  }
  const names = {
    athlete: user.athlete_name,
    coach: user.coach_name,
    referee: user.referee_name,
  };
  const name = names[user.role];
  const isShared = Object.entries(names).some(
    ([role, other]) => role !== user.role && firstName(other) === firstName(name)
  );
  return {
    name: name ?? "",
    label: (!isShared && firstName(name)) || ROLE_LABELS[user.role],
    role: ROLE_LABELS[user.role],
    // The account's own photo is of the guardian, not of the child.
    photo:
      user[`${user.role}_photo_url`] ||
      (name === account ? user.photo_url : null),
  };
}

// How far sideways a swipe-up is allowed to drift and still count -
// beyond this it reads as a diagonal/horizontal gesture instead.
const SWIPE_SIDEWAYS_TOLERANCE_PX = SWIPE_THRESHOLD;

// The tabs, and the page they lead to: a bar at the bottom of a phone, a
// column at the left on a computer. `bar` is off on the profile page, which
// has no bar on a phone.
function Shell({ bar = true }: { bar?: boolean }) {
  const { user } = useAuth();
  const letIn = user?.status === "active" && (!!user.role || user.is_admin);
  const { canSwitch } = useProfileSwitching();
  const hasProfile = !!(user?.athlete_id || user?.coach_id || user?.referee_id);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [profileToast, setProfileToast] = useState<string | null>(null);
  const pressStartRef = useRef<{ x: number; y: number } | null>(null);
  const swipeFiredRef = useRef(false);

  function showNoOtherProfileToast() {
    setProfileToast("No other profile to switch to");
    setTimeout(() => setProfileToast(null), 3000);
  }

  // Swipe up on the Profile tab to raise the quick switcher
  // (ProfileSwitchSheet) instead of navigating - previously this was a
  // press-and-hold, but on mobile browsers a stationary hold on a link
  // trips the OS's own long-press context menu (copy link / open in new
  // tab) before our own timer ever fires, so a real gesture (movement,
  // not a hold) is used instead. Swiping with no other profile to switch
  // to just surfaces a Toast rather than doing nothing silently. onClick
  // below cancels the navigation a completed swipe would otherwise still
  // trigger on pointer-up, same justDraggedRef-style suppression
  // Schedule.tsx's DayView uses for its own drag gesture.
  function handleProfilePointerDown(e: ReactPointerEvent) {
    pressStartRef.current = { x: e.clientX, y: e.clientY };
    swipeFiredRef.current = false;
  }

  function handleProfilePointerMove(e: ReactPointerEvent) {
    if (!pressStartRef.current || swipeFiredRef.current) return;
    const dx = e.clientX - pressStartRef.current.x;
    const dy = e.clientY - pressStartRef.current.y;
    if (dy <= -SWIPE_THRESHOLD && Math.abs(dx) < SWIPE_SIDEWAYS_TOLERANCE_PX) {
      swipeFiredRef.current = true;
      pressStartRef.current = null;
      feedbackTick(600);
      if (canSwitch) {
        setSwitcherOpen(true);
      } else {
        showNoOtherProfileToast();
      }
    }
  }

  function handleProfilePointerUp() {
    pressStartRef.current = null;
  }

  function handleProfileClick(e: ReactMouseEvent) {
    if (swipeFiredRef.current) {
      e.preventDefault();
      swipeFiredRef.current = false;
    }
  }
  const tabs = resolveNavTabs(
    { role: user?.role ?? null, is_admin: !!user?.is_admin },
    user?.club_forced_nav_tabs ?? user?.nav_tabs ?? null
  );
  const profile = user ? openProfile(user) : null;
  const face = (
    // As tall as the icons beside it, so that all the names line up.
    <span className="-my-0.5">
      <Avatar name={profile?.name ?? ""} url={profile?.photo} size={26} />
    </span>
  );

  return (
    <div
      className={`h-full lg:flex lg:bg-stone-100 ${
        bar ? "flex flex-col bg-stone-100 lg:flex-row" : ""
      }`}
    >
      <main
        className={`lg:min-w-0 lg:flex-1 lg:overflow-y-auto lg:pb-0 ${
          bar
            ? "flex-1 overflow-y-auto pb-[calc(6rem+env(safe-area-inset-bottom))] pt-[env(safe-area-inset-top)]"
            : "h-full lg:h-auto"
        } ${letIn ? "page" : "mx-auto max-w-3xl"}`}
      >
        <Outlet />
      </main>

      {/* Whoever is still waiting to be let in has nowhere to go yet. */}
      {letIn && (
        <nav
          className={`fixed inset-x-0 bottom-0 gap-1 overflow-x-auto bg-white px-1 pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_2px_rgba(28,25,23,0.04),0_-8px_20px_-6px_rgba(28,25,23,0.10)] lg:static lg:order-first lg:flex lg:w-[calc(var(--edge)+var(--tabs))] lg:shrink-0 lg:flex-col lg:border-r lg:border-stone-200 lg:py-4 lg:pl-[calc(var(--edge)+0.75rem)] lg:pr-3 lg:shadow-none ${
            bar ? "flex" : "hidden"
          }`}
        >
          {!hasProfile ? (
            // An account with is_admin as its only capacity (no linked
            // athlete/coach/referee record at all) has no "/profile" worth
            // navigating to - Profile.tsx's role/id-gated sections all stay
            // hidden for it anyway, so the tile is just a static label
            // rather than a tappable link that goes nowhere useful.
            <div className={`${PROFILE_TAB} text-stone-600 lg:hover:bg-white`}>
              {face}
              <span className={TAB_LABEL}>Admin</span>
            </div>
          ) : (
            <NavLink
              to="/profile"
              aria-label={["Profile", profile?.name, profile?.role]
                .filter(Boolean)
                .join(", ")}
              onPointerDown={handleProfilePointerDown}
              onPointerMove={handleProfilePointerMove}
              onPointerUp={handleProfilePointerUp}
              onPointerCancel={handleProfilePointerUp}
              onClick={handleProfileClick}
              onContextMenu={(e) => e.preventDefault()}
              className={profileTabClassName}
            >
              {face}
              <span className={`${TAB_LABEL} max-w-full truncate`}>
                {profile?.label}
              </span>
            </NavLink>
          )}
          {tabs.map((tab) => (
            <NavLink
              key={tab.key}
              to={tab.to}
              end={tab.end}
              className={tabClassName}
            >
              <Icon name={tab.icon} size={22} />
              <span className={TAB_LABEL}>{tab.label}</span>
            </NavLink>
          ))}
        </nav>
      )}
      <ProfileSwitchSheet open={switcherOpen} onClose={() => setSwitcherOpen(false)} />
      {profileToast && <Toast message={profileToast} />}
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route
        element={
          <RequireLogin>
            <Shell bar={false} />
          </RequireLogin>
        }
      >
        <Route path="/profile" element={<Profile />} />
      </Route>

      <Route
        element={
          <RequireAuth>
            <Shell />
          </RequireAuth>
        }
      >
        <Route path="/" element={<Schedule />} />
        <Route path="/athletes" element={<Athletes />} />
        <Route path="/athletes/:id/profile" element={<AthleteProfile />} />
        <Route path="/grades" element={<Grades />} />
        <Route path="/kata-tracker" element={<KataTracker />} />
        <Route path="/more" element={<More />} />
        <Route path="/menu-settings" element={<MenuSettings />} />
        <Route path="/google-calendar" element={<GoogleCalendarConnect />} />
        <Route
          path="/training-programs"
          element={<AdminTrainingModules defaultTab="programmes" />}
        />
        <Route
          path="/admin/users"
          element={
            <RequireAuth adminOnly>
              <AdminUsers />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/associations"
          element={
            <RequireAuth roles={["coach"]}>
              <AdminAssociations />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/clubs"
          element={
            <RequireAuth roles={["coach"]}>
              <AdminClubs />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/coaches"
          element={
            <RequireAuth adminOnly>
              <AdminCoaches />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/referees"
          element={
            <RequireAuth adminOnly>
              <AdminReferees />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/training-modules"
          element={
            <RequireAuth roles={["coach"]}>
              <AdminTrainingModules />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/katas"
          element={
            <RequireAuth adminOnly>
              <AdminKatas />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/karate-styles"
          element={
            <RequireAuth adminOnly>
              <AdminKarateStyles />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/training-module-types"
          element={
            <RequireAuth adminOnly>
              <AdminTrainingModuleTypes />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/event-types"
          element={
            <RequireAuth roles={["coach"]}>
              <AdminEventTypes />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/venues"
          element={
            <RequireAuth adminOnly>
              <AdminVenues />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/coach-roles"
          element={
            <RequireAuth adminOnly>
              <AdminCoachRoles />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/app-icon"
          element={
            <RequireAuth adminOnly>
              <AdminAppIcon />
            </RequireAuth>
          }
        />
        <Route
          path="/osu"
          element={
            <RequireAuth adminOnly>
              <Osu />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/osu-api-key"
          element={
            <RequireAuth adminOnly>
              <AdminOsuApiKey />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/brave-api-key"
          element={
            <RequireAuth adminOnly>
              <AdminBraveApiKey />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/ascendapi-key"
          element={
            <RequireAuth adminOnly>
              <AdminAscendApiKey />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/voyage-key"
          element={
            <RequireAuth adminOnly>
              <AdminVoyageApiKey />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/knowledge-base"
          element={
            <RequireAuth roles={["coach"]}>
              <AdminKnowledgeBase />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/s3-storage"
          element={
            <RequireAuth adminOnly>
              <AdminS3Storage />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/google-calendar-config"
          element={
            <RequireAuth adminOnly>
              <AdminGoogleCalendarConfig />
            </RequireAuth>
          }
        />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
