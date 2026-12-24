import clsx from "clsx";
import { Drumstick, Egg, Flame, Leaf, MapPin, ShieldAlert, UserCog, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import { rupees, type Profile } from "@/lib/client-api";

export const DIET_LABELS: Record<string, string> = {
  veg: "Pure Veg",
  jain: "Jain",
  eggetarian: "Eggetarian",
  nonveg: "Non-Veg",
};

const DIET_COLORS: Record<string, string> = {
  veg: "border-safe/40 bg-safe/10 text-emerald-300",
  jain: "border-amber-400/40 bg-amber-400/10 text-amber-200",
  eggetarian: "border-yellow-300/40 bg-yellow-300/10 text-yellow-200",
  nonveg: "border-red-400/40 bg-red-400/10 text-red-300",
};

const DIET_ICONS: Record<string, ReactNode> = {
  eggetarian: <Egg aria-hidden />,
  nonveg: <Drumstick aria-hidden />,
};

function Pill({ icon, className, children }: { icon?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <li
      className={clsx(
        "flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium [&_svg]:size-3.5",
        className ?? "border-white/10 bg-white/5 text-slate-300",
      )}
    >
      {icon}
      {children}
    </li>
  );
}

export function Navbar({ user, onEditProfile }: { user: Profile | null; onEditProfile: () => void }) {
  return (
    <header className="z-10 border-b border-white/10 bg-panel/70 px-3 py-3 backdrop-blur-md lg:px-5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-3 sm:gap-x-4">
        <div className="flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-xl bg-brand text-canvas">
            <Flame className="size-5" aria-hidden />
          </span>
          <h1 className="font-bold tracking-tight text-white sm:text-lg">Twiggy Genie</h1>
        </div>

        <p className="flex items-center gap-2 rounded-full border border-safe/30 bg-safe/10 px-2.5 py-1 text-xs font-medium text-emerald-300">
          <span className="size-2 rounded-full bg-safe motion-safe:animate-pulse" aria-hidden />
          MCP Ready <code className="font-mono text-emerald-200 max-[400px]:hidden">/mcp</code>
        </p>

        <button
          onClick={onEditProfile}
          disabled={!user}
          aria-label="Switch / Edit Profile"
          className="ml-auto flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm font-medium text-white transition-colors hover:border-brand hover:bg-brand/10 disabled:opacity-50 xl:order-last xl:ml-0"
        >
          <UserCog className="size-4 text-brand" aria-hidden />
          <span className="hidden sm:inline">Switch / Edit Profile</span>
        </button>

        <ul
          aria-label="Your profile"
          className="flex w-full items-center gap-2 overflow-x-auto [scrollbar-width:none] xl:ml-auto xl:w-auto"
        >
          {user ? (
            <>
              <Pill icon={DIET_ICONS[user.diet] ?? <Leaf aria-hidden />} className={DIET_COLORS[user.diet]}>
                {DIET_LABELS[user.diet] ?? user.diet}
              </Pill>
              <Pill
                icon={<ShieldAlert aria-hidden />}
                className={user.allergens.length > 0 ? "border-red-400/40 bg-red-400/10 text-red-300" : undefined}
              >
                Allergens: {user.allergens.join(", ") || "None"}
              </Pill>
              <Pill icon={<Wallet aria-hidden />}>Budget {rupees(user.budget)}</Pill>
              <Pill>{user.city}</Pill>
              <Pill icon={<MapPin aria-hidden />}>
                <span className="max-w-56 truncate" title={user.address}>
                  {user.address}
                </span>
              </Pill>
            </>
          ) : (
            <li className="h-6 w-72 rounded-full bg-white/5 motion-safe:animate-pulse" />
          )}
        </ul>
      </div>
    </header>
  );
}
