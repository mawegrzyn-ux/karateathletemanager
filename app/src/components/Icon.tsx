import type { ReactNode } from "react";

// The app's own icons: one line weight, one colour (the text's), so a tab,
// a button and a type tile belong together on every phone. An emoji looks
// different on each phone, can't take the colour of an active tab, and the
// calendar one says "July 17" whatever the day is.
const PATHS = {
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M8 3v4M16 3v4M3 10.5h18" /></>,
  people: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.4c2.1.9 3.5 2.9 3.5 5.6" /></>,
  person: <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4.2 3.6-7 8-7s8 2.8 8 7" /></>,
  // A tied belt: band, knot and two ends.
  belt: <><path d="M9 7H2v5h7M15 7h7v5h-7" /><rect x="9" y="6" width="6" height="7" rx="1.5" /><path d="M10.5 13 7 20.5M13.5 13l3.5 7.5" /></>,
  gi: <path d="M9 3 3 6v6h3.5v9h11v-9H21V6l-6-3-3 6.5zM6.5 15.5h11" />,
  dumbbell: <path d="M6.5 7v10M3 9.5v5M17.5 7v10M21 9.5v5M6.5 12h11" />,
  trophy: <path d="M8 4h8v6a4 4 0 0 1-8 0zM8 5.5H4.5C4.5 8.5 6 10 8 10M16 5.5h3.5C19.5 8.5 18 10 16 10M12 14v6M8 20.5h8" />,
  suitcase: <><rect x="3" y="8" width="18" height="12" rx="2" /><path d="M9 8V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V8M3 13h18" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4" /></>,
  cap: <path d="M2 9.5 12 5l10 4.5L12 14zM6 11.5V16c0 1.7 2.7 3 6 3s6-1.3 6-3v-4.5M22 9.5V15" />,
  tent: <path d="M12 4 2.5 20h19zM12 12l-4.5 8M12 12l4.5 8" />,
  moon: <path d="M20 14.5A8.5 8.5 0 1 1 9.5 4 7 7 0 0 0 20 14.5z" />,
  bookmark: <path d="M6 3.5h12V21l-6-4.5L6 21z" />,
  glove: <path d="M6 11.5V8a4 4 0 0 1 4-4h5a4 4 0 0 1 4 4v3.5a5 5 0 0 1-2 4V17H8.5v-1.5A4 4 0 0 1 6 11.5zM6 11.5h5a2.2 2.2 0 0 0 0-4.4M8.5 20.5H17" />,
  run: <><circle cx="15.5" cy="4.5" r="2" /><path d="M7 10.5 10 8l4 1-2.5 5 3.5 2.5V21M14 9l2 3h3.5M11 14.5 9.5 18H5" /></>,
  bolt: <path d="M13 2.5 5 13.5h6l-1 8 8.5-11.5h-6z" />,
  jump: <path d="M12 16V4M7 9l5-5 5 5M4 20.5h16" />,
  sit: <><circle cx="12" cy="5" r="2.5" /><path d="M12 10v5M12 10.5 6.5 15M12 10.5l5.5 4.5M4 20.5c2-3.5 5-4.5 8-4.5s6 1 8 4.5z" /></>,
  stretch: <><circle cx="17.5" cy="6.5" r="2" /><path d="M3 20.5h18M5 20.5c0-6 3-10 8-10l2.5 1M13 10.5 17 16" /></>,
  stopwatch: <><circle cx="12" cy="14" r="7.5" /><path d="M12 10v4l2.5 2M9.5 3h5" /></>,
  grid: <><rect x="4" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" /></>,
  chat: <path d="M4 5h16v11h-9l-5 4.5V16H4z" />,
  dojo: <path d="M2.5 10.5 12 4l9.5 6.5M5 9v11.5h14V9M9.5 20.5V14h5v6.5" />,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3.5 3.5 3.5 14.5 0 18M12 3c-3.5 3.5-3.5 14.5 0 18" /></>,
  tag: <><path d="M3.5 4v8l8.5 8.5 8-8L11.5 4z" /><path d="M7.5 8h.01" /></>,
  clipboard: <><rect x="5" y="5" width="14" height="16" rx="2" /><path d="M9 5V3h6v2M9 11h6M9 15h4" /></>,
  flag: <path d="M5 21V4h13l-3 4.5 3 4.5H5" />,
  lock: <><rect x="4.5" y="11" width="15" height="10" rx="2" /><path d="M8 11V7.5a4 4 0 0 1 8 0V11" /></>,
  book: <path d="M12 6.5C10 5 7 4.5 3 4.5V19c4 0 7 .5 9 2 2-1.5 5-2 9-2V4.5c-4 0-7 .5-9 2zM12 6.5V21" />,
  pin: <><path d="M12 21.5c-4.5-5-7-8.4-7-11.5a7 7 0 0 1 14 0c0 3.1-2.5 6.5-7 11.5z" /><circle cx="12" cy="10" r="2.5" /></>,
  image: <><rect x="3" y="4.5" width="18" height="15" rx="2" /><circle cx="8.5" cy="9.5" r="1.5" /><path d="m4 18 5.5-5 3.5 3 3-2.5 4.5 4" /></>,
  camera: <><path d="M3 8h4l1.5-3h7L17 8h4v12H3z" /><circle cx="12" cy="13.5" r="3.5" /></>,
  video: <path d="M3 6.5h12v11H3zM15 11l6-3.5v9L15 13" />,
  key: <><circle cx="8" cy="15.5" r="4.5" /><path d="M11.2 12.3 20 3.5M16 7.5l3 3" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m16.2 16.2 4.8 4.8" /></>,
  storage: <><ellipse cx="12" cy="6" rx="8" ry="3" /><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
  sliders: <><path d="M3 7h9M18 7h3M3 17h3M12 17h9" /><circle cx="15" cy="7" r="3" /><circle cx="9" cy="17" r="3" /></>,
  pencil: <path d="M4 20l1-4.5L16.5 4 20 7.5 8.5 19zM14 6.5l3.5 3.5" />,
  note: <path d="M19 12.5V21H4V4.5h9M9 15.5l.8-3.3L18 4l2.5 2.5-8.2 8.2z" />,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M8.5 21h7" /></>,
  stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
  box: <path d="M3 4h18v5H3zM5 9v11h14V9M10 13h4" />,
  wrench: <path d="M20.5 7.5a5 5 0 0 1-6.7 5.6L7 20l-3-3 6.9-6.8a5 5 0 0 1 5.6-6.7l-2.8 2.8 1.2 2.8 2.8 1.2z" />,
  chevron: <path d="m6 9.5 6 6 6-6" />,
  trash: <path d="M4 6.5h16M9 6.5V4h6v2.5M6 6.5 7 21h10l1-14.5M10 11v6M14 11v6" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  size = 24,
  className = "",
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`inline-block shrink-0 ${className}`}
      aria-hidden
    >
      {PATHS[name]}
    </svg>
  );
}

