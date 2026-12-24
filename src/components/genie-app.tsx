"use client";

import { useChat } from "@ai-sdk/react";
import clsx from "clsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChatPanel, type Suggestion } from "@/components/chat-panel";
import { Navbar } from "@/components/navbar";
import { isActive, OrderPanel } from "@/components/order-panel";
import { ProfileDialog } from "@/components/profile-dialog";
import { api, ApiError, type Cart, type Order, type Profile, type Session } from "@/lib/client-api";
import { DEMO_USERS } from "@/lib/demo-users";

const TOKEN_KEY = "twiggy-token";
const POLL_MS = 10_000;

const loginDemo = (token: string) => api<Session>("/api/auth/demo", undefined, { method: "POST", body: { token } });

/** Returns the session from the last visit, or the first demo profile. */
async function restoreSession(): Promise<Session> {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) {
    try {
      return { token, ...(await api<{ user: Profile }>("/api/me", token)) };
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error;
    }
  }
  return loginDemo(DEMO_USERS[0].token);
}

export function GenieApp() {
  const [session, setSession] = useState<Session | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [tab, setTab] = useState<"chat" | "orders">("chat");
  const [dialogOpen, setDialogOpen] = useState(false);
  const token = useRef("");
  const lastRefresh = useRef(0);

  const refresh = useCallback(async () => {
    // Only the newest request may update the screen: older ones can finish later or belong to another user.
    const id = ++lastRefresh.current;
    try {
      const [nextCart, history] = await Promise.all([
        api<Cart>("/api/cart", token.current),
        api<{ orders: Order[] }>("/api/orders", token.current),
      ]);
      if (id !== lastRefresh.current) return;
      setCart(nextCart);
      setOrders(history.orders);
      setPanelError(null);
    } catch (error) {
      if (id === lastRefresh.current) setPanelError((error as Error).message);
    }
  }, []);

  const { messages, setMessages, sendMessage, regenerate, stop, status, error, clearError } = useChat({
    id: "genie", // without an id useChat makes a random one, which Next.js does not allow while prerendering
    onFinish: () => void refresh(),
  });

  const startSession = useCallback(
    (next: Session) => {
      token.current = next.token;
      localStorage.setItem(TOKEN_KEY, next.token);
      setSession(next);
      setCart(null);
      setOrders([]);
      setMessages([]);
      clearError();
      void refresh();
    },
    [clearError, refresh, setMessages],
  );

  useEffect(() => {
    let ignore = false;
    restoreSession()
      .then((restored) => {
        if (!ignore) startSession(restored);
      })
      .catch((err: Error) => {
        if (!ignore) setSessionError(err.message);
      });
    return () => {
      ignore = true;
    };
  }, [startSession]);

  const hasActiveOrder = orders.some(isActive);
  useEffect(() => {
    if (!hasActiveOrder) return;
    const timer = setInterval(refresh, POLL_MS);
    return () => clearInterval(timer);
  }, [hasActiveOrder, refresh]);

  const authorization = () => ({ headers: { Authorization: `Bearer ${token.current}` } });

  async function switchToDemo(demoToken: string) {
    await stop();
    startSession(await loginDemo(demoToken));
  }

  async function sendSuggestion({ text, needsPeanutAllergy }: Suggestion) {
    const hasPeanutAllergy = session?.user.allergens.some((allergen) => /peanut|groundnut/.test(allergen));
    if (needsPeanutAllergy && !hasPeanutAllergy) {
      try {
        await switchToDemo("demo-allergy-token");
      } catch (err) {
        setPanelError((err as Error).message);
        return;
      }
    }
    void sendMessage({ text }, authorization());
  }

  /** Runs a cart or order action and then reloads the panel. */
  async function runAction(path: string, method: string) {
    try {
      await api(path, token.current, { method });
      await refresh();
    } catch (err) {
      await refresh();
      setPanelError((err as Error).message);
    }
  }

  const itemCount = cart?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0;

  return (
    <div className="flex h-dvh flex-col">
      <Navbar user={session?.user ?? null} onEditProfile={() => setDialogOpen(true)} />

      {sessionError ? (
        <main className="grid flex-1 place-items-center p-4">
          <div role="alert" className="glass max-w-md p-6 text-center">
            <p className="font-semibold text-white">Twiggy Genie could not start</p>
            <p className="mt-2 text-sm text-slate-400">{sessionError}</p>
            <button className="btn-primary mt-4" onClick={() => window.location.reload()}>
              Try again
            </button>
          </div>
        </main>
      ) : (
        <>
          <div role="tablist" aria-label="Panels" className="mx-3 mt-3 grid grid-cols-2 gap-1 rounded-xl bg-white/5 p-1 lg:hidden">
            {(["chat", "orders"] as const).map((name) => (
              <button
                key={name}
                role="tab"
                aria-selected={tab === name}
                onClick={() => setTab(name)}
                className={clsx(
                  "rounded-lg py-2 text-sm font-medium",
                  tab === name ? "bg-brand text-canvas" : "text-slate-400",
                )}
              >
                {name === "chat" ? "Chat" : `Cart & orders${itemCount > 0 ? ` (${itemCount})` : ""}`}
              </button>
            ))}
          </div>

          <main className="grid min-h-0 flex-1 gap-4 p-3 lg:grid-cols-[65fr_35fr] lg:p-4">
            <ChatPanel
              className={clsx("lg:flex", tab === "chat" ? "flex" : "hidden")}
              user={session?.user ?? null}
              messages={messages}
              status={status}
              error={error}
              onSend={(text) => void sendMessage({ text }, authorization())}
              onSuggestion={sendSuggestion}
              onRetry={() => void regenerate(authorization())}
              onStop={() => void stop()}
              onNewChat={() => {
                setMessages([]);
                clearError();
              }}
            />
            <OrderPanel
              className={clsx("lg:flex", tab === "orders" ? "flex" : "hidden")}
              cart={cart}
              orders={orders}
              error={panelError}
              onRefresh={refresh}
              onClearCart={() => runAction("/api/cart", "DELETE")}
              onCancelOrder={(id) => runAction(`/api/orders/${id}/cancel`, "POST")}
            />
          </main>
        </>
      )}

      {dialogOpen && session && (
        <ProfileDialog
          session={session}
          onSwitchDemo={switchToDemo}
          onLogin={async (next) => {
            await stop();
            startSession(next);
          }}
          onSaved={(user) => {
            setSession({ ...session, user });
            void refresh();
          }}
          onClose={() => setDialogOpen(false)}
        />
      )}
    </div>
  );
}
