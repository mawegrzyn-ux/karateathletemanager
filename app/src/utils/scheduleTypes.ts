export interface EventTypeRow {
  id: number;
  club_id: number;
  key: string;
  label: string;
  icon: string;
  icon_url: string | null;
  bg_color: string;
  is_standard: boolean;
  show_first: boolean;
}

// Every club has its own types, some of them standard ones that it may have
// renamed. Somebody without a club of their own to choose, like an athlete
// adding a run, gets the standard ones, as the club of what is on their
// schedule has them.
export function typesToChooseFrom(
  types: EventTypeRow[],
  clubId: number | null,
  likelyClubId: number | null
) {
  if (clubId != null) return types.filter((t) => t.club_id === clubId);
  const standard = types.filter((t) => t.is_standard);
  const own = standard.filter((t) => t.club_id === likelyClubId);
  if (own.length > 0) return own;
  return standard.filter((t) => t.club_id === standard[0].club_id);
}
