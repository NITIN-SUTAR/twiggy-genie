import clsx from "clsx";
import { Check, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { rupees, type Cart, type Order } from "@/lib/client-api";

const HIGH_VALUE_LIMIT = 2000;
const STEPS = [
  { status: "PLACED", label: "Placed" },
  { status: "ACCEPTED", label: "Accepted" },
  { status: "PREPARING", label: "Preparing" },
  { status: "OUT_FOR_DELIVERY", label: "On the way" },
  { status: "DELIVERED", label: "Delivered" },
];
const MAX_PAST_ORDERS = 5;

export const isActive = (order: Order) => !["DELIVERED", "CANCELLED"].includes(order.status);
const canCancel = (order: Order) => ["PLACED", "ACCEPTED"].includes(order.status);

interface OrderPanelProps {
  className?: string;
  cart: Cart | null;
  orders: Order[];
  error: string | null;
  onRefresh: () => Promise<void>;
  onClearCart: () => Promise<void>;
  onCancelOrder: (id: string) => Promise<void>;
}

export function OrderPanel({ className, cart, orders, error, onRefresh, onClearCart, onCancelOrder }: OrderPanelProps) {
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    await action();
    setBusy(false);
  };

  return (
    <aside aria-label="Cart and orders" className={clsx("min-h-0 flex-col gap-4 overflow-y-auto", className)}>
      {error && (
        <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-200">
          {error}
        </p>
      )}
      <CartCard cart={cart} busy={busy} onRefresh={() => run(onRefresh)} onClear={() => run(onClearCart)} />
      <OrderTracker orders={orders} busy={busy} onCancel={(id) => run(() => onCancelOrder(id))} />
    </aside>
  );
}

function CartCard({
  cart,
  busy,
  onRefresh,
  onClear,
}: {
  cart: Cart | null;
  busy: boolean;
  onRefresh: () => void;
  onClear: () => void;
}) {
  return (
    <section aria-label="Cart" className="glass p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-semibold text-white">Your cart</h2>
          {cart?.restaurant && (
            <p className="truncate text-sm text-slate-400">
              {cart.restaurant.name}, about {cart.restaurant.etaMinutes} min
            </p>
          )}
        </div>
        <button
          onClick={onRefresh}
          disabled={busy}
          aria-label="Refresh cart and orders"
          className="rounded-lg border border-white/10 p-2 text-slate-400 hover:border-brand hover:text-white disabled:opacity-50"
        >
          <RefreshCw className={clsx("size-4", busy && "motion-safe:animate-spin")} aria-hidden />
        </button>
      </div>

      {!cart ? (
        <div className="mt-4 h-24 rounded-xl bg-white/5 motion-safe:animate-pulse" />
      ) : cart.items.length === 0 ? (
        <p className="mt-4 text-sm text-slate-400">Your cart is empty. Ask Genie for something and it will show up here.</p>
      ) : (
        <>
          <ul className="mt-4 space-y-2.5 text-sm">
            {cart.items.map((item) => (
              <li key={item.dishId} className="flex items-center gap-2.5">
                <DietMark diet={item.diet} />
                <span className="min-w-0 flex-1 text-slate-200">{item.name}</span>
                <span className="shrink-0 text-slate-400">x {item.quantity}</span>
                <span className="w-16 shrink-0 text-right tabular-nums">{rupees(item.lineTotal)}</span>
              </li>
            ))}
          </ul>
          <dl className="mt-4 space-y-1.5 border-t border-white/10 pt-3 text-sm tabular-nums">
            <Row label="Subtotal" value={cart.subtotal} />
            <Row label="Delivery fee" value={cart.deliveryFee} />
            <div className="flex justify-between pt-1 text-base font-semibold text-white">
              <dt>Grand Total</dt>
              <dd>{rupees(cart.total)}</dd>
            </div>
          </dl>
          <HighValueMeter total={cart.total} />
          <button
            onClick={onClear}
            disabled={busy}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 py-2 text-sm font-medium text-slate-300 hover:border-red-400/50 hover:text-red-300 disabled:opacity-50"
          >
            <Trash2 className="size-4" aria-hidden />
            Clear Cart
          </button>
        </>
      )}
    </section>
  );
}

function Row({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex justify-between text-slate-400">
      <dt>{label}</dt>
      <dd>{rupees(value)}</dd>
    </div>
  );
}

/** The square-and-dot mark printed on food packaging in India. */
function DietMark({ diet }: { diet: string }) {
  const [label, color] =
    diet === "veg" ? ["Veg", "text-safe"] : diet === "nonveg" ? ["Non-veg", "text-red-500"] : ["Egg", "text-yellow-400"];
  return (
    <span role="img" aria-label={label} className={clsx("grid size-4 shrink-0 place-items-center rounded-sm border border-current", color)}>
      <span className="size-2 rounded-full bg-current" />
    </span>
  );
}

