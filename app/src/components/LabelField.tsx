import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { typeOptionLabel } from "./Icon";
import { Field } from "./ui";

// "Strength", "Technique": what a training session or programme is filed
// under, for whoever wants that. Nobody has to choose one.
export function LabelField({
  labels,
  value,
  onChange,
  saved,
}: {
  labels: { id: number; name: string; icon: string | null }[];
  value: number | null;
  onChange: (id: number | null) => void;
  // Nothing typed is lost by leaving for the page with the labels.
  saved: boolean;
}) {
  const { user } = useAuth();
  return (
    <div className="flex flex-col">
      <Field label="Label (optional)">
        <select
          value={value ?? ""}
          onChange={(e) => onChange(Number(e.target.value) || null)}
          className="min-h-[44px] rounded-xl border border-stone-300 px-3"
        >
          <option value="">No label</option>
          {labels.map((l) => (
            <option key={l.id} value={l.id}>
              {typeOptionLabel(l.icon, l.name)}
            </option>
          ))}
        </select>
      </Field>
      {saved && user?.is_admin && (
        <Link
          to="/admin/training-module-types"
          className="flex min-h-[44px] items-center self-start text-sm font-medium text-red-700"
        >
          Change the labels
        </Link>
      )}
    </div>
  );
}
