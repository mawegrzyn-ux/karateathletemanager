import { useEffect, useState } from "react";
import { useApi } from "../hooks/useApi";
import { recordDateLabel } from "../utils/dates";
import { LoadFailed } from "./ListStatus";
import { Spinner, Avatar, BeltSwatch, DeleteButton } from "./ui";
import { CompetitionResultsSection } from "./CompetitionResults";
import { FormSection, Rows, SectionButton, useRows } from "./FormSection";
import { ShareLink, useSharedToken } from "./ShareLink";

interface Guardian {
  id: number;
  first_name: string | null;
  last_name: string | null;
  email: string;
}

interface Athlete {
  id: number;
  first_name: string;
  last_name: string;
  date_of_birth: string | null;
  email: string | null;
  phone: string | null;
  emergency_name: string | null;
  emergency_phone: string | null;
  grade_id: number | null;
  join_date: string;
  photo_url: string | null;
  medical_notes: string | null;
  is_active: boolean;
}

interface KarateStyle {
  id: number;
  name: string;
}

interface Grade {
  id: number;
  kind: string;
  rank_order: number;
  name: string;
  belt_color: string;
  club_id: number | null;
  club_name: string | null;
}

interface Grading {
  id: number;
  grade_id: number;
  graded_at: string;
  grading_body: string | null;
  examiner: string | null;
  passed: boolean;
  next_grade_due: string | null;
}

export function ReadOnlyField({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm font-medium text-stone-900">{label}</span>
      <span className="flex min-h-[44px] items-center rounded-xl border border-stone-200 bg-stone-50 px-3">
        {value}
      </span>
    </div>
  );
}

// Who looks after an athlete, and the link that lets them in: registering a
// new account with it, or pasting it into the profile they have. It works for
// more than one guardian, until it's revoked or one of them is removed.
export function Guardians({ athleteId }: { athleteId: number }) {
  const api = useApi();
  const { rows, setRows, failed, retry } = useRows<Guardian>(
    `/athletes/${athleteId}/guardians`,
    "guardians"
  );
  const link = useSharedToken(
    `/athletes/${athleteId}/guardian-invite-link`,
    "guardian_invite_token"
  );

  async function unlink(guardian: Guardian) {
    await api.del(`/athletes/${athleteId}/guardians/${guardian.id}`);
    setRows((prev) => (prev ? prev.filter((g) => g.id !== guardian.id) : prev));
    link.reload();
  }

  // Not for someone who may not hand out the link, unless there's a guardian.
  if (link.refused && !rows?.length) return null;
  const broken = failed || (link.failed && !link.refused);

  return (
    <FormSection
      title="Guardians"
      count={rows?.length}
      loading={rows === null || link.loading}
      failed={broken}
      onRetry={() => {
        retry();
        link.reload();
      }}
      action={
        !link.refused &&
        !link.token && (
          <SectionButton onClick={link.generate}>Create link</SectionButton>
        )
      }
    >
      <Rows>
        {rows?.map((g) => {
          const name =
            g.first_name || g.last_name
              ? `${g.first_name ?? ""} ${g.last_name ?? ""}`.trim()
              : g.email;
          return (
            <div
              key={g.id}
              className="flex min-h-[44px] items-center justify-between gap-2"
            >
              <span className="min-w-0 break-words">{name}</span>
              <DeleteButton
                onClick={() => unlink(g)}
                itemLabel={`${name} as guardian`}
                label="Remove"
                iconOnly
              />
            </div>
          );
        })}
      </Rows>
      {!link.refused && (
        <p className="text-sm text-stone-600">
          {link.token
            ? "Anyone with this link gets full access to this profile. It works for more than one guardian."
            : "A guardian, such as a parent, gets full access to this profile."}
        </p>
      )}
      {link.token && (
        <ShareLink
          url={`${window.location.origin}/register?guardian=${link.token}`}
          onRegenerate={link.generate}
          onRevoke={link.revoke}
        />
      )}
    </FormSection>
  );
}

