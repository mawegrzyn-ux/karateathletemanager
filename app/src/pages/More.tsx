import { useEffect, useState, type PropsWithChildren } from "react";
import { Link } from "react-router-dom";
import { Icon, type IconName } from "../components/Icon";
import { useAuth } from "../context/AuthContext";
import { useApi } from "../hooks/useApi";

function Tile({
  to,
  icon,
  label,
}: {
  to: string;
  icon: IconName;
  label: string;
}) {
  return (
    <Link
      to={to}
      className="flex aspect-square flex-col items-center justify-center gap-1 rounded-2xl bg-white p-2 text-center shadow-card lg:aspect-auto lg:min-h-[56px] lg:flex-row lg:justify-start lg:gap-3 lg:px-4 lg:text-left"
    >
      <Icon name={icon} size={28} className="text-stone-900" />
      <span className="text-sm font-medium text-stone-900">{label}</span>
    </Link>
  );
}

function TileGrid({ children }: PropsWithChildren) {
  return <div className="grid grid-cols-3 gap-3">{children}</div>;
}

// The training labels are only worth a tile once somebody uses them. Until
// then, and at any other time, the field that picks one leads there as well.
function useHasLabels(isAdmin: boolean) {
  const api = useApi();
  const [hasLabels, setHasLabels] = useState(false);
  useEffect(() => {
    if (!isAdmin) return;
    api
      .get<{ types: { in_use: boolean }[] }>("/training-module-types")
      .then(({ types }) => setHasLabels(types.some((t) => t.in_use)))
      // Better one tile too many than one that is missing.
      .catch(() => setHasLabels(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);
  return hasLabels;
}

export default function More() {
  const { user, logout } = useAuth();
  const isAdmin = !!user?.is_admin;
  const writesSessions = isAdmin || user?.role === "coach";
  const hasLabels = useHasLabels(isAdmin);

  return (
    <div className="flex flex-col gap-5 p-4">
      <h1 className="text-2xl font-bold tracking-tight">More</h1>

      <TileGrid>
        <Tile to="/profile" icon="person" label="My profile" />
        <Tile to="/grades" icon="belt" label="Grades" />
        <Tile to="/kata-tracker" icon="video" label="Kata tracker" />
        <Tile to="/menu-settings" icon="sliders" label="Choose tabs" />
        <Tile to="/google-calendar" icon="calendar" label="Google Calendar" />
        <Tile
          to={writesSessions ? "/admin/training-modules" : "/training-programs"}
          icon="dumbbell"
          label="Training"
        />
      </TileGrid>

      {user?.is_admin && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium uppercase tracking-wide text-stone-600">
            People
          </span>
          <TileGrid>
            <Tile to="/athletes" icon="people" label="Athletes" />
            <Tile to="/admin/coaches" icon="clipboard" label="Coaches" />
            <Tile to="/admin/referees" icon="flag" label="Referees" />
          </TileGrid>
        </div>
      )}

      {user?.is_admin && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium uppercase tracking-wide text-stone-600">
            Admin
          </span>
          <TileGrid>
            <Tile to="/admin/users" icon="lock" label="Users" />
            <Tile to="/admin/coach-roles" icon="tag" label="Coach roles" />
            <Tile to="/admin/katas" icon="gi" label="Katas" />
            <Tile to="/admin/karate-styles" icon="belt" label="Karate styles" />
            <Tile to="/admin/venues" icon="pin" label="Venues" />
            <Tile to="/admin/app-icon" icon="image" label="App icon" />
            <Tile to="/osu" icon="chat" label="Osu" />
            {/* Last, because it comes a moment after the others. */}
            {hasLabels && (
              <Tile
                to="/admin/training-module-types"
                icon="tag"
                label="Training labels"
              />
            )}
          </TileGrid>
        </div>
      )}

      {user?.is_admin && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium uppercase tracking-wide text-stone-600">
            Configuration
          </span>
          <TileGrid>
            <Tile to="/admin/osu-api-key" icon="key" label="Osu API key" />
            <Tile to="/admin/brave-api-key" icon="search" label="Web search key" />
            <Tile to="/admin/ascendapi-key" icon="dumbbell" label="AscendAPI key" />
            <Tile to="/admin/voyage-key" icon="book" label="Voyage AI key" />
            <Tile to="/admin/s3-storage" icon="storage" label="S3 storage" />
            <Tile
              to="/admin/google-calendar-config"
              icon="calendar"
              label="Google Calendar"
            />
          </TileGrid>
        </div>
      )}

      {writesSessions && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium uppercase tracking-wide text-stone-600">
            Coach
          </span>
          <TileGrid>
            <Tile to="/admin/clubs" icon="dojo" label="Clubs" />
            <Tile to="/admin/associations" icon="globe" label="Associations" />
            <Tile to="/admin/event-types" icon="tag" label="Schedule types" />
            <Tile to="/admin/knowledge-base" icon="book" label="Knowledge base" />
          </TileGrid>
        </div>
      )}

      <button
        onClick={() => logout()}
        className="min-h-[44px] rounded-full border border-stone-300 px-4 font-medium text-stone-900"
      >
        Log out
      </button>

      <p className="text-center text-sm text-stone-600">
        v{__APP_VERSION__} · built{" "}
        {new Date(__BUILD_TIME__).toLocaleString(undefined, {
          dateStyle: "medium",
          timeStyle: "short",
        })}
      </p>
    </div>
  );
}
