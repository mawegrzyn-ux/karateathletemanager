import { useEffect, useState } from "react";
import { ApiError, useApi } from "../hooks/useApi";
import { Toast } from "./ui";

// A link that lets several people in until it's revoked, such as a club's
// join link. `key` is what the server calls its token.
export function useSharedToken(endpoint: string, key: string) {
  const api = useApi();
  // Not known yet, none, or the token.
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<unknown>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let wanted = true;
    setToken(undefined);
    setError(null);
    api
      .get<Record<string, string | null>>(endpoint)
      .then((res) => wanted && setToken(res[key]))
      .catch((err) => wanted && setError(err));
    return () => {
      wanted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint, key, tries]);

  return {
    token,
    loading: token === undefined && error === null,
    failed: error !== null,
    refused: error instanceof ApiError && error.status === 403,
    reload: () => setTries((n) => n + 1),
    async generate() {
      setToken((await api.post<Record<string, string>>(endpoint, {}))[key]);
    },
    async revoke() {
      await api.del(endpoint);
      setToken(null);
    },
  };
}

export function ShareLink({
  url,
  onRegenerate,
  onRevoke,
}: {
  url: string;
  onRegenerate?: () => void;
  onRevoke: () => void;
}) {
  const [toast, setToast] = useState<string | null>(null);

  function showToast(message: string) {
    setToast(message);
    setTimeout(() => setToast(null), 2500);
  }

  function copy() {
    navigator.clipboard
      .writeText(url)
      .then(() => showToast("Link copied"))
      .catch(() => showToast("Couldn't copy link"));
  }

  return (
    <div className="flex flex-col">
      <div className="flex gap-2">
        <input
          readOnly
          aria-label="Link"
          value={url}
          onFocus={(e) => e.target.select()}
          className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-stone-300 bg-white px-3 text-sm"
        />
        <button
          type="button"
          onClick={copy}
          className="min-h-[44px] rounded-xl border border-stone-300 px-4 font-medium"
        >
          Copy
        </button>
      </div>
      <div className="flex gap-6">
        {onRegenerate && (
          <button
            type="button"
            onClick={onRegenerate}
            className="min-h-[44px] font-medium text-stone-600"
          >
            Regenerate
          </button>
        )}
        <button
          type="button"
          onClick={onRevoke}
          className="min-h-[44px] font-medium text-red-700"
        >
          Revoke
        </button>
      </div>
      {toast && <Toast message={toast} />}
    </div>
  );
}
