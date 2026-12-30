import { useState } from "react";
import { createPortal } from "react-dom";
import { extractYouTubeId, RichText } from "./ui";
import { useEscape } from "../hooks/useEscape";

// One step in a playback run - always one exercise's worth of content,
// already flattened from whatever the underlying itinerary item actually
// links to (a single exercise via training_module_item_id, every exercise
// in a whole session via training_module_id, or - for a plain item with
// neither - a fallback built from the item's own title/notes). See
// buildPlaybackSteps in Schedule.tsx for how this list gets built.
export interface PlaybackStep {
  key: string;
  itemId: number;
  name: string;
  measurement: string | null;
  video_url: string | null;
  image_url: string | null;
  explanation: string | null;
}

// Full-screen "follow along" mode for a training schedule item's
// itinerary: one exercise per screen (title, measurement, a large
// video/image, then description) with one main button that ticks it and goes
// on, and an arrow either side that only moves. Unlike the small inline thumbnail used
// elsewhere (ExerciseMediaBox - compact since it's one of several rows in
// a list), this is the sole content on screen, so a YouTube link gets a
// real embedded player here instead of a thumbnail-and-link-out.
export function PlaybackPlayer({
  steps,
  initialIndex = 0,
  canComplete,
  isDone = () => false,
  onClose,
  onComplete,
}: {
  steps: PlaybackStep[];
  initialIndex?: number;
  canComplete: boolean;
  isDone?: (itemId: number) => boolean;
  onClose: () => void;
  onComplete: (itemId: number) => void;
}) {
  const [index, setIndex] = useState(initialIndex);
  const [passed, setPassed] = useState<string[]>([]);
  useEscape(true, onClose);
  const step = steps[index];
  if (!step) return null;

  const isFirst = index === 0;
  const isLast = index === steps.length - 1;
  const youTubeId = step.video_url ? extractYouTubeId(step.video_url) : null;

  function goTo(next: number) {
    setIndex(Math.max(0, Math.min(steps.length - 1, next)));
  }

  // Going through a finished session again changes nothing.
  const ticked = (s: PlaybackStep) => isDone(s.itemId) || passed.includes(s.key);
  const marks = canComplete && !ticked(step);

  function goOn() {
    if (marks) {
      // One item in the timetable can be a whole session, with a step for each
      // exercise but a single mark: that's for the last of them.
      if (steps[index + 1]?.itemId === step.itemId) {
        setPassed((prev) => [...prev, step.key]);
      } else {
        onComplete(step.itemId);
      }
    }
    if (isLast) onClose();
    else goTo(index + 1);
  }

  // Portaled straight to <body> rather than rendered in place: this opens
  // from deep inside the event detail Drawer, which applies its own
  // translate-x transform while open - any CSS transform on an ancestor
  // establishes a new containing block for `position: fixed` descendants,
  // so without the portal this "full screen" overlay would actually be
  // sized/positioned relative to the Drawer's box instead of the real
  // viewport.
  return createPortal(
    <div className="fixed inset-0 z-[60] flex flex-col bg-white">
      <div className="mx-auto flex w-full max-w-2xl items-center justify-between px-2 pt-[calc(0.5rem+env(safe-area-inset-top))]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="flex h-12 w-12 items-center justify-center text-2xl text-stone-600"
        >
          ✕
        </button>
        <span className="font-display text-2xl font-medium text-stone-900">
          {index + 1} / {steps.length}
        </span>
        <span className="w-12" />
      </div>
      {/* The same in a picture: green is done, black is where you are. */}
      <div aria-hidden className="mx-auto flex w-full max-w-2xl gap-1 px-4 pt-1">
        {steps.map((s, i) => (
          <span
            key={s.key}
            className={`h-1.5 flex-1 rounded-full ${
              i === index
                ? "bg-stone-900"
                : canComplete && ticked(s)
                ? "bg-green-700"
                : "bg-stone-200"
            }`}
          />
        ))}
      </div>

      {/* Read from the floor, with the phone an arm's length away: the
          amount is the one thing people look back for. Each exercise starts
          at the top, however far the last one was scrolled. */}
      <div
        key={step.key}
        className="mx-auto w-full max-w-2xl flex-1 overflow-y-auto px-4 pb-4 pt-6"
      >
        <h2 className="font-sans text-[1.75rem] font-bold normal-case leading-tight tracking-normal text-stone-900">
          {step.name}
        </h2>
        {step.measurement && (
          <p
            className={`mt-3 font-display font-medium leading-none text-stone-900 ${
              // "3 × 1 min 30 s" on one line too.
              step.measurement.length > 10
                ? "text-[min(3.5rem,14vw)]"
                : "text-[min(5rem,20vw)]"
            }`}
          >
            {step.measurement}
          </p>
        )}

        {youTubeId ? (
          <div className="mt-5 aspect-video w-full overflow-hidden rounded-xl bg-black">
            <iframe
              key={youTubeId}
              src={`https://www.youtube.com/embed/${youTubeId}`}
              title={step.name}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
              className="h-full w-full"
            />
          </div>
        ) : step.video_url ? (
          // eslint-disable-next-line jsx-a11y/media-has-caption
          <video
            key={step.video_url}
            src={step.video_url}
            controls
            className="mt-5 aspect-video w-full rounded-xl bg-black object-contain"
          />
        ) : step.image_url ? (
          <img
            key={step.image_url}
            src={step.image_url}
            alt={step.name}
            className="mt-5 w-full rounded-xl object-cover"
          />
        ) : null}

        <RichText html={step.explanation} className="mt-5 text-lg text-stone-900" />
      </div>

      <div className="mx-auto flex w-full max-w-2xl items-center gap-2 border-t border-stone-200 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-4">
        <button
          type="button"
          disabled={isFirst}
          onClick={() => goTo(index - 1)}
          aria-label="Back"
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl text-3xl text-stone-900 disabled:opacity-30"
        >
          ‹
        </button>
        <button
          type="button"
          onClick={goOn}
          className="flex min-h-[56px] flex-1 items-center justify-center rounded-xl bg-red-600 text-lg font-medium text-white"
        >
          {marks
            ? isLast
              ? "✓ Done, finish"
              : "✓ Done, next"
            : isLast
            ? "Finish"
            : "Next"}
        </button>
        {/* Past an exercise without ticking it. */}
        {marks && !isLast ? (
          <button
            type="button"
            onClick={() => goTo(index + 1)}
            aria-label="Skip"
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl text-3xl text-stone-900"
          >
            ›
          </button>
        ) : (
          <span className="w-14 shrink-0" />
        )}
      </div>
    </div>,
    document.body
  );
}