// One grading on a row: the belt, the grade and when.
export function GradingSummary({
  grading,
  grade,
}: {
  grading: { passed: boolean; graded_at: string };
  grade?: { name: string; belt_color: string };
}) {
  return (
    <>
      <span className="flex items-center gap-2">
        {grade && <BeltSwatch color={grade.belt_color} />}
        <span className={grading.passed ? "" : "text-red-700"}>
          {grade?.name ?? "Unknown grade"}
          {!grading.passed && " (not passed)"}
        </span>
      </span>
      <span className="ml-3 shrink-0 text-sm text-stone-600">
        {recordDateLabel(grading.graded_at)}
      </span>
    </>
  );
}

export function AthleteSelfProfile({ athleteId }: { athleteId: number }) {
  const api = useApi();
  const [athlete, setAthlete] = useState<Athlete | null>(null);
  const [styleNames, setStyleNames] = useState<string[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [gradings, setGradings] = useState<Grading[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [athleteId]);

  function load() {
    setFailed(false);
    Promise.all([
      api.get<{ athlete: Athlete }>(`/athletes/${athleteId}`),
      api.get<{ styleIds: number[] }>(`/athletes/${athleteId}/styles`),
      api.get<{ styles: KarateStyle[] }>("/karate-styles"),
      api.get<{ grades: Grade[] }>("/grades"),
      api.get<{ gradings: Grading[] }>(`/athletes/${athleteId}/gradings`),
    ])
      .then(([athleteRes, styleIdsRes, stylesRes, gradesRes, gradingsRes]) => {
        setAthlete(athleteRes.athlete);
        const ids = new Set(styleIdsRes.styleIds);
        setStyleNames(
          stylesRes.styles.filter((s) => ids.has(s.id)).map((s) => s.name)
        );
        setGrades(gradesRes.grades);
        setGradings(gradingsRes.gradings);
      })
      .catch(() => setFailed(true));
  }

  if (failed) return <LoadFailed what="athlete profile" onRetry={load} />;
  if (!athlete)
    return (
      <div className="flex justify-center p-8">
        <Spinner />
      </div>
    );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <Avatar
          name={`${athlete.first_name} ${athlete.last_name}`}
          url={athlete.photo_url}
          size={56}
        />
        <h1 className="text-2xl font-bold tracking-tight">
          {athlete.first_name} {athlete.last_name}
        </h1>
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium text-stone-900">Grade</span>
        <span className="flex min-h-[44px] items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3">
          {(() => {
            const grade = grades.find((g) => g.id === athlete.grade_id);
            return grade ? (
              <>
                <BeltSwatch color={grade.belt_color} />
                {grade.name}
              </>
            ) : (
              "—"
            );
          })()}
        </span>
      </div>
      <ReadOnlyField
        label="Styles"
        value={styleNames.length > 0 ? styleNames.join(", ") : "—"}
      />
      <ReadOnlyField
        label="Date of birth"
        value={
          athlete.date_of_birth ? recordDateLabel(athlete.date_of_birth) : "—"
        }
      />
      <ReadOnlyField label="Email" value={athlete.email ?? "—"} />
      <ReadOnlyField label="Phone" value={athlete.phone ?? "—"} />
      <ReadOnlyField
        label="Emergency contact name"
        value={athlete.emergency_name ?? "—"}
      />
      <ReadOnlyField
        label="Emergency phone"
        value={athlete.emergency_phone ?? "—"}
      />
      <ReadOnlyField label="Join date" value={recordDateLabel(athlete.join_date)} />
      <ReadOnlyField
        label="Medical notes"
        value={athlete.medical_notes ?? "—"}
      />

      {gradings.length > 0 && (
        <FormSection title="Grading history" count={gradings.length}>
          <Rows>
            {gradings.map((g) => (
              <div
                key={g.id}
                className="flex min-h-[44px] items-center justify-between"
              >
                <GradingSummary
                  grading={g}
                  grade={grades.find((gr) => gr.id === g.grade_id)}
                />
              </div>
            ))}
          </Rows>
        </FormSection>
      )}

      <CompetitionResultsSection athleteId={athlete.id} />

      <Guardians athleteId={athlete.id} />
    </div>
  );
}
