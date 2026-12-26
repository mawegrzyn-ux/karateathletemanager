import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { ApiError, useApi } from "../hooks/useApi";
import { Field } from "../components/ui";
import { FrontDoor } from "../components/FrontDoor";

interface Club {
  id: number;
  name: string;
}

interface ProfileInvite {
  profile_type: "athlete" | "coach" | "referee";
  first_name: string;
  last_name: string;
  email: string;
  club_name: string | null;
}

interface GuardianInviteAthlete {
  id: number;
  first_name: string;
  last_name: string;
}

const PROFILE_TYPE_LABEL: Record<ProfileInvite["profile_type"], string> = {
  athlete: "an athlete",
  coach: "a coach",
  referee: "a referee",
};

export default function Register() {
  const { register } = useAuth();
  const api = useApi();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const joinToken = searchParams.get("join");
  const inviteToken = searchParams.get("invite");
  const guardianToken = searchParams.get("guardian");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [wantsAthlete, setWantsAthlete] = useState(false);
  const [wantsCoach, setWantsCoach] = useState(false);
  const [wantsReferee, setWantsReferee] = useState(false);
  const [clubId, setClubId] = useState<number | null>(null);
  const [clubs, setClubs] = useState<Club[]>([]);
  const [joinClub, setJoinClub] = useState<Club | null | undefined>(
    joinToken ? undefined : null
  );
  const [invite, setInvite] = useState<ProfileInvite | null | undefined>(
    inviteToken ? undefined : null
  );
  const [guardianAthlete, setGuardianAthlete] = useState<
    GuardianInviteAthlete | null | undefined
  >(guardianToken ? undefined : null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    api
      .get<{ clubs: Club[] }>("/public/clubs")
      .then((res) => setClubs(res.clubs))
      .catch(() => setClubs([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!joinToken) return;
    api
      .get<{ club: Club }>(`/public/join/${joinToken}`)
      .then((res) => {
        setJoinClub(res.club);
        setWantsAthlete(true);
        setClubId(res.club.id);
      })
      .catch(() => setJoinClub(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joinToken]);

  useEffect(() => {
    if (!inviteToken) return;
    api
      .get<{ invite: ProfileInvite }>(`/public/invites/${inviteToken}`)
      .then((res) => {
        setInvite(res.invite);
        setEmail(res.invite.email);
      })
      .catch(() => setInvite(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inviteToken]);

  useEffect(() => {
    if (!guardianToken) return;
    api
      .get<{ athlete: GuardianInviteAthlete }>(
        `/public/guardian-invite/${guardianToken}`
      )
      .then((res) => setGuardianAthlete(res.athlete))
      .catch(() => setGuardianAthlete(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guardianToken]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (invite) {
        await register(email, password, { invite_token: inviteToken! });
      } else if (guardianAthlete) {
        await register(email, password, {
          guardian_invite_token: guardianToken!,
        });
      } else {
        await register(email, password, {
          wants_athlete: joinClub ? true : wantsAthlete,
          wants_coach: joinClub ? false : wantsCoach,
          wants_referee: joinClub ? false : wantsReferee,
          requested_club_id: joinClub ? joinClub.id : clubId,
        });
      }
      navigate("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
    } finally {
      setSubmitting(false);
    }
  }

  if (
    invite === undefined ||
    guardianAthlete === undefined ||
    joinClub === undefined
  ) {
    return (
      <FrontDoor title="Create account">
        <p className="text-sm text-stone-600">Loading link...</p>
      </FrontDoor>
    );
  }

  if (inviteToken && invite === null) {
    return (
      <FrontDoor title="Create account">
        <p className="text-sm text-red-700">
          This invite link is invalid or has expired. Ask whoever sent it to
          generate a new one.
        </p>
        <p className="text-sm text-stone-600">
          <Link to="/login" className="font-medium text-red-700">
            Log in
          </Link>
        </p>
      </FrontDoor>
    );
  }

  if (guardianToken && guardianAthlete === null) {
    return (
      <FrontDoor title="Create account">
        <p className="text-sm text-red-700">
          This guardian link is invalid. Ask whoever sent it to generate a
          new one.
        </p>
        <p className="text-sm text-stone-600">
          <Link to="/login" className="font-medium text-red-700">
            Log in
          </Link>
        </p>
      </FrontDoor>
    );
  }

  // Whose account this is, before anything is asked for.
  const { title, note } = invite
    ? {
        title: `${invite.first_name} ${invite.last_name}`,
        note: (
          <>
            You're creating an account as {PROFILE_TYPE_LABEL[invite.profile_type]}
            {invite.club_name && (
              <>
                {" "}
                at <strong>{invite.club_name}</strong>
              </>
            )}
            . You'll be approved automatically.
          </>
        ),
      }
    : guardianAthlete
    ? {
        title: `${guardianAthlete.first_name} ${guardianAthlete.last_name}'s guardian`,
        note: (
          <>
            You're creating your own account, with full access to{" "}
            {guardianAthlete.first_name}'s profile. You'll be approved
            automatically.
          </>
        ),
      }
    : joinClub
    ? {
        title: `Join ${joinClub.name}`,
        note: "You're joining as an athlete. The club approves new accounts first.",
      }
    : { title: "Create account", note: undefined };

  return (
    <FrontDoor title={title} note={note}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Field label="Email">
          <input
            type="email"
            autoComplete="username"
            required
            readOnly={!!invite}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={`min-h-[44px] rounded-xl border border-stone-300 px-3 ${
              invite ? "bg-stone-100 text-stone-600" : ""
            }`}
          />
        </Field>
        <Field label="Password (8 characters or more)">
          <input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="min-h-[44px] rounded-xl border border-stone-300 px-3"
          />
        </Field>

        {joinToken && joinClub === null && (
          <p className="text-sm text-red-700">
            This join link is invalid or has expired. You can still create
            an account below.
          </p>
        )}
        {!invite && !joinClub && !guardianAthlete && (
          <>
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-stone-900">
                I'm joining as (optional)
              </span>
              <label className="flex min-h-[44px] items-center gap-2 rounded-xl border border-stone-300 px-3">
                <input
                  type="checkbox"
                  checked={wantsAthlete}
                  onChange={(e) => setWantsAthlete(e.target.checked)}
                />
                An athlete
              </label>
              <label className="flex min-h-[44px] items-center gap-2 rounded-xl border border-stone-300 px-3">
                <input
                  type="checkbox"
                  checked={wantsCoach}
                  onChange={(e) => setWantsCoach(e.target.checked)}
                />
                A coach
              </label>
              <label className="flex min-h-[44px] items-center gap-2 rounded-xl border border-stone-300 px-3">
                <input
                  type="checkbox"
                  checked={wantsReferee}
                  onChange={(e) => setWantsReferee(e.target.checked)}
                />
                A referee
              </label>
            </div>

            <ClubPicker selectedId={clubId} options={clubs} onSelect={setClubId} />
          </>
        )}

        {error && <p className="text-sm text-red-700">{error}</p>}
        <button
          type="submit"
          disabled={submitting}
          className="min-h-[44px] rounded-full bg-red-600 font-medium text-white disabled:opacity-50"
        >
          Create account
        </button>
      </form>
      <p className="text-sm text-stone-600">
        Already have an account?{" "}
        <Link to="/login" className="font-medium text-red-700">
          Log in
        </Link>
      </p>
    </FrontDoor>
  );
}

function ClubPicker({
  selectedId,
  options,
  onSelect,
}: {
  selectedId: number | null;
  options: Club[];
  onSelect: (id: number | null) => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const results = options.filter((o) => o.name.toLowerCase().includes(q));

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-stone-50 p-2">
      <span className="text-sm font-medium text-stone-600">
        Club (optional)
      </span>
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search clubs..."
        className="min-h-[44px] rounded-xl border border-stone-300 px-3"
      />
      <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
        {results.map((o) => {
          const selected = selectedId === o.id;
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => onSelect(selected ? null : o.id)}
              className={`flex min-h-[44px] items-center justify-between rounded-xl border px-3 text-left ${
                selected
                  ? "border-green-200 bg-green-50 text-green-800"
                  : "border-stone-200"
              }`}
            >
              <span>{o.name}</span>
              <span className="text-sm">
                {selected ? "✓ Selected" : "Select"}
              </span>
            </button>
          );
        })}
        {results.length === 0 && (
          <p className="px-1 py-2 text-sm text-stone-600">No matches.</p>
        )}
      </div>
    </div>
  );
}