function HighValueMeter({ total }: { total: number }) {
  const exceeded = total > HIGH_VALUE_LIMIT;
  const percent = Math.min(100, (total / HIGH_VALUE_LIMIT) * 100);
  return (
    <div className="mt-4 text-xs">
      <div className="flex justify-between text-slate-400">
        <span>₹2,000 guardrail</span>
        <span className="tabular-nums">
          {rupees(total)} / {rupees(HIGH_VALUE_LIMIT)}
        </span>
      </div>
      <div
        role="meter"
        aria-label="₹2,000 guardrail"
        aria-valuemin={0}
        aria-valuemax={HIGH_VALUE_LIMIT}
        aria-valuenow={Math.min(total, HIGH_VALUE_LIMIT)}
        className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/10"
      >
        <div
          style={{ width: `${percent}%` }}
          className={clsx(
            "h-full rounded-full transition-[width] duration-500",
            exceeded ? "bg-red-500" : percent >= 75 ? "bg-brand" : "bg-safe",
          )}
        />
      </div>
      <p className={clsx("mt-1.5", exceeded ? "text-red-300" : "text-slate-500")}>
        {exceeded
          ? "Above the limit: this order needs a second confirmation."
          : "Orders above ₹2,000 need a second confirmation."}
      </p>
    </div>
  );
}

function OrderTracker({ orders, busy, onCancel }: { orders: Order[]; busy: boolean; onCancel: (id: string) => void }) {
  const active = orders.filter(isActive);
  const past = orders.filter((order) => !isActive(order)).slice(0, MAX_PAST_ORDERS);

  return (
    <section aria-label="Orders" className="glass p-4">
      <h2 className="font-semibold text-white">Order tracker</h2>
      {orders.length === 0 && (
        <p className="mt-3 text-sm text-slate-400">No orders yet. Once you confirm a bill, you can follow the order here.</p>
      )}

      {active.map((order) => (
        <article key={order.id} className="mt-4 rounded-xl border border-white/10 bg-canvas/50 p-3">
          <OrderSummary order={order} />
          <ProgressBar status={order.status} />
          {canCancel(order) && (
            <button
              onClick={() => onCancel(order.id)}
              disabled={busy}
              className="mt-4 w-full rounded-lg border border-red-400/40 py-1.5 text-sm font-medium text-red-300 hover:bg-red-400/10 disabled:opacity-50"
            >
              Cancel Order
            </button>
          )}
        </article>
      ))}

      {past.length > 0 && (
        <>
          <h3 className="mt-5 text-sm font-medium text-slate-400">Past orders</h3>
          <ul className="mt-2 divide-y divide-white/10">
            {past.map((order) => (
              <li key={order.id} className="py-2.5">
                <OrderSummary order={order} />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function OrderSummary({ order }: { order: Order }) {
  const time = new Date(order.createdAt).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <div className="flex items-start justify-between gap-3 text-sm">
      <div className="min-w-0">
        <p className="truncate font-medium text-slate-200">{order.items[0]?.restaurantName}</p>
        <p className="text-xs text-slate-400">
          {order.items.map((item) => `${item.quantity} x ${item.name}`).join(", ")}
        </p>
        <p className="mt-0.5 text-xs text-slate-500">{time}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className="font-medium tabular-nums text-white">{rupees(order.totalAmount)}</p>
        <p
          className={clsx(
            "text-xs font-medium",
            order.status === "CANCELLED" ? "text-red-300" : order.status === "DELIVERED" ? "text-emerald-300" : "text-brand",
          )}
        >
          {order.status.replaceAll("_", " ")}
        </p>
      </div>
    </div>
  );
}

function ProgressBar({ status }: { status: string }) {
  const current = STEPS.findIndex((step) => step.status === status);
  return (
    <div className="relative mt-4">
      {/* The line runs from the centre of the first dot to the centre of the last one. */}
      <div className="absolute inset-x-[10%] top-2.5 h-0.5 bg-white/10">
        <div
          style={{ width: `${(current / (STEPS.length - 1)) * 100}%` }}
          className="h-full bg-safe transition-[width] duration-1000"
        />
      </div>
      <ol className="relative grid grid-cols-5">
        {STEPS.map((step, index) => (
          <li
            key={step.status}
            aria-current={index === current ? "step" : undefined}
            className={clsx("flex flex-col items-center gap-1.5 text-center text-[11px]", index <= current ? "text-slate-200" : "text-slate-500")}
          >
            <span
              className={clsx(
                "grid size-5 place-items-center rounded-full border transition-colors duration-500",
                index < current && "border-safe bg-safe text-canvas",
                index === current && "border-brand bg-brand text-canvas motion-safe:animate-pulse",
                index > current && "border-white/20 bg-panel",
              )}
            >
              {index < current && <Check className="size-3" strokeWidth={3} aria-hidden />}
            </span>
            {step.label}
          </li>
        ))}
      </ol>
    </div>
  );
}
