export interface Span {
  id: number;
  start: number;
  end: number;
}

// Classes at the same time stand side by side instead of on top of each
// other: which of how many columns each one gets. Only those that touch,
// directly or through a third one, share the width.
export function lanesOf(spans: Span[]) {
  const places = new Map<number, { lane: number; lanes: number }>();
  let group: Span[] = [];
  let ends: number[] = [];

  function finish() {
    for (const s of group) places.get(s.id)!.lanes = ends.length;
    group = [];
    ends = [];
  }

  const sorted = [...spans].sort((a, b) => a.start - b.start || b.end - a.end);
  for (const span of sorted) {
    if (ends.every((end) => end <= span.start)) finish();
    const free = ends.findIndex((end) => end <= span.start);
    const lane = free === -1 ? ends.length : free;
    ends[lane] = span.end;
    group.push(span);
    places.set(span.id, { lane, lanes: 1 });
  }
  finish();
  return places;
}

export function laneStyle(place = { lane: 0, lanes: 1 }, gap = 4) {
  return {
    left: `calc(${(place.lane / place.lanes) * 100}% + ${gap}px)`,
    width: `calc(${100 / place.lanes}% - ${gap * 2}px)`,
  };
}
