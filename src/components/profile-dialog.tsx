import clsx from "clsx";
import { X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { DIET_LABELS } from "@/components/navbar";
import { api, rupees, type Profile, type Session } from "@/lib/client-api";
import { DEMO_USERS } from "@/lib/demo-users";
import { DIETS } from "@/lib/guardrails";

const CITIES = ["Bengaluru", "Chennai", "Delhi", "Hyderabad", "Mumbai", "Pune"];
const COMMON_ALLERGENS = ["peanuts", "tree nuts", "dairy", "gluten", "soy", "eggs", "shellfish", "fish"];

const TABS = { demo: "Demo profiles", edit: "Edit profile", signup: "Sign Up", login: "Log In" };
type Tab = keyof typeof TABS;

interface ProfileDialogProps {
  session: Session;
  onSwitchDemo: (token: string) => Promise<void>;
  onLogin: (session: Session) => Promise<void>;
  onSaved: (user: Profile) => void;
  onClose: () => void;
}

export function ProfileDialog({ session, onSwitchDemo, onLogin, onSaved, onClose }: ProfileDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<Tab>("demo");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => dialog.current?.showModal(), []);

  function openTab(next: Tab) {
    setTab(next);
    setError(null);
  }

  /** Runs an action and shows its error inside the dialog. */
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  return (
    <dialog
      ref={dialog}
      aria-label="Switch or edit profile"
      onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && dialog.current?.close()}
      className="m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-lg rounded-2xl border border-white/10 bg-panel text-slate-200 backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <div className="p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-white">Your profile</h2>
          <button
            aria-label="Close"
            onClick={() => dialog.current?.close()}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>

        <div role="tablist" aria-label="Profile options" className="mt-4 flex gap-3 overflow-x-auto sm:gap-4 border-b border-white/10 [scrollbar-width:none]">
          {(Object.keys(TABS) as Tab[]).map((name) => (
            <button
              key={name}
              role="tab"
              aria-selected={tab === name}
              onClick={() => openTab(name)}
              className={clsx(
                "shrink-0 border-b-2 pb-2 text-sm font-medium",
                tab === name ? "border-brand text-white" : "border-transparent text-slate-400 hover:text-white",
              )}
            >
              {TABS[name]}
            </button>
          ))}
        </div>

        <div className="mt-5">
          {error && (
            <p role="alert" className="mb-4 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-200">
              {error}
            </p>
          )}

          {tab === "demo" && (
            <ul className="space-y-2">
              {DEMO_USERS.map((demo) => (
                <li key={demo.token}>
                  <button
                    disabled={busy}
                    aria-pressed={demo.token === session.token}
                    onClick={() =>
                      run(async () => {
                        await onSwitchDemo(demo.token);
                        dialog.current?.close();
                      })
                    }
                    className={clsx(
                      "w-full rounded-xl border px-4 py-3 text-left transition-colors hover:border-brand disabled:opacity-50",
                      demo.token === session.token ? "border-brand bg-brand/10" : "border-white/10 bg-white/5",
                    )}
                  >
                    <span className="block font-medium text-white">
                      {demo.label} ({demo.city})
                    </span>
                    <span className="text-sm text-slate-400">
                      {DIET_LABELS[demo.diet]}, budget {rupees(demo.budget)}, allergens: {demo.allergens.join(", ") || "None"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {tab === "edit" && (
            <ProfileForm
              key={session.token}
              user={session.user}
              busy={busy}
              onSubmit={(profile) =>
                run(async () => {
                  const { user } = await api<{ user: Profile }>("/api/me", session.token, { method: "PATCH", body: profile });
                  onSaved(user);
                  dialog.current?.close();
                })
              }
            />
          )}

          {(tab === "signup" || tab === "login") && (
            <AccountForm
              key={tab}
              mode={tab}
              busy={busy}
              onSubmit={(body) =>
                run(async () => {
                  await onLogin(await api<Session>(`/api/auth/${tab}`, undefined, { method: "POST", body }));
                  // A new account starts with the default profile, so the editor comes next.
                  if (tab === "signup") openTab("edit");
                  else dialog.current?.close();
                })
              }
            />
          )}
        </div>
      </div>
    </dialog>
  );
}

type EditableProfile = Pick<Profile, "diet" | "allergens" | "city" | "budget" | "address">;

function ProfileForm({
  user,
  busy,
  onSubmit,
}: {
  user: Profile;
  busy: boolean;
  onSubmit: (profile: EditableProfile) => void;
}) {
  const [diet, setDiet] = useState(user.diet);
  const [allergens, setAllergens] = useState(user.allergens);
  const [other, setOther] = useState("");

  const toggle = (allergen: string) =>
    setAllergens((list) => (list.includes(allergen) ? list.filter((a) => a !== allergen) : [...list, allergen]));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit({
      diet,
      allergens: [...allergens, ...other.split(",")].map((a) => a.trim()).filter(Boolean),
      city: String(form.get("city")),
      budget: Number(form.get("budget")),
      address: String(form.get("address")),
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset>
        <legend className="mb-1.5 text-sm text-slate-400">Diet</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {DIETS.map((value) => (
            <label
              key={value}
              className="cursor-pointer rounded-xl border border-white/10 bg-white/5 px-2 py-2 text-center text-sm has-checked:border-brand has-checked:bg-brand/15 has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-brand"
            >
              <input
                type="radio"
                name="diet"
                value={value}
                checked={diet === value}
                onChange={() => setDiet(value)}
                className="sr-only"
              />
              {DIET_LABELS[value]}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-1.5 text-sm text-slate-400">Allergens</legend>
        <div className="flex flex-wrap gap-2">
          {[...new Set([...COMMON_ALLERGENS, ...user.allergens])].map((allergen) => (
            <button
              key={allergen}
              type="button"
              aria-pressed={allergens.includes(allergen)}
              onClick={() => toggle(allergen)}
              className={clsx(
                "rounded-full border px-3 py-1 text-sm",
                allergens.includes(allergen)
                  ? "border-red-400/60 bg-red-400/15 text-red-200"
                  : "border-white/10 bg-white/5 text-slate-300",
              )}
            >
              {allergen}
            </button>
          ))}
        </div>
        <input
          value={other}
          onChange={(event) => setOther(event.target.value)}
          aria-label="Other allergens"
          placeholder="Others, separated by commas"
          className="field mt-2"
        />
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm text-slate-400">
          City
          <select name="city" defaultValue={user.city} className="field mt-1.5">
            {[...new Set([...CITIES, user.city])].map((city) => (
              <option key={city}>{city}</option>
            ))}
          </select>
        </label>
        <label className="text-sm text-slate-400">
          Budget (₹)
          <input name="budget" type="number" min={1} max={1_000_000} step={1} required defaultValue={user.budget} className="field mt-1.5" />
        </label>
      </div>

      <label className="block text-sm text-slate-400">
        Delivery address
        <input name="address" required maxLength={300} defaultValue={user.address} className="field mt-1.5" />
      </label>

      <button disabled={busy} className="btn-primary w-full">
        {busy ? "Saving..." : "Save profile"}
      </button>
    </form>
  );
}

function AccountForm({
  mode,
  busy,
  onSubmit,
}: {
  mode: "signup" | "login";
  busy: boolean;
  onSubmit: (body: Record<string, FormDataEntryValue>) => void;
}) {
  const isSignup = mode === "signup";
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(Object.fromEntries(new FormData(event.currentTarget)));
      }}
      className="space-y-4"
    >
      {isSignup && (
        <label className="block text-sm text-slate-400">
          Name
          <input name="name" required maxLength={100} autoComplete="name" className="field mt-1.5" />
        </label>
      )}
      <label className="block text-sm text-slate-400">
        Email
        <input name="email" type="email" required autoComplete="email" className="field mt-1.5" />
      </label>
      <label className="block text-sm text-slate-400">
        {isSignup ? "Password (at least 8 characters)" : "Password"}
        <input
          name="password"
          type="password"
          required
          minLength={isSignup ? 8 : undefined}
          autoComplete={isSignup ? "new-password" : "current-password"}
          className="field mt-1.5"
        />
      </label>
      <button disabled={busy} className="btn-primary w-full">
        {isSignup ? "Create account" : "Log in"}
      </button>
    </form>
  );
}
