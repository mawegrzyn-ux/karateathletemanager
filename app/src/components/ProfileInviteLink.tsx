import { useEffect, useState, type FormEvent } from "react";
import { ApiError, useApi } from "../hooks/useApi";
import { AddToggle, FormSection } from "./FormSection";
import { Picker } from "./Picker";
import { ShareLink } from "./ShareLink";
import { Field } from "./ui";

interface Club {
  id: number;
  name: string;
}

interface Invite {
  email: string;
  club_id: number | null;
  club_name: string | null;
  token: string;
  expires_at: string;
}

// Lets an admin/club-admin generate a shareable link that lets whoever it's
// sent to create their own login pre-linked to this specific athlete/coach/
// referee profile (and, optionally, pre-joined to a club), auto-approved -
// no email is actually sent (the app has no mailer), the admin copies the
// link and shares it themselves. `endpoint` is the profile's own
// `/:id/invite-link` route (athletes.js/coaches.js/referees.js all expose
// one); a 403 from it (not a club admin of a club this profile belongs to,
// nor of the club picked when the invite was created) means this viewer
// can't manage invites for this profile at all, so the whole section hides
// itself rather than showing a button that would just fail.
export function ProfileInviteLink({
  endpoint,
  showClubPicker,
}: {
  endpoint: string;
  showClubPicker: boolean;
}) {
  const api = useApi();
  const [invite, setInvite] = useState<Invite | null | undefined>(undefined);
  const [forbidden, setForbidden] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [clubs, setClubs] = useState<Club[]>([]);
  const [email, setEmail] = useState("");
  const [clubId, setClubId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setInvite(undefined);
    setForbidden(false);
    setFailed(false);
    api
      .get<{ invite: Invite | null }>(endpoint)
      .then((res) => setInvite(res.invite))
      .catch((err) => {
        if (err instanceof ApiError && err.status === 403) setForbidden(true);
        else setFailed(true);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint, tries]);

  useEffect(() => {
    if (!showClubPicker || !inviting) return;
    api
      .get<{ clubs: Club[] }>("/public/clubs")
      .then((res) => setClubs(res.clubs))
      .catch(() => setClubs([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showClubPicker, inviting]);

  if (forbidden) return null;

  async function generate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.post<{ invite: Invite }>(endpoint, {
        email: email.trim(),
        club_id: showClubPicker ? clubId : undefined,
      });
      setInvite(res.invite);
      setInviting(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to generate link");
    } finally {
      setSubmitting(false);
    }
  }

  async function revoke() {
    await api.del(endpoint);
    setInvite(null);
    setEmail("");
    setClubId(null);
  }

  return (
    <FormSection
      title="Own login"
      loading={invite === undefined}
      failed={failed}
      onRetry={() => setTries((n) => n + 1)}
      action={
        !invite && (
          <AddToggle
            name="Invite to create account"
            open={inviting}
            onChange={setInviting}
          />
        )
      }
    >
      {invite && (
        <>
          <p className="text-sm text-stone-600">
            Invited <strong>{invite.email}</strong>
            {invite.club_name && (
              <>
                {" "}
                · joining <strong>{invite.club_name}</strong>
              </>
            )}
          </p>
          <ShareLink
            url={`${window.location.origin}/register?invite=${invite.token}`}
            onRevoke={revoke}
          />
        </>
      )}
      {!invite && inviting && (
        <form onSubmit={generate} className="flex flex-col gap-4 pb-2">
          <p className="text-sm text-stone-600">
            Send them a link to create a login for this profile. They're
            approved automatically.
          </p>
          <Field label="Email address">
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="min-h-[44px] rounded-xl border border-stone-300 px-3"
            />
          </Field>
          {showClubPicker && (
            <Picker
              single
              label="Club (optional)"
              what="clubs"
              options={clubs}
              picked={clubId ? [clubId] : []}
              onPick={(id, wasPicked) => setClubId(wasPicked ? null : id)}
            />
          )}
          {error && <p className="text-sm text-red-700">{error}</p>}
          <button
            type="submit"
            disabled={submitting}
            className="min-h-[44px] rounded-full bg-red-600 font-medium text-white disabled:opacity-50"
          >
            {submitting ? "Generating..." : "Generate link"}
          </button>
        </form>
      )}
    </FormSection>
  );
}
