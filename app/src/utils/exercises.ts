import type { ItemFields } from "../hooks/useSessionSaves";

// The most the server takes (api/src/routes/trainingModules.js).
export const MOST = {
  sets: 50,
  reps: 1000,
  duration_seconds: 6 * 60 * 60,
  distance_meters: 100000,
};
export type Amounts = Pick<ItemFields, keyof typeof MOST>;

const NO_AMOUNT: Amounts = {
  sets: null,
  reps: null,
  duration_seconds: null,
  distance_meters: null,
};
const USUAL_REST = 60; // seconds

export const newRest = (duration_seconds = USUAL_REST): ItemFields => ({
  ...newExercise(null),
  item_type: "rest",
  duration_seconds,
});

export const newExercise = (name: string | null, amounts: Partial<Amounts> = {}): ItemFields => ({
  item_type: "exercise",
  name,
  explanation: null,
  video_url: null,
  image_url: null,
  ...NO_AMOUNT,
  ...amounts,
});

const SECONDS = String.raw`(\d+)\s*s(?:ec(?:ond)?s?)?`;
const AMOUNT = new RegExp(
  String.raw`^(.*?)[\s,:–—-]*` +
    String.raw`(?:(?<!\d)(\d+)\s*[x×]\s*)?(?:` +
    String.raw`(?<!\d)(\d+)\s*min(?:ute)?s?(?:\s*${SECONDS})?` +
    String.raw`|(?<!\d)${SECONDS}` +
    String.raw`|(?<!\d)(\d+)\s*m(?:et(?:re|er)s?)?` +
    String.raw`|(?<!\d)(\d+)(\s*reps?)?)$`,
  "i"
);

// An exercise as a coach writes it down: "Mae-geri 3x10", "Plank 3 x 30 s",
// "Run 5 min", "Sprint 6 x 60 m", "Rest 1 min". What isn't clearly an amount
// belongs to the name: "Heian 5".
export function readExercise(text: string): ItemFields {
  const line = text.trim();
  if (/^rest$/i.test(line)) return newRest();
  const found = line.match(AMOUNT);
  if (!found) return newExercise(line);
  const [, name, sets, minutes, andSeconds, seconds, metres, reps, saysReps] = found;
  if (reps && !sets && !saysReps) return newExercise(line);

  const number = (digits?: string) => (digits ? Number(digits) : null);
  const time = Number(minutes ?? 0) * 60 + Number(andSeconds ?? seconds ?? 0);
  const amounts: Amounts = {
    sets: number(sets),
    reps: number(reps),
    duration_seconds: minutes || seconds ? time : null,
    distance_meters: number(metres),
  };
  const possible = (Object.keys(MOST) as (keyof typeof MOST)[]).every((key) => {
    const amount = amounts[key];
    return amount === null || (amount > 0 && amount <= MOST[key]);
  });
  if (!possible) return newExercise(line);
  if (/^rest$/i.test(name) && amounts.duration_seconds && !sets) {
    return newRest(amounts.duration_seconds);
  }
  return name ? newExercise(name, amounts) : newExercise(line);
}