// The emoji that the standard event and session types are stored with, drawn.
// Only looked up when a type is shown: nothing stored changes, and an emoji
// that a club has picked itself stays that emoji.
const EMOJI_ICONS: Record<string, IconName> = {
  "🏆": "trophy",
  "👥": "people",
  "💪": "dumbbell",
  "🏋": "dumbbell",
  "✈": "suitcase",
  "🌴": "sun",
  "🎓": "cap",
  "⛺": "tent",
  "🎖": "belt",
  "🥋": "gi",
  "😴": "moon",
  "📌": "bookmark",
  "🥊": "glove",
  "🏃": "run",
  "⚡": "bolt",
  "🦘": "jump",
  "⏱": "stopwatch",
  "🧘": "sit",
  "🤸": "stretch",
  "📋": "clipboard",
  "🏷": "tag",
};

export function drawnIconFor(emoji: string | null | undefined): IconName | null {
  return EMOJI_ICONS[(emoji ?? "").replace(/\uFE0F/g, "")] ?? null;
}

// A type in a <select>, which can only hold text: the name, after the emoji
// if it is one that isn't drawn anywhere else either.
export function typeOptionLabel(icon: string | null | undefined, name: string) {
  return icon && !drawnIconFor(icon) ? `${icon} ${name}` : name;
}

// White on a type's own colour, or near-black where white would be hard to
// see (under 3:1, the least that an icon or a bold word needs).
export function inkOn(background: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(background.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? "#1c1917" : "#ffffff";
}

// The other way round: a type's own colour on white, or grey if it is so pale
// that it would hardly show.
export function inkOf(typeColour: string): string {
  return inkOn(typeColour) === "#ffffff" ? typeColour : "#57534e";
}
