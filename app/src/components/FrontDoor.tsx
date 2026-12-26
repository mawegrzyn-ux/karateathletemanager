import type { PropsWithChildren, ReactNode } from "react";

// Everything in front of the login: whose app this is first, then what the
// page is for, then the form. The icon is the one an admin set under More ›
// App icon.
export function FrontDoor({
  title,
  note,
  children,
}: PropsWithChildren<{ title: string; note?: ReactNode }>) {
  return (
    <div className="mx-auto flex min-h-full w-full max-w-md flex-col justify-center gap-6 p-6 pt-[calc(1.5rem+env(safe-area-inset-top))]">
      <div className="flex items-center gap-3">
        <img
          src="/api/public/branding/icon-192.png"
          alt=""
          className="h-14 w-14 rounded-xl"
        />
        <span className="font-display text-xl font-medium text-stone-900">
          Nada Karate
        </span>
      </div>
      <div className="flex flex-col gap-2">
        <h1 className="text-[1.75rem] font-bold leading-tight text-stone-900">
          {title}
        </h1>
        {note && <p className="text-stone-700">{note}</p>}
      </div>
      {children}
    </div>
  );
}
