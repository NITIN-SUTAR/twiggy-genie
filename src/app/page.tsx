"use client";

import { useChat } from "@ai-sdk/react";
import {
  getToolName,
  isTextUIPart,
  isToolUIPart,
  type ChatStatus,
  type DynamicToolUIPart,
  type ToolUIPart,
  type UIMessage,
} from "ai";
import clsx from "clsx";
import { useCallback, useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowRight,
  BellRing,
  ChefHat,
  Check,
  ChevronDown,
  Clock,
  Compass,
  Copy,
  Flame,
  FlaskConical,
  Link2,
  MapPin,
  MessageCircle,
  Mic,
  MicOff,
  Minus,
  Plus,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Square,
  UtensilsCrossed,
  UserCog,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from "lucide-react";
import { api, ApiError, errorText, rupees, type Cart, type Order, type Profile, type Session } from "@/lib/client-api";
import { DEMO_USERS } from "@/lib/demo-users";
import { DIETS } from "@/lib/guardrails";

type ViewTab = "chat" | "explore" | "orders";
type ExploreFilter = "all" | "veg" | "spicy" | "cheap";
interface DishInfo {
  id: string;
  name: string;
  price: number;
  diet: string;
  spiceLevel: string;
  allergens: string[];
}

interface RestaurantHit {
  id: string;
  name: string;
  cuisine: string;
  city: string;
  rating: number;
  prepTime: number;
  distanceKm: number;
  etaMinutes: number;
  isOpen: boolean;
  description?: string;
  sampleDishes: DishInfo[];
  dishes?: DishInfo[];
  items?: DishInfo[];
  dishesHiddenForSafety?: number;
}

/** Safe dish array on a restaurant, tolerant of the sampleDishes/dishes/items field name. */
function getDishes(restaurant: RestaurantHit): RestaurantHit["sampleDishes"] {
  return restaurant.sampleDishes ?? restaurant.dishes ?? restaurant.items ?? [];
}

const TOKEN_KEY = "twiggy-token";
const POLL_MS = 10_000;
const HIGH_VALUE_LIMIT = 2000;
const MCP_ENDPOINT = "https://twiggy-genie-nitin.vercel.app/mcp";

const STEPS = [
  { status: "PLACED", label: "Placed" },
  { status: "ACCEPTED", label: "Accepted" },
  { status: "PREPARING", label: "Preparing" },
  { status: "OUT_FOR_DELIVERY", label: "On the way" },
  { status: "DELIVERED", label: "Delivered" },
];
const isActive = (order: Order) => !["DELIVERED", "CANCELLED"].includes(order.status);
const canCancel = (order: Order) => ["PLACED", "ACCEPTED"].includes(order.status);

const DIET_LABELS: Record<string, string> = {
  veg: "Pure Veg",
  jain: "Jain",
  eggetarian: "Eggetarian",
  nonveg: "Non-Veg",
};

const loginDemo = (token: string) => api<Session>("/api/auth/demo", undefined, { method: "POST", body: { token } });

const CART_CACHE_KEY = "twiggy_cached_cart";
const RESTAURANTS_CACHE_KEY = "twiggy_cached_restaurants";

function readCartCache(): Cart | null {
  try {
    const raw = localStorage.getItem(CART_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Cart) : null;
  } catch {
    return null;
  }
}

function writeCartCache(cart: Cart | null) {
  try {
    if (cart) localStorage.setItem(CART_CACHE_KEY, JSON.stringify(cart));
    else localStorage.removeItem(CART_CACHE_KEY);
  } catch {
    // Storage may be unavailable; caching is best-effort.
  }
}

function readRestaurantsCache(): RestaurantHit[] {
  try {
    const raw = localStorage.getItem(RESTAURANTS_CACHE_KEY);
    const parsed = raw ? (JSON.parse(raw) as RestaurantHit[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeRestaurantsCache(restaurants: RestaurantHit[]) {
  try {
    localStorage.setItem(RESTAURANTS_CACHE_KEY, JSON.stringify(restaurants));
  } catch {
    // Storage may be unavailable; caching is best-effort.
  }
}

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

function istGreeting(): string {
  const hour = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" })).getHours();
  if (hour < 12) return "Good morning · Ready when you are";
  if (hour < 17) return "Good afternoon · Ready when you are";
  if (hour < 20) return "Good evening · Ready when you are";
  return "Good night · Ready when you are";
}

function stripMarkdown(text: string): string {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/#{1,6}\s?/g, "")
    .replace(/\*\*|__/g, "")
    .replace(/\*|_/g, "")
    .replace(/`{1,3}/g, "")
    .replace(/^>\s?/gm, "")
    .replace(/\n+/g, " ")
    .trim();
}

interface Suggestion {
  label: string;
  text: string;
}

const SUGGESTIONS: Suggestion[] = [
  { label: "🌶️ Something spicy", text: "Something spicy under ₹300" },
  { label: "⚖️ Compare under ₹300", text: "Compare the best dishes under ₹300" },
  { label: "⏱️ In 30 mins", text: "In 30 mins" },
  { label: "🍱 Build Full Meal Combo", text: "Search restaurants in my city and build me a complete meal combo (1 main dish + 1 side or drink from the same restaurant) within my budget and diet rules." },
];

const INPUT_PLACEHOLDERS = [
  "Ask Genie to find food, edit your cart or track an order…",
];

const EXPLORE_FILTERS: { id: ExploreFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "veg", label: "Veg" },
  { id: "spicy", label: "Spicy" },
  { id: "cheap", label: "Under ₹300" },
];

type ToolPart = ToolUIPart | DynamicToolUIPart;

type Recognizer = {
  lang: string;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((ev: unknown) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
};
type RecognizerCtor = new () => Recognizer;

export default function Home() {
  // Deterministic server-safe initial state (identical on server and client).
  const [session, setSession] = useState<Session | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [groupOrder, setGroupOrder] = useState<GroupOrderState>({
    active: false,
    participants: [],
    inviteUrl: null,
  });
  const [friendAdding, setFriendAdding] = useState(false);
  const [joinedBanner, setJoinedBanner] = useState(false);
  const [joinName, setJoinName] = useState("");
  const [showJoinGroupModal, setShowJoinGroupModal] = useState(false);
  const [pendingGroupId, setPendingGroupId] = useState<string | null>(null);
  const [friendPicks, setFriendPicks] = useState<Record<string, string>>({});
  const [copiedLink, setCopiedLink] = useState(false);
  const [refreshingCart, setRefreshingCart] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [mcpModalOpen, setMcpModalOpen] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState("");
  const [mounted, setMounted] = useState(false);
  const [tab, setTab] = useState<ViewTab>("chat");
  const [restaurants, setRestaurants] = useState<RestaurantHit[]>([]);
  const [restaurantQuery, setRestaurantQuery] = useState("");
  const [exploreFilter, setExploreFilter] = useState<ExploreFilter>("all");
  const [restaurantLoading, setRestaurantLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [authToast, setAuthToast] = useState<string | null>(null);
  const [cityMenuOpen, setCityMenuOpen] = useState(false);

  // Client-only values computed during render based on mount state.
  const greeting = mounted ? istGreeting() : "";
  const micSupported = mounted ? (() => {
    if (typeof window === "undefined") return false;
    const win = window as unknown as { SpeechRecognition?: RecognizerCtor; webkitSpeechRecognition?: RecognizerCtor };
    return Boolean(win.SpeechRecognition ?? win.webkitSpeechRecognition);
  })() : false;

  const token = useRef("");
  const lastRefresh = useRef(0);
  const voiceTranscriptRef = useRef("");
  const recognitionRef = useRef<Recognizer | null>(null);

  const refresh = useCallback(async () => {
    // Never hit /api/cart or /api/orders before a Bearer token is available (avoids 401 spam on mount).
    if (!token.current) return;
    const id = ++lastRefresh.current;
    try {
      const [nextCart, history] = await Promise.all([
        api<Cart>("/api/cart", token.current),
        api<{ orders: Order[] }>("/api/orders", token.current),
      ]);
      if (id !== lastRefresh.current) return;
      setCart(nextCart);
      setOrders(history.orders);
    } catch {
      // Cart/orders refresh failures are non-fatal; the next poll retries automatically.
    }
  }, []);

  const {
    messages,
    setMessages,
    sendMessage,
    stop,
    status,
    error,
    clearError,
  } = useChat({
    id: "genie",
    onFinish: () => void refresh(),
  });

  const authorization = () => ({ headers: { Authorization: `Bearer ${token.current}` } });

  const handleSend = useCallback(
    (text: string) => {
      void sendMessage({ text }, authorization());
    },
    [sendMessage],
  );

  // Re-send the most recent user message in 1 click, keeping full chat history.
  const retryLastUserMessage = useCallback(() => {
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (!lastUser) return;
    const text = lastUser.parts.filter(isTextUIPart).map((p) => p.text).join("\n\n");
    if (text.trim()) void sendMessage({ text }, authorization());
  }, [messages, sendMessage]);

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

  /** Loads me/cart/orders/restaurants in parallel and caches cart+restaurants for instant re-mount. */
  const loadInitialData = useCallback(
    async (authToken: string) => {
      const [meResult, cartResult, ordersResult, restaurantsResult] = await Promise.allSettled([
        api<{ user: Profile }>("/api/me", authToken),
        api<Cart>("/api/cart", authToken),
        api<{ orders: Order[] }>("/api/orders", authToken),
        api<RestaurantHit[] | { results: RestaurantHit[] }>("/api/restaurants", authToken),
      ]);
      if (meResult.status === "fulfilled") setSession((prev) => (prev ? { ...prev, user: meResult.value.user } : prev));
      if (cartResult.status === "fulfilled") {
        setCart(cartResult.value);
        writeCartCache(cartResult.value);
      }
      if (ordersResult.status === "fulfilled") setOrders(ordersResult.value.orders);
      if (restaurantsResult.status === "fulfilled") {
        const list = Array.isArray(restaurantsResult.value)
          ? restaurantsResult.value
          : restaurantsResult.value.results ?? [];
        setRestaurants(list);
        writeRestaurantsCache(list);
      }
    },
    [],
  );

  // Single mount effect: populate client-only values after hydration.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
    let ignore = false;
    restoreSession()
      .then((restored) => {
        if (ignore) return;
        startSession(restored);
        // Stale-while-revalidate: hydrate instantly from the cache, then refresh in the background.
        const cachedCart = readCartCache();
        const cachedRestaurants = readRestaurantsCache();
        if (cachedCart) setCart(cachedCart);
        if (cachedRestaurants.length > 0) setRestaurants(cachedRestaurants);
        void loadInitialData(restored.token);
      })
      .catch((err: Error) => {
        if (!ignore) setSessionError(err.message);
      });
    return () => {
      ignore = true;
    };
  }, [startSession, loadInitialData]);

  const hasActiveOrder = orders.some(isActive);
  useEffect(() => {
    if (!hasActiveOrder) return;
    const timer = setInterval(refresh, POLL_MS);
    return () => clearInterval(timer);
  }, [hasActiveOrder, refresh]);

  // Host: auto-poll the shared group every 3s so a joined friend's name appears live.
  useEffect(() => {
    if (!groupOrder.active) return;
    const timer = setInterval(() => void syncGroupParticipants(), 3000);
    return () => clearInterval(timer);
  }, [groupOrder.active]);

  async function switchToDemo(demoToken: string) {
    await stop();
    startSession(await loginDemo(demoToken));
    // Refresh the Explore feed immediately with the new profile's bearer token when on Explore.
    if (tab === "explore") void searchRestaurants(restaurantQuery, exploreFilter);
  }

  async function sendSuggestion(suggestion: Suggestion) {
    const hasPeanutAllergy = session?.user.allergens.some((allergen) => /peanut|groundnut/.test(allergen));
    if (suggestion.text.includes("peanut") && !hasPeanutAllergy) {
      try {
        await switchToDemo("demo-allergy-token");
      } catch {
        return;
      }
    }
    void handleSend(suggestion.text);
  }

  async function runAction(path: string, method: string) {
    try {
      await api(path, token.current, { method });
      await refresh();
    } catch {
      await refresh();
    }
  }

  /** Adjusts one cart line via POST /api/cart/item with instant optimistic UI and no blocking lock.
   * `delta` is +1 (add) or -1 (remove one). The server treats quantity as a delta where
   * 0 removes the dish, so we never send a negative delta that would wipe a multi-item line. */
  function adjustQuantity(dishId: string, delta: number) {
    const current = cart?.items.find((item) => item.dishId === dishId)?.quantity ?? 0;
    if (current === 0) return;
    const nextQuantity = Math.max(0, current + delta);
    // Send 0 to remove when it hits zero, else the safe delta (+1/-1). Never a negative quantity.
    const quantity = nextQuantity === 0 ? 0 : delta;

    // Optimistic + synchronous: update quantity/lineTotal/subtotal/total in the same tick.
    setCart((prev) => {
      if (!prev) return prev;
      const items = prev.items
        .map((item) => (item.dishId === dishId ? { ...item, quantity: nextQuantity, lineTotal: item.price * nextQuantity } : item))
        .filter((item) => item.quantity > 0);
      const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
      return { ...prev, items, subtotal, total: subtotal + prev.deliveryFee };
    });

    // Fire-and-forget sync; roll back by refetching only if the server rejects.
    void api<Cart>("/api/cart/item", token.current, { method: "POST", body: { dishId, quantity } })
      .catch(() => {
        void refresh();
      });
  }

  /** Browses safe restaurants via GET /api/restaurants (Bearer token required). */
  async function searchRestaurants(query: string, filter: ExploreFilter) {
    setRestaurantLoading(true);
    try {
      const params = new URLSearchParams();
      // Only include non-empty filters; "All" omits query/maxPrice/spiceLevel/vegOnly entirely.
      if (query.trim()) params.set("query", query.trim());
      if (filter === "veg") params.set("vegOnly", "true");
      else if (filter === "spicy") params.set("spiceLevel", "spicy");
      else if (filter === "cheap") params.set("maxPrice", "300");
      const data = await api<RestaurantHit[] | { results: RestaurantHit[]; hint?: string | null }>(
        `/api/restaurants?${params.toString()}`,
        token.current,
      );
      // Normalize whether the endpoint returned a bare array or { results, hint }.
      const list = Array.isArray(data) ? data : (data?.results ?? []);
      setRestaurants(list);
    } catch {
      setRestaurants([]);
    } finally {
      setRestaurantLoading(false);
    }
  }

  useEffect(() => {
    if (tab !== "explore") return;
    const id = setTimeout(() => void searchRestaurants(restaurantQuery, exploreFilter), 300);
    return () => clearTimeout(id);
  }, [tab, restaurantQuery, exploreFilter]);

  /** Updates the city immediately via PATCH /api/me. */
  async function changeCity(city: string) {
    setCityMenuOpen(false);
    if (!session) return;
    try {
      const { user } = await api<{ user: Profile }>("/api/me", token.current, {
        method: "PATCH",
        body: { city },
      });
      setSession({ ...session, user });
      if (tab === "explore") void searchRestaurants(restaurantQuery, exploreFilter);
      void refresh();
    } catch {
      // Keep the current city on failure.
    }
  }

  /** 1-click "+ Add" from Explore: add a dish, clearing a genuinely conflicting cart first. */
  async function addFromExplore(dishId: string, restaurantId: string) {
    try {
      const currentRestaurantId = cart?.restaurant?.id ?? null;
      // Only clear when both IDs are known AND genuinely different; undefined must never wipe the cart.
      if (Boolean(currentRestaurantId && restaurantId && currentRestaurantId !== restaurantId)) {
        await api("/api/cart", token.current, { method: "DELETE" });
        setToast("Switched restaurant — previous cart cleared, new dish added.");
      }
      await api<Cart>("/api/cart/item", token.current, { method: "POST", body: { dishId, quantity: 1 } });
      await refresh();
      setToast("Dish added to your cart.");
    } catch {
      setToast("Could not add that dish. It may not fit your diet or allergens.");
    }
  }

  function shareCart() {
    try {
      const url = `${window.location.origin}/?cart=1`;
      void navigator.clipboard.writeText(url);
      setToast("Cart link copied — share it with friends!");
    } catch {
      setToast("Could not copy the link.");
    }
  }

  function buildGroupShareUrl() {
    const origin = typeof window !== "undefined" && !window.location.hostname.includes("localhost") ? window.location.origin : "https://twiggy-genie-nitin.vercel.app";
    const code = `GENIE-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const host = token.current ? `&host=${encodeURIComponent(token.current)}` : "";
    return `${origin}/?group=${code}${host}`;
  }

  function toggleGroup() {
    setGroupOrder((prev) => {
      if (!prev.active) {
        return {
          active: true,
          participants: [{ id: "host", name: "You (Host)" }],
          inviteUrl: buildGroupShareUrl(),
        };
      }
      return { ...prev, active: false, inviteUrl: null };
    });
  }

  /** Picks a safe dish: prefers the cart's current restaurant, else the user's city. */
  async function pickSafeFriendDish(): Promise<{ dishId: string; name: string } | null> {
    const city = session?.user.city ?? "Bengaluru";
    try {
      const data = await api<RestaurantHit[] | { results: RestaurantHit[] }>(`/api/restaurants?city=${encodeURIComponent(city)}`, token.current);
      const list = Array.isArray(data) ? data : (data?.results ?? []);
      const isSafe = (dish: DishInfo) => dish.diet === session?.user.diet || dish.diet === "veg";
      // Prefer the restaurant already in the cart so we never trigger a cross-restaurant 400.
      const cartRestaurantId = cart?.restaurant?.id ?? null;
      if (cartRestaurantId) {
        const same = list.find((restaurant) => restaurant.id === cartRestaurantId);
        const safe = same ? getDishes(same).find(isSafe) : undefined;
        if (safe) return { dishId: safe.id, name: safe.name };
      }
      for (const restaurant of list) {
        if (!restaurant.isOpen) continue;
        const safe = getDishes(restaurant).find(isSafe);
        if (safe) return { dishId: safe.id, name: safe.name };
      }
      return null;
    } catch {
      return null;
    }
  }

  /** A guest adds their own dish into the shared cart. Never crosses restaurants. */
  async function addFriendDish(dishId: string, name: string) {
    if (friendAdding) return;
    setFriendAdding(true);
    try {
      // Re-read the cart so we never POST a dish that conflicts with the cart's restaurant.
      let targetDishId = dishId;
      try {
        const fresh = await api<Cart>("/api/cart", token.current);
        if (fresh?.items.length > 0 && fresh.restaurant) {
          const cartRestaurantId = fresh.restaurant.id;
          const known = fresh.items.some((item) => item.dishId === dishId);
          if (!known) {
            const picked = await pickSafeFriendDish();
            if (picked) targetDishId = picked.dishId;
          }
        }
      } catch {
        // Fall back to the provided dishId if the refresh fails.
      }
      await api<Cart>("/api/cart/item", token.current, { method: "POST", body: { dishId: targetDishId, quantity: 1 } });
      await refresh();
      setGroupOrder((prev) => ({
        ...prev,
        participants: prev.participants.some((p) => p.name === name)
          ? prev.participants
          : [...prev.participants, { id: name.toLowerCase().replace(/\s+/g, "-"), name }],
      }));
      setToast(`${name} added a dish to the shared cart.`);
    } catch {
      setToast("Could not add that dish. It may not fit the guest's diet or allergens.");
    } finally {
      setFriendAdding(false);
    }
  }

  /** 1-click Reorder: rebuild the cart from a past order. */
  async function reorderOrder(order: Order) {
    try {
      await api("/api/cart", token.current, { method: "DELETE" });
      for (const item of order.items) {
        await api("/api/cart/item", token.current, { method: "POST", body: { dishId: item.dishId, quantity: item.quantity } });
      }
      await refresh();
      setTab("chat");
      setToast("Reorder started — review the cart and confirm.");
    } catch {
      setToast("Could not reorder that order.");
    }
  }

  /** Simulate a guest adding a safe dish, cycling through joined participants. */
  async function simulateFriendAdd() {
    if (friendAdding) return;
    setFriendAdding(true);
    try {
      const picked = await pickSafeFriendDish();
      if (!picked) {
        setToast("Could not find a safe dish to add. Try a different city or filter.");
        return;
      }
      const participants = groupOrder.participants.filter((p) => p.id !== "host");
      const joiner = participants.length > 0
        ? participants[Math.floor(Math.random() * participants.length)].name
        : "Guest";
      await addFriendDish(picked.dishId, joiner);
      setToast(`${joiner} added “${picked.name}” from the shared cart.`);
    } catch {
      setToast("Could not add that dish. It may not fit the guest's diet or allergens.");
    } finally {
      setFriendAdding(false);
    }
  }

  /** Register a joiner with the shared group on the server and add them locally. */
  async function registerJoiner(name: string, groupId: string | null) {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (groupId) {
      try {
        const res = await api<{ ok: boolean; participants?: { id: string; name: string }[] }>("/api/cart", token.current, {
          method: "POST",
          body: { action: "join_group", groupId, name: trimmed },
        });
        if (Array.isArray(res.participants)) {
          setGroupOrder((prev) => ({
            ...prev,
            participants: sanitizeParticipants(res.participants!.map((p) => ({ id: p.id, name: p.name }))),
          }));
        }
      } catch {
        // Fall through to local-only registration if the server is unreachable.
      }
    }
    setGroupOrder((prev) => ({
      ...prev,
      active: true,
      participants: sanitizeParticipants(
        prev.participants.some((p) => p.name.toLowerCase() === trimmed.toLowerCase())
          ? prev.participants
          : [...prev.participants, { id: trimmed.toLowerCase().replace(/\s+/g, "-"), name: trimmed }],
      ),
    }));
    localStorage.setItem("twiggy_group_joiner_name", trimmed);
    setJoinName("");
  }

  /** Join the shared group with a real entered name (host-side panel). */
  function joinGroup(name: string) {
    void registerJoiner(name, null);
    setJoinedBanner(true);
    setTimeout(() => setJoinedBanner(false), 6000);
  }

  /** Friend opening a shared link: register them and close the prompt. */
  async function joinFromLink(name: string) {
    const trimmed = name.trim();
    const groupId = pendingGroupId;
    if (!trimmed || !groupId) return;
    await registerJoiner(trimmed, groupId);
    // Mark this tab as joined for this specific group so we don't re-prompt.
    sessionStorage.setItem(`twiggy_joined_${groupId}`, trimmed);
    setShowJoinGroupModal(false);
    setPendingGroupId(null);
    // Refresh so the live shared cart reflects the joiner.
    void refresh();
  }

  // Shared group link (?group=...&host=...): adopt the host token immediately, activate
  // group mode, and prompt for the friend's name once per tab unless already joined.
  useEffect(() => {
    if (!mounted) return;
    const params = new URLSearchParams(window.location.search);
    const groupCode = params.get("group");
    const hostToken = params.get("host");
    if (!groupCode && !hostToken) return;

    // Adopt the host's token regardless of prior sign-in / demo / guest state.
    if (hostToken) {
      token.current = hostToken;
      localStorage.setItem(TOKEN_KEY, hostToken);
      api<{ user: Profile }>("/api/me", hostToken)
        .then(({ user }) => setSession({ token: hostToken, user }))
        .catch(() => {
          // Host token rejected; keep any existing session rather than silently switching to demo.
        });
    }

    setGroupOrder((prev) =>
      prev.active
        ? prev
        : {
          active: true,
          participants: sanitizeParticipants([{ id: "host", name: "You (Host)" }]),
          inviteUrl: `${window.location.origin}/?group=${groupCode ?? ""}${hostToken ? `&host=${encodeURIComponent(hostToken)}` : ""}`,
        },
    );

    // Prompt for the friend's name for THIS tab unless already joined to this group.
    const joinKey = `twiggy_joined_${groupCode ?? ""}`;
    const alreadyJoined = typeof window !== "undefined" && sessionStorage.getItem(joinKey);
    if (groupCode && !alreadyJoined) {
      setPendingGroupId(groupCode);
      setShowJoinGroupModal(true);
    } else {
      setJoinedBanner(true);
      const id = setTimeout(() => setJoinedBanner(false), 6000);
      // Fetch the live shared cart once the host token is in place (never before).
      const cartId = setTimeout(() => void refresh(), 60);
      return () => {
        clearTimeout(id);
        clearTimeout(cartId);
      };
    }
    const cartId2 = setTimeout(() => void refresh(), 60);
    return () => clearTimeout(cartId2);
  }, [mounted]);

  /** Copy the invite link, showing an emerald check for 2s. */
  function copyGroupLink() {
    if (!groupOrder.inviteUrl) return;
    void navigator.clipboard?.writeText(groupOrder.inviteUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  }

  /** Pull the shared groupId from the invite URL (?group=CODE). */
  function currentGroupId(): string | null {
    if (!groupOrder.inviteUrl) return null;
    try {
      return new URL(groupOrder.inviteUrl).searchParams.get("group");
    } catch {
      return null;
    }
  }

  /** Host: sync participants from the server so a joiner's real name appears live. */
  async function syncGroupParticipants() {
    const groupId = currentGroupId();
    if (!groupId) return;
    try {
      const data = await api<Cart & { participants?: { id: string; name: string }[] }>(
        `/api/cart?groupId=${encodeURIComponent(groupId)}`,
        token.current,
      );
      if (Array.isArray(data.participants) && data.participants.length > 0) {
        setGroupOrder((prev) => ({
          ...prev,
          participants: sanitizeParticipants(data.participants!.map((p) => ({ id: p.id, name: p.name }))),
        }));
      }
    } catch {
      // Non-fatal; keep current participants.
    }
  }

  const refreshTimer = useRef<number | null>(null);

  /** Re-fetch the live cart; spins for at least 600ms on every click. */
  function refreshCart() {
    setRefreshingCart(true);
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    void refresh()
      .then(() => syncGroupParticipants())
      .finally(() => {
        if (refreshTimer.current) clearTimeout(refreshTimer.current);
        refreshTimer.current = window.setTimeout(() => setRefreshingCart(false), 600);
      });
  }

  /** CartCard refresh: spins the icon for at least 600ms while reloading cart + orders. */
  function refreshWithSpin() {
    setRefreshingCart(true);
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    void refresh()
      .then(() => syncGroupParticipants())
      .finally(() => {
        if (refreshTimer.current) clearTimeout(refreshTimer.current);
        refreshTimer.current = window.setTimeout(() => setRefreshingCart(false), 600);
      });
  }

  function resetFriendPicks() {
    setFriendPicks({});
  }

  // Auto-dismiss the share toast after a few seconds (client-only timer, post-mount).
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(id);
  }, [toast]);

  // Persist cart + restaurants to localStorage (post-mount only, to avoid SSR hydration mismatches).
  useEffect(() => {
    if (!mounted) return;
    writeCartCache(cart);
  }, [mounted, cart]);

  useEffect(() => {
    if (!mounted) return;
    writeRestaurantsCache(restaurants);
  }, [mounted, restaurants]);

  // City dropdown: close on outside click / Escape (client-only, after mount).
  useEffect(() => {
    if (!cityMenuOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setCityMenuOpen(false);
    }
    function onPointerDown(event: MouseEvent) {
      if (!(event.target as HTMLElement).closest("[data-city-menu]")) setCityMenuOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [cityMenuOpen]);

  const busy = status === "submitted" || status === "streaming";

  const startVoice = () => {
    if (!recognitionRef.current) {
      const win = typeof window !== "undefined" ? (window as unknown as { SpeechRecognition?: RecognizerCtor; webkitSpeechRecognition?: RecognizerCtor }) : undefined;
      const Ctor = win?.SpeechRecognition ?? win?.webkitSpeechRecognition;
      if (!Ctor) return;
      const rec = new Ctor();
      rec.lang = "en-IN";
      rec.interimResults = false;
      rec.onresult = (ev) => {
        const results = (ev as { results: Array<Array<{ transcript: string }>> }).results;
        const transcript = results[0]?.[0]?.transcript ?? "";
        voiceTranscriptRef.current = transcript;
        setVoiceTranscript(transcript);
      };
      rec.onend = () => {
        setVoiceListening(false);
        const transcript = voiceTranscriptRef.current.trim();
        voiceTranscriptRef.current = "";
        setVoiceTranscript("");
        if (transcript) {
          void handleSend(transcript);
        }
      };
      rec.onerror = () => {
        setVoiceListening(false);
      };
      recognitionRef.current = rec;
    }
    setVoiceListening(true);
    recognitionRef.current.start();
  };
  const stopVoice = () => {
    try {
      recognitionRef.current?.stop();
    } catch { }
    setVoiceListening(false);
  };

  return (
    <div className="min-h-screen md:h-dvh flex flex-col bg-[#FAF8F5] text-[#1C1917] overflow-x-hidden md:overflow-hidden">
      {/* Top header — clean single row */}
      <header className="sticky top-0 z-20 h-16 shrink-0">
        <div className="flex h-full items-center justify-between gap-3 border-b border-[#EBE7E0] bg-white px-4 sm:px-8">
          <div className="flex min-w-0 items-center gap-2.5 flex-shrink-0">
            <TwiggyLogo />
            <nav role="tablist" aria-label="Main views" className="ml-2 hidden items-center gap-1 sm:flex">
              {([
                { id: "chat", label: "Genie chat", icon: MessageCircle },
                { id: "explore", label: "Explore", icon: Compass },
                { id: "orders", label: "Orders", icon: ShoppingBag },
              ] as const).map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(item.id)}
                    className={clsx(
                      "relative inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[15px] sm:text-base font-bold tracking-tight transition-all duration-150 active:scale-95",
                      active ? "text-[#EA580C]" : "text-stone-500 hover:text-stone-900",
                    )}
                  >
                    <Icon className="w-[1.125rem] h-[1.125rem]" aria-hidden />
                    {item.label}
                    {active && <span className="absolute inset-x-2 -bottom-[13px] h-0.5 rounded-full bg-[#EA580C]" />}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0 ml-auto">
            <div className="relative shrink-0" data-city-menu>
              <button
                type="button"
                onClick={() => setCityMenuOpen((v) => !v)}
                aria-haspopup="listbox"
                aria-expanded={cityMenuOpen}
                aria-label="Select city"
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-[#FAF8F5] hover:bg-orange-50/70 border border-[#E5E0D8] text-xs font-semibold text-[#1C1917] whitespace-nowrap transition-colors"
              >
                <MapPin className="size-3.5 text-[#EA580C] shrink-0" aria-hidden />
                <span className="truncate">{session?.user.city ?? "Bengaluru"}</span>
                <ChevronDown className="size-3.5 text-[#78716C] shrink-0" aria-hidden />
              </button>
              {cityMenuOpen && (
                <ul
                  role="listbox"
                  aria-label="Select city"
                  className="absolute right-0 mt-2 w-44 rounded-xl bg-white border border-[#EBE7E0] shadow-lg py-1 z-50"
                >
                  {CITIES.map((city) => (
                    <li key={city}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={session?.user.city === city}
                        onClick={() => void changeCity(city)}
                        className={clsx(
                          "flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold transition-colors hover:bg-orange-50",
                          session?.user.city === city ? "text-[#EA580C]" : "text-stone-700",
                        )}
                      >
                        <span className="truncate">{city}</span>
                        {session?.user.city === city && <Check className="size-3.5 shrink-0" aria-hidden />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <button
              onClick={() => setMcpModalOpen(true)}
              aria-label="Open MCP endpoint modal"
              className="flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 transition-all duration-150 active:scale-95 hover:bg-emerald-100"
            >
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75 motion-reduce:hidden" />
                <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
              </span>
              MCP <code className="mono text-xs">/mcp</code>
            </button>
            <button
              onClick={() => {
                setCityMenuOpen(false);
                setMcpModalOpen(false);
                setShowProfileModal(true);
              }}
              aria-label="Profile / Sign in"
              className="flex items-center gap-1.5 rounded-full bg-[#EA580C] px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition-all duration-150 hover:bg-[#C2410C] active:scale-95"
            >
              <UserCog className="size-3.5" aria-hidden />
              <span className="hidden sm:inline">{session ? "Profile / Edit" : "Sign in"}</span>
            </button>
          </div>
        </div>
      </header>

      {sessionError ? (
        <main className="grid flex-1 place-items-center p-4">
          <div className="card p-6 max-w-md text-center border border-[#EBE7E0]">
            <p className="font-semibold text-ink">Twiggy Genie could not start</p>
            <p className="mt-2 text-sm text-muted">{sessionError}</p>
            <button className="btn-primary mt-4" onClick={() => window.location.reload()}>
              Try again
            </button>
          </div>
        </main>
      ) : (
        <main className="no-scrollbar max-w-6xl w-full mx-auto flex-1 min-h-0 px-4 sm:px-6 py-4 flex flex-col md:flex-row gap-6 overflow-y-auto md:overflow-hidden">
          {tab === "explore" ? (
            <ExploreView
              restaurants={restaurants}
              loading={restaurantLoading}
              query={restaurantQuery}
              onQueryChange={setRestaurantQuery}
              filter={exploreFilter}
              onFilterChange={setExploreFilter}
              onAdd={addFromExplore}
              city={session?.user.city ?? "Bengaluru"}
              diet={session?.user.diet ?? "veg"}
              activeRestaurantId={cart?.restaurant?.id ?? null}
            />
          ) : tab === "orders" ? (
            <OrdersView
              orders={orders}
              busy={busy}
              onCancel={(id) => void runAction(`/api/orders/${id}/cancel`, "POST")}
              onStartOrdering={() => setTab("chat")}
              onReorder={(order) => void reorderOrder(order)}
            />
          ) : (
            <div className="flex-1 min-h-0 flex flex-col md:flex-row gap-6">
              {/* Left column — conversational stage */}
              <section
                aria-label="Conversational ordering"
                className="flex-1 min-w-0 min-h-0 flex flex-col justify-between overflow-hidden"
              >
                <div
                  className={clsx(
                    "min-h-0 flex-1 overflow-y-auto flex flex-col",
                    messages.length === 0 ? "justify-center" : "justify-start",
                  )}
                >
                  {messages.length === 0 ? (
                    <EmptyHero greeting={greeting} mounted={mounted} user={session?.user ?? null} onSuggestion={sendSuggestion} />
                  ) : (
                    <ChatMessages
                      messages={messages}
                      status={status}
                      error={error}
                      onRetryLast={retryLastUserMessage}
                      onNewChat={() => {
                        setMessages([]);
                        clearError();
                      }}
                      budget={session?.user.budget ?? 0}
                      onConfirmOrder={() => void handleSend("Yes, please confirm and place the order")}
                      onDeclineOrder={() => void handleSend("Not now, let's change something")}
                      mounted={mounted}
                      allergens={session?.user.allergens ?? []}
                    />
                  )}
                </div>
                <Composer
                  busy={busy}
                  disabled={!session}
                  micSupported={micSupported}
                  voiceListening={voiceListening}
                  voiceTranscript={voiceTranscript}
                  mounted={mounted}
                  onStartVoice={startVoice}
                  onStopVoice={stopVoice}
                  onSend={handleSend}
                  onStop={() => void stop()}
                />
              </section>

              {/* Right column — 3 stacked cards */}
              <aside aria-label="Cart, preferences & orders" className="no-scrollbar w-full md:w-[340px] shrink-0 flex flex-col gap-4 overflow-y-auto">
                <CartCard
                  cart={cart}
                  busy={busy}
                  onRefresh={refreshWithSpin}
                  onClear={() => void runAction("/api/cart", "DELETE")}
                  onAdjust={(dishId, delta) => void adjustQuantity(dishId, delta)}
                  onReviewOrder={() => void handleSend("Preview my order")}
                  group={groupOrder}
                  onToggleGroup={toggleGroup}
                  copiedLink={copiedLink}
                  refreshingCart={refreshingCart}
                  onCopyLink={copyGroupLink}
                  onRefreshCart={refreshCart}
                />
                {session && <PreferencesCard user={session.user} onEdit={() => setShowProfileModal(true)} />}
                {orders.some(isActive) && (
                  <OrderTracker
                    orders={orders}
                    busy={busy}
                    onCancel={(id) => void runAction(`/api/orders/${id}/cancel`, "POST")}
                    onConnect={() => setMcpModalOpen(true)}
                  />
                )}
              </aside>
            </div>
          )}
        </main>
      )}

      {showProfileModal && (
        <ProfileDialog
          session={session}
          onSwitchDemo={switchToDemo}
          onLogin={async (next) => {
            await stop();
            startSession(next);
          }}
          onSaved={(user) => {
            setSession((prev) => (prev ? { ...prev, user } : prev));
            void refresh();
          }}
          onAuthSuccess={(name, isSignup) => {
            setAuthToast(isSignup ? " Account created successfully!" : " Signed in successfully!");
            setTimeout(() => setAuthToast(null), 3500);
          }}
          onClose={() => setShowProfileModal(false)}
        />
      )}

      {mcpModalOpen && (
        <McpModal token={session?.token ?? ""} onClose={() => setMcpModalOpen(false)} />
      )}

      {showJoinGroupModal && (
        <JoinGroupModal onJoin={(name) => void joinFromLink(name)} onClose={() => setShowJoinGroupModal(false)} />
      )}

      {authToast && (
        <div className="fixed top-5 left-1/2 z-[200] -translate-x-1/2 flex items-center gap-2 rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xl">
          <Check className="size-4" aria-hidden />
          {authToast}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Brand mark — steaming cloche icon                                  */
/* ------------------------------------------------------------------ */

function TwiggyLogo() {
  return (
    <div className="flex items-center gap-2 select-none">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/nav-logo.webp" alt="Twiggy Genie" className="h-10 w-10 rounded-xl object-contain shrink-0 mix-blend-multiply select-none" />
      <span className="flex items-baseline gap-1.5">
        <span style={{ fontFamily: "var(--font-brand-sans)" }} className="text-2xl font-extrabold tracking-tight text-[#1C1917] leading-none">
          Twiggy
        </span>
        <span
          style={{ fontFamily: "var(--font-brand-serif)" }}
          className="text-2xl sm:text-[26px] font-bold italic tracking-tight leading-none bg-gradient-to-r from-[#EA580C] via-[#F97316] to-[#D97706] bg-clip-text text-transparent"
        >
          Genie
        </span>
        <span className="ml-1 self-center rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-sky-700">
          AI
        </span>
      </span>
    </div>
  );
}



/* ------------------------------------------------------------------ */
/* Left column — empty state hero                                     */
/* ------------------------------------------------------------------ */

const ROTATION_WORDS = ["craving?", "hungry for?", "ordering?", "eating today?"];

function EmptyHero({
  greeting,
  mounted,
  user,
  onSuggestion,
}: {
  greeting: string;
  mounted: boolean;
  user: Profile | null;
  onSuggestion: (suggestion: Suggestion) => void;
}) {
  const [wordIndex, setWordIndex] = useState(0);
  const word = ROTATION_WORDS[wordIndex];

  // Start the cycle strictly after mount so SSR always renders "craving?".
  useEffect(() => {
    if (!mounted) return;
    const id = setInterval(() => setWordIndex((i) => (i + 1) % ROTATION_WORDS.length), 3200);
    return () => clearInterval(id);
  }, [mounted]);

  const FOOD_PICKS = [
    {
      name: "Paneer",
      send: "Order spicy paneer under ₹300",
      image: "/dish-paneer.webp",
      alt: "Paneer",
      bg: "from-[#F59E0B] via-[#EA580C] to-[#C2410C]",
      icon: ChefHat,
      svg: (
        <svg viewBox="0 0 64 64" fill="none" className="size-full" aria-hidden>
          <circle cx="32" cy="24" r="16" fill="#FDE68A" />
          <ellipse cx="32" cy="34" rx="18" ry="12" fill="#B45309" />
          <circle cx="24" cy="30" r="3" fill="#FCD34D" />
          <circle cx="40" cy="30" r="3" fill="#FCD34D" />
          <path d="M22 38h20" stroke="#92400E" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      ),
    },
    {
      name: "Fried Rice",
      send: "Order veg fried rice under ₹300",
      image: "/dish-fried-rice.webp",
      alt: "Fried Rice",
      bg: "from-[#FBBF24] via-[#F59E0B] to-[#B45309]",
      icon: ChefHat,
      svg: (
        <svg viewBox="0 0 64 64" fill="none" className="size-full" aria-hidden>
          <ellipse cx="32" cy="28" rx="20" ry="14" fill="#FCD34D" />
          <path d="M14 28c4 10 10 14 18 14s14-4 18-14" stroke="#B45309" strokeWidth="1.5" strokeLinecap="round" />
          <circle cx="26" cy="24" r="2.5" fill="#111827" />
          <circle cx="38" cy="24" r="2.5" fill="#111827" />
          <circle cx="32" cy="28" r="2.5" fill="#111827" />
        </svg>
      ),
    },
    {
      name: "Dosa",
      send: "Order masala dosa",
      image: "/dish-dosa.webp",
      alt: "Dosa",
      bg: "from-[#D97706] via-[#B45309] to-[#7C2D12]",
      icon: BellRing,
      svg: (
        <svg viewBox="0 0 64 64" fill="none" className="size-full" aria-hidden>
          <ellipse cx="32" cy="32" rx="22" ry="16" fill="#FCD34D" />
          <ellipse cx="32" cy="32" rx="15" ry="10" fill="#FDE68A" />
          <path d="M10 34c6-8 38-8 44 0" stroke="#F97316" strokeWidth="2" strokeLinecap="round" />
          <ellipse cx="20" cy="46" rx="8" ry="4" fill="#34D399" />
          <ellipse cx="44" cy="46" rx="8" ry="4" fill="#34D399" />
        </svg>
      ),
    },
  ];

  return (
    <div className="mx-auto w-full max-w-2xl flex flex-col items-center text-center">
      <img
        src="/hero-genie.webp"
        alt="Twiggy Genie Chef"
        loading="eager"
        decoding="sync"
        onError={(event) => {
          const target = event.currentTarget;
          target.style.display = "none";
        }}
        className="mx-auto mb-2 h-28 w-28 object-contain mix-blend-multiply select-none"
      />

      <p className="serif mt-1 text-sm font-semibold text-[#EA580C] uppercase tracking-wider min-h-[20px]">{greeting}</p>
      <h1 className="text-3xl font-extrabold tracking-tight text-center sm:text-4xl">
        What are you{" "}
        <span
          key={word}
          className="word-animate inline-flex flex-wrap items-baseline justify-center gap-x-2 font-serif italic font-normal text-[#EA580C] py-1 leading-tight"
        >
          {word}
        </span>
      </h1>
      <p className="mt-1 text-sm text-[#78716C] text-center">
        Tell me your budget, delivery time and what to avoid.
      </p>

      <div className="mt-4 grid w-full max-w-[330px] sm:max-w-[360px] mx-auto grid-cols-3 gap-2.5">
        {FOOD_PICKS.map((pick) => (
          <button
            key={pick.name}
            disabled={!user}
            onClick={() => onSuggestion({ label: pick.name, text: pick.send })}
            className="group relative aspect-square w-full overflow-hidden rounded-2xl border border-[#EBE7E0] text-left disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <span className="relative flex h-full w-full items-center justify-center bg-gradient-to-br">
              <img
                src={pick.image}
                alt={pick.alt}
                loading="eager"
                decoding="sync"
                className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-110"
              />
              <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent p-2">
                <span className="block text-white text-xs sm:text-sm font-extrabold tracking-tight drop-shadow-xs">
                  {pick.name}
                </span>
              </span>
            </span>
          </button>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        {SUGGESTIONS.map((suggestion) => (
          <button
            key={suggestion.label}
            disabled={!user}
            onClick={() => onSuggestion(suggestion)}
            className="rounded-full border border-[#EBE7E0] bg-white px-3 py-1.5 text-xs font-medium text-ink transition-all duration-150 hover:border-[#EA580C] hover:bg-orange-50/60 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {suggestion.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Left column — chat messages                                        */
/* ------------------------------------------------------------------ */

function ChatMessages({
  messages,
  status,
  error,
  onRetryLast,
  onNewChat,
  budget,
  onConfirmOrder,
  onDeclineOrder,
  mounted,
  allergens,
}: {
  messages: UIMessage[];
  status: ChatStatus;
  error?: Error;
  onRetryLast: () => void;
  onNewChat: () => void;
  budget: number;
  onConfirmOrder: () => void;
  onDeclineOrder: () => void;
  mounted: boolean;
  allergens?: string[];
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const followsBottom = useRef(true);
  const busy = status === "submitted" || status === "streaming";
  const last = messages.at(-1);
  const isWriting = last?.role === "assistant" && last.parts.at(-1)?.type === "text";

  useEffect(() => {
    if (!messages.length) return;
    if (followsBottom.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages, status, error]);

  return (
    <section aria-label="Chat with Genie" className="card flex h-full min-h-0 flex-col overflow-hidden border border-[#EBE7E0]">
      {messages.length > 0 && (
        <div className="flex items-center justify-between border-b border-[#EBE7E0] px-4 py-2">
          <h2 className="text-stone-900 text-base font-bold tracking-tight">Chat with Genie</h2>
          <button
            onClick={onNewChat}
            disabled={busy}
            aria-label="New chat"
            className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-muted hover:bg-surface disabled:opacity-40"
          >
            <Plus className="size-3.5" aria-hidden />
            New chat
          </button>
        </div>
      )}

      <div
        ref={scroller}
        role="log"
        onScroll={({ currentTarget: el }) => {
          followsBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="no-scrollbar min-h-0 flex-1 scroll-smooth space-y-5 overflow-y-auto overscroll-contain p-4 lg:p-6"
      >
        {messages.map((message) => (
          <Message
            key={message.id}
            message={message}
            onRetryLast={onRetryLast}
            budget={budget}
            onConfirmOrder={onConfirmOrder}
            onDeclineOrder={onDeclineOrder}
            mounted={mounted}
            allergens={allergens}
          />
        ))}

        {busy && !isWriting && (
          <p role="status" className="flex items-center gap-1.5 text-sm text-muted">
            {[0, 150, 300].map((delay) => (
              <span
                key={delay}
                style={{ animationDelay: `${delay}ms` }}
                className="size-2 rounded-full bg-[#EA580C] motion-safe:animate-pulse"
              />
            ))}
            <span className="ml-1">Genie is working on it</span>
          </p>
        )}

        {error && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-[#FBCCD1] bg-[#FDF2F2] p-3 text-sm text-[#9C2B2B]">
            <p className="min-w-0 flex-1">{readableError(error)}</p>
            <button
              onClick={onRetryLast}
              className="rounded-lg border border-[#FBCCD1] px-3 py-1 font-medium text-[#9C2B2B] hover:bg-[#FDF2F2]"
            >
              Retry now
            </button>
          </div>
        )}

        {/* Invisible anchor that we scroll into view after messages change. */}
        <div ref={messagesEndRef} aria-hidden className="h-px" />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Speaker / Read-aloud icon inline in each assistant reply           */
/* ------------------------------------------------------------------ */

function SpeakerButton({ text }: { text: string }) {
  const [speaking, setSpeaking] = useState(false);

  function speak() {
    if (speaking) {
      speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    try {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.onend = () => setSpeaking(false);
      utterance.onerror = () => setSpeaking(false);
      speechSynthesis.speak(utterance);
    } catch {
      setSpeaking(false);
    }
  }

  return (
    <button
      type="button"
      onClick={speak}
      aria-label={speaking ? "Stop reading aloud" : "Read reply aloud"}
      title={speaking ? "Stop reading aloud" : "Read reply aloud"}
      className={clsx(
        "shrink-0 rounded-full p-1.5 text-stone-500 transition-all duration-150 hover:bg-surface hover:text-stone-900 active:scale-95",
        speaking ? "text-[#EA580C] animate-pulse" : "",
      )}
    >
      {speaking ? <VolumeX className="size-4" aria-hidden /> : <Volume2 className="size-4" aria-hidden />}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Luxury receipt / bill card for order previews                       */
/* ------------------------------------------------------------------ */

interface ReceiptLine {
  label: string;
  value: string;
}

interface Receipt {
  title: string;
  lines: ReceiptLine[];
  total?: string;
  confirmationId?: string;
  eta?: string;
}

const RECEIPT_LABEL_PATTERN = /^(subtotal|delivery\s+fee|delivery fee|total|grand\s+total|confirmation(?:\s+id)?|eta)\b\s*[:\-–]?\s*(.+)$/i;

function parseReceipt(text: string): Receipt | null {
  if (!/confirmation|subtotal|delivery fee|grand total|\btotal\b|eta\b/i.test(text)) return null;

  const lines: ReceiptLine[] = [];
  const title = "Order receipt";
  let total: string | undefined;
  let confirmationId: string | undefined;
  let eta: string | undefined;

  for (const rawLine of text.split("\n")) {
    const clean = rawLine.replace(/[*_`]/g, "").trim();
    const confirmationMatch = clean.match(/confirmation\s*(id)?\s*[:\-–]?\s*(.+)/i);
    if (confirmationMatch?.[2]) {
      confirmationId = confirmationMatch[2].trim();
      continue;
    }
    const etaMatch = clean.match(/eta\s*[:\-–]?\s*(.+)/i);
    if (etaMatch?.[1]) {
      eta = etaMatch[1].trim();
      continue;
    }
    const m = clean.match(RECEIPT_LABEL_PATTERN);
    if (m?.[1] && m?.[2] !== undefined) {
      const label = m[1].replace(/\s+/g, " ").trim();
      const value = m[2].trim();
      if (/grand\s+total/i.test(label)) {
        total = value;
      } else if (!/total/i.test(label)) {
        lines.push({ label, value });
      }
    }
  }

  if (!total && lines.length === 0) return null;
  if (!total) total = lines.at(-1)?.value;

  return { title, lines, total, confirmationId, eta };
}

function ReceiptCard({ receipt }: { receipt: Receipt }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-stone-300 bg-white shadow-xs">
      <div className="bg-gradient-to-r from-[#EA580C] to-[#F59E0B] px-4 py-2.5">
        <p className="font-mono text-[11px] font-semibold uppercase tracking-widest text-white">{receipt.title}</p>
      </div>
      <div className="space-y-1.5 px-4 py-3">
        {receipt.lines.map((line, index) => (
          <div key={index} className="flex items-baseline justify-between gap-4 text-sm">
            <span className="text-stone-600">{line.label}</span>
            <span className="tabular-nums text-stone-900">{line.value}</span>
          </div>
        ))}
      </div>
      <div className="mx-4 border-dashed border-stone-300" />
      <div className="flex items-center justify-between gap-4 px-4 py-3">
        <span className="font-bold text-stone-900">Grand Total</span>
        <span className="font-mono text-base font-bold text-stone-900 tabular-nums">{receipt.total}</span>
      </div>
      {(receipt.confirmationId || receipt.eta) && (
        <div className="space-y-1 border-t border-dashed border-stone-300 px-4 py-3 text-xs text-stone-600">
          {receipt.confirmationId && (
            <p>
              Confirmation ID: <span className="font-mono font-semibold text-stone-800">{receipt.confirmationId}</span>
            </p>
          )}
          {receipt.eta && <p>ETA: {receipt.eta}</p>}
        </div>
      )}
      <div className="flex items-center gap-2 border-t border-stone-200 bg-emerald-50 px-4 py-2.5">
        <Check className="size-4 text-emerald-700" aria-hidden />
        <span className="text-xs font-semibold text-emerald-800">Guardrails Verified</span>
      </div>
      <div className="mx-4 my-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        <p className="font-semibold">Please reply <span className="font-mono font-bold">“Yes”</span> to confirm this order.</p>
      </div>
    </div>
  );
}

function AssistantContent({ text }: { text: string }) {
  const receipt = parseReceipt(text);
  return (
    <>
      {receipt && <ReceiptCard receipt={receipt} />}
      <div className="markdown wrap-anywhere">
        <Markdown remarkPlugins={[remarkGfm]} disallowedElements={["a", "img"]} unwrapDisallowed>
          {text}
        </Markdown>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Order preview ticket                                               */
/* ------------------------------------------------------------------ */

interface PreviewTicketData {
  restaurantName?: string;
  etaMinutes?: number;
  city?: string;
  items: { name: string; quantity: number; price: number }[];
  subtotal?: number;
  deliveryFee?: number;
  total?: number;
  confirmationId?: string;
  expiresAt?: string;
}

function getPreviewOutput(message: UIMessage): PreviewTicketData | null {
  for (const part of message.parts) {
    if (!isToolUIPart(part)) continue;
    if (getToolName(part) !== "preview_order") continue;
    if (part.state !== "output-available") continue;
    const out = part.output as Record<string, unknown> | null;
    if (!out || typeof out !== "object") continue;

    const restaurant = out.restaurant as { name?: string; etaMinutes?: number; city?: string } | undefined;
    const rawItems = (out.items ?? []) as Array<{ name?: string; quantity?: number; price?: number; lineTotal?: number }>;

    return {
      restaurantName: restaurant?.name,
      etaMinutes: restaurant?.etaMinutes,
      city: restaurant?.city,
      items: rawItems.map((i) => ({
        name: i.name ?? "",
        quantity: i.quantity ?? 1,
        price: i.price ?? 0,
      })),
      subtotal: typeof out.subtotal === "number" ? out.subtotal : undefined,
      deliveryFee: typeof out.deliveryFee === "number" ? out.deliveryFee : undefined,
      total: typeof out.total === "number" ? out.total : undefined,
      confirmationId: typeof out.confirmationId === "string" ? out.confirmationId : undefined,
      expiresAt: typeof out.expiresAt === "string" ? out.expiresAt : undefined,
    };
  }
  return null;
}

interface PreviewTicketProps {
  data: PreviewTicketData;
  budget: number;
  onConfirm: () => void;
  onDecline: () => void;
  mounted: boolean;
}

function PreviewTicket({ data, budget, onConfirm, onDecline, mounted }: PreviewTicketProps) {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    if (!mounted || !data.expiresAt) return;
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [mounted, data.expiresAt]);

  const secondsLeft =
    now && data.expiresAt ? Math.max(0, Math.floor((new Date(data.expiresAt).getTime() - now) / 1000)) : null;
  const mmss = secondsLeft === null ? "--:--" : `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`;

  const total = data.total ?? 0;
  const remaining = budget - total;
  const highValue = total > HIGH_VALUE_LIMIT;

  return (
    <div className="overflow-hidden rounded-2xl border border-stone-300 bg-white shadow-xs">
      <div className="flex items-center justify-between bg-gradient-to-r from-[#EA580C] to-[#F59E0B] px-4 py-2.5">
        <p className="font-mono text-[11px] font-semibold uppercase tracking-widest text-white">Order preview · Ticket</p>
        <span className="rounded-full bg-white/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-white">
          {mmss}
        </span>
      </div>

      <div className="space-y-1.5 px-4 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-bold text-stone-900">{data.restaurantName ?? "Restaurant"}</span>
          <span className="text-xs text-stone-600">
            {data.etaMinutes !== undefined ? `${data.etaMinutes} min` : "ETA —"} · {data.city ?? "—"}
          </span>
        </div>
        <div className="space-y-1">
          {data.items.map((item, index) => (
            <div key={index} className="flex items-baseline justify-between gap-3 text-sm">
              <span className="text-stone-700">
                {item.quantity} × <span className="font-medium text-stone-900">{item.name}</span>
              </span>
              <span className="tabular-nums text-stone-900">{rupees((item.price ?? 0) * item.quantity)}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="mx-4 border-dashed border-stone-300" />

      <div className="space-y-1 px-4 py-3 text-sm tabular-nums">
        {data.subtotal !== undefined && (
          <div className="flex justify-between text-stone-600">
            <span>Subtotal</span>
            <span>{rupees(data.subtotal)}</span>
          </div>
        )}
        {data.deliveryFee !== undefined && (
          <div className="flex justify-between text-stone-600">
            <span>Delivery fee</span>
            <span>{rupees(data.deliveryFee)}</span>
          </div>
        )}
        <div className="flex justify-between pt-1 text-base font-bold text-stone-900">
          <span>Total</span>
          <span className="font-mono">{rupees(total)}</span>
        </div>
      </div>

      <div className="px-4 pb-3">
        <span
          className={clsx(
            "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold",
            highValue
              ? "bg-amber-50 text-amber-800 border border-amber-200"
              : "bg-emerald-50 text-emerald-800 border border-emerald-200",
          )}
        >
          <span className={clsx("size-1.5 rounded-full", highValue ? "bg-amber-500" : "bg-emerald-500")} aria-hidden />
          {highValue
            ? `Above ₹2,000 · needs a second confirmation`
            : `${rupees(remaining)} left from your ₹${budget.toLocaleString("en-IN")} limit`}
        </span>
      </div>

      <div className="flex gap-2 border-t border-stone-200 px-4 py-3">
        <button
          onClick={onConfirm}
          className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#EA580C] px-4 text-sm font-semibold text-white transition-all hover:bg-[#C2410C] active:scale-95"
        >
          Yes, place order
        </button>
        <button
          onClick={onDecline}
          className="inline-flex h-10 items-center justify-center rounded-xl border border-stone-300 bg-white px-4 text-sm font-semibold text-stone-700 transition-all hover:bg-stone-100 active:scale-95"
        >
          Not now
        </button>
      </div>

      {data.confirmationId && (
        <p className="px-4 pb-3 font-mono text-[10px] text-stone-400">
          Confirmation ID: {data.confirmationId}
        </p>
      )}
      <p className="px-4 pb-3 text-[11px] text-muted text-center">
        Review expires in {mmss}
      </p>
    </div>
  );
}

function readableError(error: Error): string {
  try {
    return errorText(JSON.parse(error.message).error) ?? error.message;
  } catch {
    return errorText(error.message) || "Genie could not answer. Please try again.";
  }
}

function Message({
  message,
  onRetryLast,
  budget,
  onConfirmOrder,
  onDeclineOrder,
  mounted,
  allergens,
}: {
  message: UIMessage;
  onRetryLast: () => void;
  budget: number;
  onConfirmOrder: () => void;
  onDeclineOrder: () => void;
  mounted: boolean;
  allergens?: string[];
}) {
  const text = message.parts.filter(isTextUIPart).map((part) => part.text).join("\n\n");
  const tools = message.parts.filter(isToolUIPart);
  const hasText = text.trim().length > 0;
  const hasToolError = tools.some((part) => part.state === "output-error");
  const emptyAssistant = message.role === "assistant" && !hasText && tools.length === 0;
  const preview = message.role === "assistant" ? getPreviewOutput(message) : null;

  if (message.role === "user") {
    return (
      <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-bl-md bg-[#EA580C] px-4 py-2.5 font-medium text-white whitespace-pre-wrap wrap-anywhere">
        {text}
      </p>
    );
  }

  return (
    <article aria-label="Genie" className="flex gap-3">
      <span className="hidden size-8 shrink-0 place-items-center rounded-lg bg-[#EA580C]/15 text-[#EA580C] sm:flex">
        <Flame className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 space-y-3">
        <div className="flex items-start gap-2">
          {hasText && <AssistantContent text={text} />}
          <SpeakerButton text={stripMarkdown(text)} />
        </div>
        {tools.length > 0 && <ToolTrace parts={tools} allergens={allergens} />}
        {preview && (
          <PreviewTicket data={preview} budget={budget ?? 0} onConfirm={onConfirmOrder} onDecline={onDeclineOrder} mounted={mounted} />
        )}
        {(emptyAssistant || hasToolError) && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#FBCCD1] bg-[#FDF2F2] p-2.5 text-sm text-[#9C2B2B]">
            <span className="min-w-0 flex-1">
              {hasToolError ? "A tool call failed, so Genie could not finish this reply." : "Genie did not return a reply."}
            </span>
            <button
              onClick={onRetryLast}
              className="rounded-lg border border-[#FBCCD1] px-3 py-1 font-medium text-[#9C2B2B] transition-all duration-150 hover:bg-[#FDF2F2] active:scale-95"
            >
              Retry now
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

/** Human-readable one-line summary for a tool call. */
function getToolSummary(part: ToolPart): string {
  const name = getToolName(part);
  const input = (part.input ?? {}) as Record<string, unknown>;
  if (name === "search_restaurants") {
    const count = typeof input.query === "string" ? `query "${input.query}"` : "all";
    return `Search restaurants · ${count} · search_restaurants`;
  }
  if (name === "add_to_cart") {
    return `Update cart · ${input.dishId ?? "dish"} × ${input.quantity ?? 1} · add_to_cart`;
  }
  if (name === "preview_order") return "Preview order · preview_order";
  if (name === "place_order") return "Place order · place_order";
  if (name === "view_cart") return "View cart · view_cart";
  if (name === "track_order") return `Track order · ${input.orderId ?? "—"} · track_order`;
  if (name === "cancel_order") return `Cancel order · ${input.orderId ?? "—"} · cancel_order`;
  if (name === "get_menu") return `Get menu · ${input.restaurantId ?? "—"} · get_menu`;
  return name;
}

/** True when a search_restaurants query contains an active allergen and returned zero results. */
function isAllergenBlockedSearch(part: ToolPart, allergens: string[]): boolean {
  if (getToolName(part) !== "search_restaurants") return false;
  if (part.state !== "output-available") return false;
  const input = (part.input ?? {}) as Record<string, unknown>;
  const query = typeof input.query === "string" ? input.query.toLowerCase() : "";
  if (!query) return false;
  const matched = allergens.some((allergen) => {
    const a = allergen.trim().toLowerCase();
    return a.length > 0 && query.includes(a);
  });
  if (!matched) return false;
  const output = part.output as unknown;
  if (Array.isArray(output)) return output.length === 0;
  if (output && typeof output === "object") {
    const results = (output as { results?: unknown }).results;
    if (Array.isArray(results)) return results.length === 0;
  }
  return false;
}

function traceStatus(part: ToolPart, allergens: string[] = []): { label: string; className: string } {
  if (part.state === "output-available") {
    // An allergen-matching search that returned zero results is a safety filter, not a pass.
    if (isAllergenBlockedSearch(part, allergens)) {
      return { label: "GUARDRAIL BLOCKED (Allergen Filtered)", className: "bg-rose-50 text-rose-700 border-rose-200" };
    }
    return { label: "GUARDRAIL PASSED", className: "bg-safe-bg text-safe border-safe/20" };
  }
  if (part.state !== "output-error") {
    return { label: "RUNNING", className: "bg-surface/50 text-muted border-[#EBE7E0] motion-safe:animate-pulse" };
  }
  return part.errorText.startsWith("GUARDRAIL_")
    ? { label: "GUARDRAIL BLOCKED", className: "bg-[#FDF2F2] text-[#9C2B2B] border-[#FBCCD1]/50" }
    : { label: "FAILED", className: "bg-[#FDF6EC] text-[#9C4A0C] border-[#F3D9B4]/50" };
}

function ToolTrace({ parts, allergens }: { parts: ToolPart[]; allergens?: string[] }) {
  const hasPreview = parts.some((part) => getToolName(part) === "preview_order" && part.state === "output-available");
  return (
    <div className="space-y-1.5 mt-2">
      <h3 className="text-stone-900 text-sm font-bold tracking-tight">
        Tool & Guardrail Trace
        <span className="ml-2 text-xs font-normal text-muted">
          ▾ {parts.length} tool call{parts.length === 1 ? "" : "s"}
          {hasPreview ? " · Preview order" : ""}
        </span>
      </h3>
      {parts.map((part) => (
        <TraceCard key={part.toolCallId} part={part} allergens={allergens} />
      ))}
    </div>
  );
}

function TraceCard({ part, allergens }: { part: ToolPart; allergens?: string[] }) {
  const { label, className } = traceStatus(part, allergens ?? []);
  const failed = part.state === "output-error";

  return (
    <details open={failed} className="group rounded-xl border border-[#EBE7E0] bg-[#F7F5F0] text-sm">
      <summary className="flex list-none items-center gap-2 px-3 py-2 cursor-pointer [&::-webkit-details-marker]:hidden">
        <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-xs text-stone-700 sm:text-sm">{getToolSummary(part)}</span>
        <code className="hidden shrink-0 font-mono text-[10px] text-muted mono md:block">{getToolName(part)}</code>
        <span className={clsx("shrink-0 rounded-md px-2 py-0.5 text-[10px] font-semibold sm:text-[11px]", className)}>
          {label}
        </span>
      </summary>
      <div className="space-y-2 border-t border-[#EBE7E0] p-3">
        {failed && <p className="text-[#9C2B2B]">{part.errorText}</p>}
        <Json title="Input" value={part.input} />
        {part.state === "output-available" && <Json title="Result" value={part.output} />}
      </div>
    </details>
  );
}

function Json({ title, value }: { title: string; value: unknown }) {
  return (
    <div>
      <p className="mb-1 text-xs text-muted">{title}</p>
      <pre className="max-h-56 overflow-auto rounded-lg border border-[#EBE7E0] bg-black/5 p-2 font-mono text-xs text-muted mono">
        {JSON.stringify(value ?? {}, null, 2)}
      </pre>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Left column — composer / input bar                                 */
/* ------------------------------------------------------------------ */

function Composer({
  busy,
  disabled,
  micSupported,
  voiceListening,
  voiceTranscript,
  mounted,
  onStartVoice,
  onStopVoice,
  onSend,
  onStop,
}: {
  busy: boolean;
  disabled: boolean;
  micSupported: boolean;
  voiceListening: boolean;
  voiceTranscript: string;
  mounted: boolean;
  onStartVoice: () => void;
  onStopVoice: () => void;
  onSend: (text: string) => void;
  onStop: () => void;
}) {
  const [input, setInput] = useState("");
  const [placeholderIndex, setPlaceholderIndex] = useState(0);
  const [showQuickPresets, setShowQuickPresets] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const presetsRef = useRef<HTMLDivElement>(null);
  const canSend = !busy && !disabled && input.trim() !== "";

  useEffect(() => {
    if (!mounted) return;
    const id = setInterval(() => setPlaceholderIndex((i) => (i + 1) % INPUT_PLACEHOLDERS.length), 3200);
    return () => clearInterval(id);
  }, [mounted]);

  const placeholder = INPUT_PLACEHOLDERS[placeholderIndex];

  // Quick Presets popover: close on click-outside, Escape, or selection.
  useEffect(() => {
    if (!showQuickPresets) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setShowQuickPresets(false);
      }
    }
    function onPointerDown(event: MouseEvent) {
      if (presetsRef.current && !presetsRef.current.contains(event.target as Node)) {
        setShowQuickPresets(false);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [showQuickPresets]);

  const QUICK_PRESETS: { section: string; items: { label: string; text: string }[] }[] = [
    {
      section: "Smart Filters & Hinglish",
      items: [
        { label: "💰 Budget Meal (Under ₹250)", text: "Show me safe meals under ₹250 including delivery" },
        { label: "🌿 Pure Jain & Mild (Hinglish)", text: "Bhai kuch pure Jain aur mild mangwa do under ₹400" },
      ],
    },
    {
      section: "Guardrail Live Tests",
      items: [
        { label: "🛡️ Test Peanut Allergy Block", text: "Order a dish containing peanuts to test my allergy guardrail" },
        { label: "👑 ₹2,500 Feast (2x Confirm)", text: "Order 10 paneer biryanis for an office party" },
      ],
    },
    {
      section: "Cart & Order Actions",
      items: [
        { label: "🧾 Preview Cart & Bill", text: "Preview my order and show the final bill" },
        { label: "🛵 Track Latest Order", text: "Track my latest order" },
      ],
    },
  ];

  function runPreset(text: string) {
    setShowQuickPresets(false);
    onSend(text);
  }

  function submit() {
    if (!canSend) return;
    onSend(input.trim());
    setInput("");
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="shrink-0 pt-2 pb-1"
    >
      <div className="max-w-2xl mx-auto w-full rounded-full bg-white border border-[#E5E0D8] px-3 py-1.5 shadow-xs flex items-center gap-2">
        <div className="relative shrink-0" ref={presetsRef}>
          <button
            type="button"
            onClick={() => setShowQuickPresets((prev) => !prev)}
            aria-label="Quick presets"
            aria-haspopup="dialog"
            aria-expanded={showQuickPresets}
            title="Quick presets"
            className="grid size-9 place-items-center rounded-full text-muted hover:bg-surface hover:text-stone-900"
          >
            <Sparkles className="size-4" aria-hidden />
          </button>
          {showQuickPresets && (
            <div
              role="dialog"
              aria-label="Quick presets"
              onClick={(event) => event.stopPropagation()}
              className="absolute bottom-full left-0 z-40 mb-2 w-72 rounded-2xl border border-[#EBE7E0] bg-white p-2 shadow-lg"
            >
              {QUICK_PRESETS.map((group) => (
                <div key={group.section} className="mb-1 last:mb-0">
                  <p className="px-2 pb-1 pt-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
                    {group.section}
                  </p>
                  <div className="space-y-0.5">
                    {group.items.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => runPreset(item.text)}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-stone-700 transition-colors hover:bg-orange-50 active:scale-[0.99]"
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <textarea
          ref={textareaRef}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          rows={1}
          maxLength={2000}
          aria-label="Message Genie"
          placeholder={placeholder}
          className="min-w-0 flex-1 resize-none bg-transparent py-1.5 text-sm text-ink placeholder:text-stone-400 focus:outline-none"
        />
        {micSupported ? (
          <button
            type="button"
            onClick={voiceListening ? onStopVoice : onStartVoice}
            aria-pressed={voiceListening}
            aria-label={voiceListening ? "Stop listening" : "Voice input"}
            title={voiceListening ? "Stop listening" : "Voice input"}
            className={clsx(
              "grid size-9 shrink-0 place-items-center rounded-full border transition-all duration-150 active:scale-95",
              voiceListening
                ? "bg-rose-600 text-white border-rose-600 animate-pulse"
                : "bg-white text-stone-600 border-[#EBE7E0] hover:bg-surface",
            )}
          >
            {voiceListening ? <MicOff className="size-4" aria-hidden /> : <Mic className="size-4" aria-hidden />}
          </button>
        ) : null}
        {busy ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="Stop"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[#EA580C] transition-all duration-150 active:scale-95 motion-safe:animate-pulse"
          >
            <Square className="size-4 fill-current" aria-hidden />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!canSend}
            aria-label="Send"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#EA580C] text-white transition-all hover:bg-[#C2410C] active:scale-95 disabled:opacity-40"
          >
            <ArrowRight className="size-4" aria-hidden />
          </button>
        )}
      </div>
      {voiceTranscript && (
        <p className="text-[11px] text-muted mono truncate">{voiceTranscript}</p>
      )}
      <p className="text-[11px] text-[#78716C] text-center mt-1.5">
        Simulated orders only. No real payments or deliveries.
      </p>
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Right column — cart card                                           */
/* ------------------------------------------------------------------ */

function EmptyCartBagIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      {/* Shopping bag */}
      <path d="M16 22L12 30v14a10 10 0 0 0 10 10h14a10 10 0 0 0 10-10V30l-4-8" />
      <path d="M24 22a8 8 0 0 1 16 0" />
      {/* Ribbon */}
      <path d="M30 22v30M34 22v30" />
      {/* Veggies spilling */}
      <circle cx="20" cy="48" r="5" fill="#34D399" stroke="none" />
      <circle cx="32" cy="52" r="5" fill="#FBBF24" stroke="none" />
      <circle cx="44" cy="48" r="5" fill="#FB7185" stroke="none" />
      <circle cx="28" cy="58" r="4" fill="#F87171" stroke="none" />
      <path d="M20 40l3 3M40 40l-3 3M24 44l4 4" />
    </svg>
  );
}

interface GroupParticipant {
  id: string;
  name: string;
}

interface GroupOrderState {
  active: boolean;
  participants: GroupParticipant[];
  inviteUrl: string | null;
}

/** Mock friend names from earlier versions — never allowed in live participants. */
const MOCK_FRIEND_NAMES = new Set(["priya", "aarav"]);

/** Strips any pre-filled/mock friend names so participants always start with only the host. */
function sanitizeParticipants(participants: GroupParticipant[]): GroupParticipant[] {
  const cleaned = participants.filter(
    (p) => p && p.name && !MOCK_FRIEND_NAMES.has(p.name.trim().toLowerCase()),
  );
  // Ensure the host is present and first, as "You (Host)".
  const host = cleaned.find((p) => p.id === "host" || p.name.toLowerCase() === "you (host)");
  const rest = cleaned.filter((p) => p !== host);
  return host ? [host, ...rest] : [{ id: "host", name: "You (Host)" }, ...rest];
}

function GroupOrderPanel({
  cart,
  group,
  copiedLink,
  refreshingCart,
  onToggleGroup,
  onCopyLink,
  onRefreshCart,
}: {
  cart: Cart | null;
  group: GroupOrderState;
  copiedLink: boolean;
  refreshingCart: boolean;
  onToggleGroup: () => void;
  onCopyLink: () => void;
  onRefreshCart: () => void;
}) {
  if (!group.active) {
    return (
      <button
        onClick={onToggleGroup}
        className="mt-3 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#EBE7E0] bg-white text-xs font-semibold text-stone-700 transition-all duration-150 hover:border-[#EA580C] hover:bg-orange-50 active:scale-95"
      >
        <Users className="size-3.5" aria-hidden />
        Group order — share this cart
      </button>
    );
  }

  const total = cart?.total ?? 0;
  const split = group.participants.length > 0 ? Math.round(total / group.participants.length) : 0;

  return (
    <div className="mt-3 rounded-xl border border-[#FBCCD1]/60 bg-[#FDF2F2] p-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Users className="size-4 text-[#9C2B2B]" aria-hidden />
          <h3 className="text-sm font-bold text-stone-900">Group order</h3>
        </div>
        <button
          onClick={onToggleGroup}
          aria-label="Close group order"
          title="Close group order"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-stone-500 transition-all hover:bg-stone-100 hover:text-stone-900 active:scale-95"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>

      {group.inviteUrl && (
        <div className="mt-2 flex gap-1.5">
          <span className="flex-1 truncate rounded-lg border border-[#FBCCD1]/60 bg-white px-2 py-1.5 text-[11px] font-mono mono text-[#9C2B2B]">
            {group.inviteUrl}
          </span>
          <button
            onClick={onCopyLink}
            aria-label={copiedLink ? "Copied invite link" : "Copy invite link"}
            className={clsx(
              "grid size-8 shrink-0 place-items-center rounded-lg border transition-all",
              copiedLink
                ? "border-emerald-200 bg-emerald-50 text-emerald-600"
                : "border-[#FBCCD1]/60 bg-white text-[#9C2B2B] hover:bg-[#FBE7E7]",
            )}
          >
            {copiedLink ? <Check className="size-4" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
          </button>
          <button
            onClick={onRefreshCart}
            aria-label="Refresh shared cart and participants"
            className="grid size-8 shrink-0 place-items-center rounded-lg border border-[#FBCCD1]/60 bg-white text-[#9C2B2B] transition-all hover:bg-[#FBE7E7]"
          >
            <RefreshCw className={clsx("size-3.5 transition-transform", refreshingCart && "animate-spin text-[#EA580C]")} aria-hidden />
          </button>
        </div>
      )}

      <div className="mt-3 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">Participants</span>
        <span className="text-[11px] text-muted">{group.participants.length} joined</span>
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-1.5">
        {group.participants.map((participant) => (
          <li
            key={participant.id}
            className={clsx(
              "rounded-full px-2 py-1 text-[11px] font-medium",
              participant.id === "host" ? "bg-[#EA580C] text-white" : "bg-white text-stone-700",
            )}
          >
            {participant.id === "host" ? "You (Host)" : participant.name}
          </li>
        ))}
      </ul>

      <dl className="mt-3 flex items-center justify-between border-t border-[#FBCCD1]/60 pt-2 text-sm tabular-nums">
        <dt className="text-stone-700">
          Total · {group.participants.length} people
        </dt>
        <dd className="font-mono font-bold text-stone-900">{rupees(split)} each</dd>
      </dl>
    </div>
  );
}

function CartCard({
  cart,
  busy,
  onRefresh,
  onClear,
  onAdjust,
  onReviewOrder,
  group,
  onToggleGroup,
  copiedLink,
  refreshingCart,
  onCopyLink,
  onRefreshCart,
}: {
  cart: Cart | null;
  busy: boolean;
  onRefresh: () => void;
  onClear: () => void;
  onAdjust: (dishId: string, delta: number) => void;
  onReviewOrder: () => void;
  group: GroupOrderState;
  onToggleGroup: () => void;
  copiedLink: boolean;
  refreshingCart: boolean;
  onCopyLink: () => void;
  onRefreshCart: () => void;
}) {
  return (
    <section aria-label="Cart" className="card p-4 border border-[#EBE7E0]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-stone-900 text-base font-bold tracking-tight">Your cart</h2>
          {cart?.restaurant && (
            <p className="truncate text-sm text-muted">{cart.restaurant.name}, about {cart.restaurant.etaMinutes} min</p>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={onRefresh}
            disabled={busy}
            aria-label="Refresh cart and orders"
            className="rounded-lg border border-[#EBE7E0] p-2 text-muted hover:border-[#EA580C] hover:text-stone-900 disabled:opacity-40"
          >
            <RefreshCw className={clsx("h-3.5 w-3.5 transition-transform", refreshingCart ? "animate-spin text-[#EA580C]" : "")} aria-hidden />
          </button>
        </div>
      </div>

      {!cart ? (
        <div className="mt-4 h-24 rounded-xl bg-[#F7F5F0] animate-pulse" />
      ) : cart.items.length === 0 ? (
        <div className="mt-4 flex flex-col items-center gap-2 text-center">
          <img
            src="/empty-cart-bag.webp"
            alt="Empty cart bag"
            loading="eager"
            decoding="sync"
            onError={(event) => {
              const target = event.currentTarget;
              target.style.display = "none";
            }}
            className="mx-auto my-2 h-28 w-28 rounded-2xl bg-white/80 object-contain p-1 select-none"
          />
          <p className="font-bold text-stone-900">Your cart is empty</p>
          <p className="text-sm text-muted">Ask Genie for a recommendation or explore nearby restaurants.</p>
          <button
            onClick={onToggleGroup}
            className="mt-1 inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#EBE7E0] bg-white px-3 text-xs font-semibold text-stone-700 transition-all duration-150 hover:border-[#EA580C] hover:bg-orange-50 active:scale-95"
          >
            <Users className="size-3.5" aria-hidden />
            Group order — share this cart
          </button>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between mb-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted uppercase tracking-wider">
              Items
              <span className="grid size-5 place-items-center rounded-full bg-[#EA580C] text-[10px] font-bold text-white">
                {cart.items.reduce((sum, i) => sum + i.quantity, 0)}
              </span>
            </span>
            <button
              onClick={onClear}
              disabled={busy}
              className="text-xs font-medium text-[#9C2B2B] hover:bg-[#FDF2F2] px-2 py-1 rounded disabled:opacity-40"
            >
              Clear
            </button>
          </div>
          <ul className="mt-2 space-y-2.5 text-sm">
            {cart.items.map((item) => (
              <li key={item.dishId} className="flex items-center gap-2.5">
                <DietMark diet={item.diet} />
                <span className="min-w-0 flex-1 text-ink">{item.name}</span>
                <div className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#EBE7E0]">
                  <button
                    onClick={() => onAdjust(item.dishId, -1)}
                    aria-label={`Decrease ${item.name}`}
                    className="grid size-6 place-items-center rounded-l-lg text-ink hover:bg-surface"
                  >
                    <Minus className="size-3.5" aria-hidden />
                  </button>
                  <span className="w-5 text-center tabular-nums font-semibold text-ink">{item.quantity}</span>
                  <button
                    onClick={() => onAdjust(item.dishId, 1)}
                    aria-label={`Increase ${item.name}`}
                    className="grid size-6 place-items-center rounded-r-lg text-ink hover:bg-surface"
                  >
                    <Plus className="size-3.5" aria-hidden />
                  </button>
                </div>
                <span className="w-16 shrink-0 text-right tabular-nums font-mono text-xs mono">{rupees(item.lineTotal)}</span>
              </li>
            ))}
          </ul>
          <dl className="mt-4 space-y-1.5 border-t border-[#EBE7E0] pt-3 text-sm tabular-nums">
            <Row label="Subtotal" value={cart.subtotal} />
            <Row label="Delivery fee" value={cart.deliveryFee} />
            <div className="flex justify-between pt-1 text-base font-bold text-ink">
              <dt>Total</dt>
              <dd className="font-mono mono">{rupees(cart.total)}</dd>
            </div>
          </dl>
          <HighValueMeter total={cart.total} />
          <button
            onClick={onReviewOrder}
            disabled={busy}
            className="mt-4 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-[#EA580C] px-4 text-sm font-semibold text-white transition-all hover:bg-[#C2410C] active:scale-95 disabled:opacity-40"
          >
            Review order
          </button>
          <GroupOrderPanel
            cart={cart}
            group={group}
            copiedLink={copiedLink}
            refreshingCart={refreshingCart}
            onToggleGroup={onToggleGroup}
            onCopyLink={onCopyLink}
            onRefreshCart={onRefreshCart}
          />
        </>
      )}
    </section>
  );
}

function Row({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex justify-between text-muted">
      <dt>{label}</dt>
      <dd>{rupees(value)}</dd>
    </div>
  );
}

function DietMark({ diet }: { diet: string }) {
  const [label, color] =
    diet === "veg" ? ["Veg", "text-safe"] : diet === "nonveg" ? ["Non-veg", "text-[#9C2B2B]"] : ["Egg", "text-[#9C740C]"];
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
      <div className="flex justify-between text-muted">
        <span>₹2,000 safety limit</span>
        <span className="tabular-nums font-mono mono">{rupees(total)} / {rupees(HIGH_VALUE_LIMIT)}</span>
      </div>
      <div
        role="meter"
        aria-label="₹2,000 safety limit"
        aria-valuemin={0}
        aria-valuemax={HIGH_VALUE_LIMIT}
        aria-valuenow={Math.min(total, HIGH_VALUE_LIMIT)}
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#F7F5F0]"
      >
        <div
          style={{ width: `${percent}%` }}
          className={clsx("h-full rounded-full transition-[width] duration-500", exceeded ? "bg-[#9C2B2B]" : percent >= 75 ? "bg-[#EA580C]" : "bg-safe")}
        />
      </div>
      <p className={clsx("mt-1.5", exceeded ? "text-[#9C2B2B]" : "text-muted")}>
        {exceeded
          ? "Above the safety limit: this order needs a second confirmation."
          : "Orders above ₹2,000 need a second confirmation."}
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Explore tab — searchable safe restaurants with 1-click Add          */
/* ------------------------------------------------------------------ */

function ExploreView({
  restaurants,
  loading,
  query,
  onQueryChange,
  filter,
  onFilterChange,
  onAdd,
  city,
  diet,
  activeRestaurantId,
}: {
  restaurants: RestaurantHit[];
  loading: boolean;
  query: string;
  onQueryChange: (value: string) => void;
  filter: ExploreFilter;
  onFilterChange: (filter: ExploreFilter) => void;
  onAdd: (dishId: string, restaurantId: string) => void;
  city: string;
  diet: string;
  activeRestaurantId?: string | null;
}) {
  // The server already applied the active filter. Flatten, dedupe by normalized name, and when the
  // active profile is non-veg, surface non-veg dishes first at the top of the feed.
  const [recentlyAddedIds, setRecentlyAddedIds] = useState<Record<string, boolean>>({});
  const addTimer = useRef<Record<string, number>>({});
  const markAdded = (dishId: string) => {
    setRecentlyAddedIds((prev) => ({ ...prev, [dishId]: true }));
    if (addTimer.current[dishId]) clearTimeout(addTimer.current[dishId]);
    addTimer.current[dishId] = window.setTimeout(() => {
      setRecentlyAddedIds((prev) => {
        const next = { ...prev };
        delete next[dishId];
        return next;
      });
    }, 1800);
  };

  // Group dishes by their parent restaurant, sort restaurants top-rated first,
  // and keep every dish attached to its restaurantId/restaurantName.
  const restaurantGroups = restaurants
    .slice()
    .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
    .map((restaurant) => {
      const seenDishes = new Set<string>();
      const dishes = getDishes(restaurant)
        .filter((dish) => {
          const key = dish.name.trim().toLowerCase();
          if (seenDishes.has(key)) return false;
          seenDishes.add(key);
          return true;
        })
        .map((dish) => ({ ...dish, restaurantId: restaurant.id, restaurantName: restaurant.name }));
      return { restaurant, dishes };
    })
    .filter((group) => group.dishes.length > 0);

  return (
    <div className="no-scrollbar flex min-h-0 w-full flex-col items-center overflow-y-auto">
      <div className="w-full max-w-4xl flex flex-col items-center text-center">
        <div className="flex flex-col items-center gap-1">
          <h2 className="font-serif italic text-3xl sm:text-4xl font-normal text-[#1C1917] tracking-tight">Explore</h2>
          <p className="text-sm text-muted">Curated safe dishes available right now in {city}</p>
        </div>

        <div className="mt-3 flex w-full flex-wrap items-center justify-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-stone-400" aria-hidden />
            <input
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder="Search restaurants or dishes…"
              aria-label="Search restaurants"
              className="w-full rounded-xl border border-[#E5E0D8] bg-white py-2 pl-9 pr-3 text-sm text-ink placeholder:text-stone-400 focus:border-[#EA580C] focus:outline-none sm:w-64"
            />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          {EXPLORE_FILTERS.map((option) => (
            <button
              key={option.id}
              onClick={() => onFilterChange(option.id)}
              aria-pressed={filter === option.id}
              className={clsx(
                "rounded-full border px-3 py-1 text-xs font-semibold transition-all duration-150 active:scale-95",
                filter === option.id
                  ? "bg-[#EA580C] text-white border-[#EA580C]"
                  : "bg-white text-stone-600 border-[#EBE7E0] hover:bg-orange-50/60",
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <div className="w-full max-w-3xl px-1 pb-4 pt-6">
        {loading ? (
          <div className="space-y-3">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="h-32 animate-pulse rounded-2xl bg-[#F7F5F0]" />
            ))}
          </div>
        ) : restaurantGroups.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted">No open places match that search. Try a different dish or filter.</p>
        ) : (
          <div className="mx-auto w-full space-y-4">
            {restaurantGroups.map(({ restaurant, dishes }) => {
              const isActive = activeRestaurantId != null && restaurant.id === activeRestaurantId;
              return (
                <section
                  key={restaurant.id}
                  aria-label={`${restaurant.name}`}
                  className={clsx(
                    "relative overflow-hidden rounded-2xl border bg-white transition-colors",
                    isActive ? "border-emerald-500 ring-1 ring-emerald-500" : "border-[#EBE7E0]",
                  )}
                >
                  <header className="border-b border-[#EBE7E0] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <h3 className="truncate text-base font-bold text-stone-900">{restaurant.name}</h3>
                        {isActive && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-600 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-white">
                            <Check className="size-3" aria-hidden /> Active in cart
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-700">
                          <span aria-hidden>⭐</span> {(restaurant.rating ?? 4.5).toFixed(1)}
                        </span>
                        <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[#F7F5F0] px-2 py-1 text-[11px] font-semibold text-stone-600">
                          <span aria-hidden>📍</span> {(restaurant.distanceKm ?? 2.4).toFixed(1)} km
                        </span>
                        <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[#F7F5F0] px-2 py-1 text-[11px] font-semibold text-stone-600">
                          <span aria-hidden>⏱️</span> {restaurant.etaMinutes ?? 28} mins
                        </span>
                      </div>
                    </div>
                    <p className="mt-0.5 text-xs text-stone-500">
                      {restaurant.cuisine} · {restaurant.city}
                    </p>
                  </header>

                  <ul className="divide-y divide-[#EBE7E0]">
                    {dishes.map((dish) => (
                      <li key={dish.id} className="flex items-center gap-3 p-3.5">
                        <DietMark diet={dish.diet} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-semibold text-stone-900">{dish.name}</span>
                            <span className="rounded bg-[#F7F5F0] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-stone-500">
                              {dish.spiceLevel}
                            </span>
                          </div>
                        </div>
                        <span className="shrink-0 text-sm font-bold text-stone-900 tabular-nums">₹{dish.price}</span>
                        <button
                          onClick={() => {
                            markAdded(dish.id);
                            onAdd(dish.id, dish.restaurantId);
                          }}
                          aria-label={`Add ${dish.name} from ${restaurant.name} to cart`}
                          className={clsx(
                            "inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg px-3 text-xs font-semibold transition-all active:scale-95",
                            recentlyAddedIds[dish.id]
                              ? "bg-emerald-600 text-white hover:bg-emerald-700"
                              : "bg-[#EA580C] text-white hover:bg-[#C2410C]",
                          )}
                        >
                          {recentlyAddedIds[dish.id] ? (
                            <>
                              <Check className="h-3.5 w-3.5" aria-hidden />
                              Added
                            </>
                          ) : (
                            <>
                              <Plus className="size-3.5" aria-hidden />
                              Add
                            </>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Orders tab                                                         */
/* ------------------------------------------------------------------ */

function OrdersView({
  orders,
  busy,
  onCancel,
  onStartOrdering,
  onReorder,
}: {
  orders: Order[];
  busy: boolean;
  onCancel: (id: string) => void;
  onStartOrdering: () => void;
  onReorder: (order: Order) => void;
}) {
  const active = orders.filter(isActive);
  const past = orders.filter((order) => !isActive(order));

  return (
    <div className="no-scrollbar flex min-h-0 w-full flex-col items-center overflow-y-auto">
      <div className="flex w-full max-w-3xl flex-col items-center">
        <div className="text-center">
          <h2 className="font-serif italic text-3xl sm:text-4xl font-normal text-[#1C1917] tracking-tight text-center">Your Live & Past Orders</h2>
          <p className="text-sm text-muted">Track your order in real time and review past deliveries.</p>
        </div>

        {orders.length === 0 ? (
          <div className="mt-6 flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-[#EBE7E0] bg-white p-8 text-center">
            <ShoppingBag className="size-12 text-[#EA580C]/40" aria-hidden />
            <p className="font-semibold text-stone-900">No orders yet</p>
            <p className="text-sm text-muted">When you place your first order, it will show up here with live tracking.</p>
            <button
              onClick={onStartOrdering}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#EA580C] px-4 text-sm font-semibold text-white transition-all hover:bg-[#C2410C] active:scale-95"
            >
              Start ordering with Genie
            </button>
          </div>
        ) : (
          <>
            <div className="mt-6 w-full">
              <h3 className="text-lg sm:text-xl font-bold text-[#1C1917] tracking-tight">Live orders</h3>
              {active.length === 0 ? (
                <p className="mt-2 text-sm text-muted">No active orders right now.</p>
              ) : (
                <div className="mt-3 space-y-4">
                  {active.map((order) => (
                    <article key={order.id} className="rounded-xl border border-[#EBE7E0] bg-[#F7F5F0] p-3">
                      <OrderSummary order={order} />
                      <ProgressBar status={order.status} />
                      {canCancel(order) && (
                        <button
                          onClick={() => onCancel(order.id)}
                          disabled={busy}
                          className="mt-4 w-full rounded-lg border border-[#FBCCD1]/50 py-1.5 text-sm font-medium text-[#9C2B2B] hover:bg-[#FDF2F2] disabled:opacity-40"
                        >
                          Cancel
                        </button>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-6 w-full">
              <h3 className="text-lg sm:text-xl font-bold text-[#1C1917] tracking-tight">Past orders</h3>
              {past.length === 0 ? (
                <p className="mt-2 text-sm text-muted">No past orders yet.</p>
              ) : (
                <ul className="mt-2 divide-y divide-[#EBE7E0] rounded-xl border border-[#EBE7E0] bg-white">
                  {past.slice(0, 20).map((order) => (
                    <li key={order.id} className="px-4 py-3">
                      <div className="flex items-start justify-between gap-3">
                        <OrderSummary order={order} />
                        <button
                          onClick={() => onReorder(order)}
                          aria-label={`Reorder order from ${order.items[0]?.restaurantName ?? "this order"}`}
                          title="Reorder these items"
                          className="shrink-0 rounded-lg border border-[#EBE7E0] bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-700 transition-all hover:border-[#EA580C] hover:bg-orange-50 active:scale-95"
                        >
                          <RotateCcw className="inline-block size-3.5 align-[-0.1em] mr-1" aria-hidden />
                          Reorder
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Right column — preferences card                                    */
/* ------------------------------------------------------------------ */

function PreferencesCard({ user, onEdit }: { user: Profile; onEdit: () => void }) {
  return (
    <section aria-label="Preferences" className="card p-4 border border-[#EBE7E0]">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-stone-900 text-base font-bold tracking-tight">Your preferences</h2>
        <button onClick={onEdit} className="rounded-lg border border-[#EBE7E0] bg-white px-3 py-1.5 text-xs font-semibold text-ink transition-all duration-150 hover:border-[#EA580C] hover:bg-surface active:scale-95">
          Edit
        </button>
      </div>
      <div className="space-y-2.5 text-sm">
        <div className="flex items-start gap-2.5">
          <UtensilsCrossed className="mt-0.5 size-4 shrink-0 text-[#C2410C]" aria-hidden />
          <div className="min-w-0">
            <p className="text-muted text-xs">Diet</p>
            <p className="font-medium text-stone-900">{DIET_LABELS[user.diet] ?? user.diet}</p>
          </div>
        </div>
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-safe" aria-hidden />
          <div className="min-w-0">
            <p className="text-muted text-xs">Allergens</p>
            <p className="font-medium text-stone-900">{user.allergens.length > 0 ? user.allergens.join(", ") : "None"}</p>
          </div>
        </div>
        <div className="flex items-start gap-2.5">
          <Wallet className="mt-0.5 size-4 shrink-0 text-safe" aria-hidden />
          <div className="min-w-0">
            <p className="text-muted text-xs">Budget</p>
            <p className="font-mono font-medium text-stone-900">{rupees(user.budget)}</p>
          </div>
        </div>
        <div className="flex items-start gap-2.5">
          <MapPin className="mt-0.5 size-4 shrink-0 text-[#C2410C]" aria-hidden />
          <div className="min-w-0">
            <p className="text-muted text-xs">Address</p>
            <p className="font-medium text-stone-900">{user.address || "—"}</p>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Right column — order tracker                                       */
/* ------------------------------------------------------------------ */

function OrderTracker({ orders, busy, onCancel, onConnect }: { orders: Order[]; busy: boolean; onCancel: (id: string) => void; onConnect: () => void }) {
  const active = orders.filter(isActive);
  const past = orders.filter((order) => !isActive(order)).slice(0, 5);

  return (
    <section aria-label="Orders" className="card p-4 border border-[#EBE7E0]">
      <h2 className="text-stone-900 text-base font-bold tracking-tight">Order tracker</h2>
      {orders.length === 0 && (
        <p className="mt-3 text-sm text-muted">No orders yet. Once you confirm a bill, you can follow the order here.</p>
      )}

      {active.map((order) => (
        <article key={order.id} className="mt-4 rounded-xl border border-[#EBE7E0] bg-white p-3">
          <OrderSummary order={order} />
          <ProgressBar status={order.status} />
          {canCancel(order) && (
            <button
              onClick={() => onCancel(order.id)}
              disabled={busy}
              className="mt-4 w-full rounded-lg border border-[#FBCCD1]/50 py-1.5 text-sm font-medium text-[#9C2B2B] hover:bg-[#FDF2F2] disabled:opacity-40"
            >
              Cancel
            </button>
          )}
        </article>
      ))}

      {past.length > 0 && (
        <>
          <h3 className="mt-5 text-xs font-semibold text-muted uppercase tracking-wider">Past orders</h3>
          <ul className="mt-2 divide-y divide-[#EBE7E0]">
            {past.map((order) => (
              <li key={order.id} className="py-2.5">
                <OrderSummary order={order} />
              </li>
            ))}
          </ul>
        </>
      )}

      <button
        onClick={onConnect}
        className="mt-4 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-[#EBE7E0] bg-white px-3 text-xs font-semibold text-stone-700 transition-all duration-150 hover:border-[#EA580C] hover:bg-orange-50 active:scale-95"
      >
        <Sparkles className="size-3.5" aria-hidden />
        Connect an AI assistant
      </button>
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
        <p className="truncate font-medium text-ink">{order.items[0]?.restaurantName}</p>
        <p className="text-xs text-muted">{order.items.map((item) => `${item.quantity} x ${item.name}`).join(", ")}</p>
        <p className="mt-0.5 text-xs text-muted">{time}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className="font-medium tabular-nums text-ink">{rupees(order.totalAmount)}</p>
        <p
          className={clsx(
            "text-xs font-medium",
            order.status === "CANCELLED" ? "text-[#9C2B2B]" : order.status === "DELIVERED" ? "text-safe" : "text-[#EA580C]",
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
      <div className="absolute inset-x-[10%] top-2.5 h-[1px] border-[#EBE7E0]">
        <div
          style={{ width: `${(current / (STEPS.length - 1)) * 100}%` }}
          className="h-full bg-safe"
        />
      </div>
      <ol className="relative grid grid-cols-5">
        {STEPS.map((step, index) => (
          <li
            key={step.status}
            aria-current={index === current ? "step" : undefined}
            className="flex flex-col items-center gap-1.5 text-center text-[11px]"
          >
            <span
              className={clsx(
                "grid size-5 place-items-center rounded-full border transition-colors duration-500",
                index < current ? "border-safe bg-safe text-white" : index === current ? "border-[#EA580C] bg-[#EA580C] text-white motion-safe:animate-pulse" : "border-[#EBE7E0] bg-white",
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

/* ------------------------------------------------------------------ */
/* Join Group Order modal (friend opening a shared link)               */
/* ------------------------------------------------------------------ */

function JoinGroupModal({ onJoin, onClose }: { onJoin: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <div className="fixed inset-0 z-[110] bg-stone-900/45 backdrop-blur-md flex items-center justify-center p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Join group order"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-sm rounded-2xl border border-[#EBE7E0] bg-white/90 p-5 shadow-sm backdrop-blur-md"
      >
        <h2 className="text-stone-900 text-base font-bold tracking-tight">You&apos;re invited to a Group Order!</h2>
        <p className="mt-1 text-sm text-muted">Enter your name so the host and group know who joined.</p>
        <form
          className="mt-3 space-y-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) onJoin(name);
          }}
        >
          <input
            ref={inputRef}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Enter your name (e.g. Rahul, Sneha)..."
            aria-label="Your name"
            className="w-full rounded-xl border border-[#E5E0D8] bg-white px-3 py-2 text-sm text-ink placeholder:text-stone-400 focus:border-[#EA580C] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!name.trim()}
            className="inline-flex h-10 w-full items-center justify-center rounded-xl bg-[#EA580C] px-4 text-sm font-semibold text-white transition-all hover:bg-[#C2410C] active:scale-95 disabled:opacity-40"
          >
            Join Group
          </button>
        </form>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Header — MCP endpoint modal (backdrop + Esc + click-outside)        */
/* ------------------------------------------------------------------ */

function McpModal({ token, onClose }: { token: string; onClose: () => void }) {
  const [tab, setTab] = useState<"connect" | "playground">("connect");
  const cursorConfig = JSON.stringify(
    {
      mcpServers: {
        "twiggy-genie": {
          url: MCP_ENDPOINT,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  );
  const claudeConfig = JSON.stringify(
    {
      mcpServers: {
        "twiggy-genie": {
          command: "npx",
          args: ["-y", "mcp-remote", MCP_ENDPOINT, "--header", "Authorization:${AUTH_HEADER}"],
          env: { AUTH_HEADER: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  );

  const copy = (text: string) => {
    try {
      void navigator.clipboard.writeText(text);
    } catch { }
  };

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 backdrop-blur-md p-4 transition-opacity" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="MCP endpoint"
        onClick={(event) => event.stopPropagation()}
        className="no-scrollbar max-h-[88dvh] w-full max-w-2xl flex flex-col overflow-hidden rounded-2xl border border-[#EBE7E0] bg-white text-ink shadow-sm"
      >
        <div className="flex items-center justify-between border-b border-[#EBE7E0] px-5 pt-5">
          <h2 className="text-stone-900 text-base font-bold tracking-tight">MCP endpoint</h2>
          <button
            aria-label="Close"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted hover:bg-[#F7F5F0] hover:text-ink"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          <div className="mt-1 grid grid-cols-2 gap-1 rounded-xl border border-[#EBE7E0] bg-[#F7F5F0] p-1" role="tablist" aria-label="MCP modal tabs">
            <button
              role="tab"
              aria-selected={tab === "connect"}
              onClick={() => setTab("connect")}
              className={clsx(
                "rounded-lg px-3 py-1.5 text-xs font-semibold transition-all",
                tab === "connect" ? "bg-white text-ink shadow-sm" : "text-muted hover:text-ink",
              )}
            >
              Connect client
            </button>
            <button
              role="tab"
              aria-selected={tab === "playground"}
              onClick={() => setTab("playground")}
              className={clsx(
                "flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all",
                tab === "playground" ? "bg-white text-ink shadow-sm" : "text-muted hover:text-ink",
              )}
            >
              <FlaskConical className="size-3.5" aria-hidden />
              Live playground
            </button>
          </div>

          {tab === "playground" ? (
            <McpPlayground token={token} />
          ) : (
            <div className="mt-4 space-y-4">
              <div>
                <p className="text-xs font-semibold text-muted uppercase tracking-wider">Endpoint</p>
                <div className="mt-1 flex gap-2">
                  <span
                    title={MCP_ENDPOINT}
                    className="flex-1 rounded-xl border border-[#EBE7E0] bg-[#F7F5F0] px-3 py-2 text-sm font-mono mono truncate"
                  >
                    {MCP_ENDPOINT}
                  </span>
                  <button
                    onClick={() => copy(MCP_ENDPOINT)}
                    aria-label="Copy endpoint"
                    className="rounded-lg border border-[#EBE7E0] bg-white px-2.5 py-2 text-xs font-medium text-ink hover:bg-surface"
                  >
                    <Copy className="size-4" aria-hidden />
                  </button>
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold text-muted uppercase tracking-wider">Bearer token</p>
                <div className="mt-1 flex gap-2">
                  <span
                    title={token}
                    className="flex-1 rounded-xl border border-[#EBE7E0] bg-[#F7F5F0] px-3 py-2 text-sm font-mono mono truncate"
                  >
                    {token}
                  </span>
                  <button
                    onClick={() => copy(token)}
                    aria-label="Copy bearer token"
                    className="rounded-lg border border-[#EBE7E0] bg-white px-2.5 py-2 text-xs font-medium text-ink hover:bg-surface"
                  >
                    <Copy className="size-4" aria-hidden />
                  </button>
                </div>
                <p className="mt-1 text-xs text-muted">Add as `Authorization: Bearer &lt;token&gt;` on every request.</p>
              </div>

              <div>
                <p className="text-xs font-semibold text-muted uppercase tracking-wider">Cursor (.cursor/mcp.json)</p>
                <ConfigBlock label="Cursor" config={cursorConfig} onCopy={() => copy(cursorConfig)} />
              </div>

              <div>
                <p className="text-xs font-semibold text-muted uppercase tracking-wider">Claude Desktop</p>
                <ConfigBlock label="Claude Desktop" config={claudeConfig} onCopy={() => copy(claudeConfig)} />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* MCP Live Playground — JSON-RPC tool tester                          */
/* ------------------------------------------------------------------ */

const MCP_TOOLS = [
  { name: "search_restaurants", args: '{ "city": "Bengaluru", "vegOnly": true }', description: "Search safe restaurants in a city" },
  { name: "get_menu", args: '{ "restaurantId": "R001" }', description: "Get a restaurant's menu and safety" },
  { name: "add_to_cart", args: '{ "dishId": "D0001", "quantity": 1 }', description: "Add a dish to the cart" },
  { name: "view_cart", args: '{}', description: "Show the current cart and total" },
  { name: "preview_order", args: '{}', description: "Preview the bill and confirmationId" },
  { name: "place_order", args: '{ "confirmationId": "paste-id-here" }', description: "Place a previewed order" },
  { name: "track_order", args: '{ "orderId": "paste-id-here" }', description: "Get live status of an order" },
  { name: "cancel_order", args: '{ "orderId": "paste-id-here" }', description: "Cancel a PLACED/ACCEPTED order" },
] as const;

/** Extracts the first JSON-RPC payload from a JSON response or an SSE stream. */
function parseRpcResponse(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (trimmed.includes("data: ")) {
    const dataLines = trimmed
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice("data:".length).trim())
      .filter(Boolean);
    for (const line of dataLines.reverse()) {
      try {
        return JSON.parse(line);
      } catch {
        // Keep looking for a valid JSON payload line.
      }
    }
  }
  return JSON.parse(trimmed);
}

function McpPlayground({ token }: { token: string }) {
  type ToolName = (typeof MCP_TOOLS)[number]["name"];
  const responseRef = useRef<HTMLPreElement>(null);
  const [tool, setTool] = useState<"list" | ToolName>("list");
  const defaultFor = (name: ToolName) => MCP_TOOLS.find((candidate) => candidate.name === name)?.args ?? "{}";
  const [params, setParams] = useState<string>("{}");
  const [status, setStatus] = useState<string | null>(null);
  const [response, setResponse] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const method = tool === "list" ? "tools/list" : "tools/call";

  const pickTool = (next: "list" | ToolName) => {
    setTool(next);
    setParams(next === "list" ? "{}" : defaultFor(next));
    setStatus(null);
    setResponse(null);
  };

  const run = async () => {
    setRunning(true);
    setStatus(null);
    setResponse(null);
    try {
      let parsed: unknown;
      if (tool === "list") {
        parsed = {};
      } else {
        parsed = { name: tool, arguments: JSON.parse(params) };
      }
      const res = await fetch("/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: parsed }),
      });
      const rawText = await res.text();
      setStatus(res.ok ? "ok" : `HTTP ${res.status}`);
      try {
        setResponse(JSON.stringify(parseRpcResponse(rawText), null, 2));
      } catch {
        setResponse(rawText || "(empty response)");
      }
    } catch (event) {
      setStatus("error");
      setResponse(JSON.stringify({ error: (event as Error).message }, null, 2));
    } finally {
      setRunning(false);
      // Smoothly scroll the response block into view once the run finishes.
      requestAnimationFrame(() => responseRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
    }
  };

  return (
    <div className="mt-4 space-y-3">
      <div className="flex items-center gap-2">
        <FlaskConical className="size-4 shrink-0 text-[#C2410C]" aria-hidden />
        <p className="text-xs text-muted">
          Send a JSON-RPC request to <span className="font-mono mono">/mcp</span> (same origin). Tools are executed by the live service.
        </p>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="mcp-tool-select" className="block text-xs font-semibold text-muted uppercase tracking-wider">
          Tool
        </label>
        <select
          id="mcp-tool-select"
          value={tool}
          onChange={(event) => pickTool(event.target.value as "list" | (typeof MCP_TOOLS)[number]["name"])}
          aria-label="RPC method and MCP tool"
          className="w-full rounded-xl border border-[#EBE7E0] bg-white px-3 py-2 text-sm font-medium text-ink focus:border-[#EA580C] focus:outline-none"
        >
          <option value="list">tools/list — list all available tools</option>
          {MCP_TOOLS.map((candidate) => (
            <option key={candidate.name} value={candidate.name}>
              {candidate.name} — {candidate.description}
            </option>
          ))}
        </select>
        {tool !== "list" && (
          <p className="text-[11px] text-muted">
            {MCP_TOOLS.find((candidate) => candidate.name === tool)?.description}
          </p>
        )}
      </div>

      <label className="block text-xs font-semibold text-muted uppercase tracking-wider">params (JSON)</label>
      <textarea
        value={params}
        onChange={(event) => setParams(event.target.value)}
        rows={4}
        spellCheck={false}
        aria-label="RPC params JSON"
        className="w-full resize-y rounded-xl border border-[#EBE7E0] bg-[#F7F5F0] p-2.5 font-mono text-xs leading-relaxed text-ink focus:outline-none focus:border-[#EA580C]"
      />
      <div className="flex items-center justify-between">
        <p className="text-[11px] text-muted">
          Tools: {MCP_TOOLS.map((tool) => tool.name).join(", ")}
        </p>
        <button
          onClick={run}
          disabled={running}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[#EA580C] px-3 text-xs font-semibold text-white transition-all hover:bg-[#C2410C] active:scale-95 disabled:opacity-40"
        >
          <Play className="size-3.5" aria-hidden />
          {running ? "Sending…" : "Run"}
        </button>
      </div>

      <div className="rounded-xl border border-[#EBE7E0] bg-[#F7F5F0] p-2.5">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold text-muted uppercase tracking-wider">Response</p>
          {status ? (
            <span
              className={clsx(
                "rounded-full px-2 py-0.5 text-[10px] font-bold",
                status === "ok" ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800",
              )}
            >
              {status}
            </span>
          ) : null}
        </div>
        <pre
          ref={responseRef}
          className="mt-1 max-h-60 overflow-y-auto overflow-x-auto whitespace-pre-wrap break-words rounded-xl border border-stone-200 bg-stone-950 p-3.5 font-mono text-xs leading-relaxed text-stone-100"
        >
          {response ?? "Run a request to see the response."}
        </pre>
      </div>
    </div>
  );
}

function ConfigBlock({ label, config, onCopy }: { label: string; config: string; onCopy: () => void }) {
  return (
    <div className="mt-1 flex gap-2">
      <span className="flex-1 rounded-xl border border-[#EBE7E0] bg-black/5 px-3 py-2 text-xs font-mono mono overflow-auto max-h-[200px]">
        {config}
      </span>
      <button
        onClick={onCopy}
        aria-label={`Copy ${label} config`}
        className="rounded-lg border border-[#EBE7E0] bg-white px-2.5 py-2 text-xs font-medium text-ink hover:bg-surface"
      >
        <Copy className="size-4" aria-hidden />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Header — profile / demo-switcher / auth dialog                     */
/* ------------------------------------------------------------------ */

const CITIES = ["Bengaluru", "Chennai", "Delhi", "Hyderabad", "Mumbai", "Pune"];
const COMMON_ALLERGENS = ["peanuts", "tree nuts", "dairy", "gluten", "soy", "eggs", "shellfish", "fish"];

const TABS = { demo: "Demo profiles", edit: "Edit profile", signup: "Sign Up", login: "Log In" };
type Tab = keyof typeof TABS;

interface ProfileDialogProps {
  session: Session | null;
  onSwitchDemo: (token: string) => Promise<void>;
  onLogin: (session: Session) => Promise<void>;
  onSaved: (user: Profile) => void;
  onAuthSuccess: (name: string, isSignup: boolean) => void;
  onClose: () => void;
}

function ProfileDialog({
  session,
  onSwitchDemo,
  onLogin,
  onSaved,
  onAuthSuccess,
  onClose,
}: ProfileDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<Tab>("demo");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  function openTab(next: Tab) {
    setTab(next);
    setError(null);
  }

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
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-stone-900/40 backdrop-blur-md p-4 transition-opacity" onClick={onClose}>
      <dialog
        ref={dialog}
        aria-label="Switch or edit profile"
        onClose={onClose}
        onClick={(event) => event.stopPropagation()}
        className="m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-lg rounded-2xl border border-[#EBE7E0] bg-white text-ink p-5 shadow-sm"
      >
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-stone-900 text-base font-bold tracking-tight">Your profile</h2>
          <button
            aria-label="Close"
            onClick={() => dialog.current?.close()}
            className="rounded-lg p-1.5 text-muted hover:bg-[#F7F5F0] hover:text-ink"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>

        <div
          role="tablist"
          aria-label="Profile options"
          className="flex gap-3 overflow-x-auto sm:gap-4 border-b border-[#EBE7E0] [scrollbar-width:none] mb-5"
        >
          {(Object.keys(TABS) as Tab[]).map((name) => (
            <button
              key={name}
              role="tab"
              aria-selected={tab === name}
              onClick={() => openTab(name)}
              className={clsx(
                "shrink-0 border-b-2 pb-2 text-sm font-semibold transition-all duration-150 active:scale-95",
                tab === name ? "border-[#EA580C] text-stone-900" : "border-transparent text-stone-500 hover:text-stone-900",
              )}
            >
              {TABS[name]}
            </button>
          ))}
        </div>

        {error && (
          <p role="alert" className="mb-4 rounded-xl border border-[#FBCCD1] bg-[#FDF2F2] p-3 text-sm text-[#9C2B2B]">
            {error}
          </p>
        )}

        {tab === "demo" && (
          <ul className="space-y-2">
            {DEMO_USERS.map((demo) => (
              <li key={demo.token}>
                <button
                  disabled={busy}
                  aria-pressed={!!session && demo.token === session.token}
                  onClick={() =>
                    run(async () => {
                      await onSwitchDemo(demo.token);
                      dialog.current?.close();
                    })
                  }
                  className={clsx(
                    "w-full rounded-xl border px-4 py-3 text-left transition-all duration-150 hover:border-[#EA580C] active:scale-[0.99] disabled:opacity-40",
                    !!session && demo.token === session.token ? "border-[#EA580C] bg-orange-50/60" : "border-[#EBE7E0] bg-white hover:bg-orange-50/60",
                  )}
                >
                  <span className="block font-medium text-ink">
                    {demo.label} ({demo.city})
                  </span>
                  <span className="text-sm text-muted">
                    {DIET_LABELS[demo.diet]}, budget {rupees(demo.budget)}, allergens: {demo.allergens.join(", ") || "None"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {tab === "edit" &&
          (session ? (
            <ProfileForm
              key={session.token}
              user={session.user}
              busy={busy}
              onSubmit={(profile) =>
                run(async () => {
                  const { user } = await api<{ user: Profile }>("/api/me", session.token, {
                    method: "PATCH",
                    body: profile,
                  });
                  onSaved(user);
                  dialog.current?.close();
                })
              }
            />
          ) : (
            <div className="rounded-xl border border-[#EBE7E0] bg-white p-4 text-sm text-stone-600">
              Sign in or pick a demo profile to edit your preferences.
            </div>
          ))}

        {(tab === "signup" || tab === "login") && (
          <AccountForm
            key={tab}
            mode={tab}
            busy={busy}
            onSubmit={(body) =>
              run(async () => {
                const next = await api<Session>(`/api/auth/${tab}`, undefined, { method: "POST", body });
                await onLogin(next);
                onAuthSuccess(next.user.name ?? "there", tab === "signup");
                dialog.current?.close();
              })
            }
          />
        )}
      </dialog>
    </div>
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

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit({
      diet,
      allergens: [...allergens, ...other.split(",")]
        .map((a) => a.trim().toLowerCase())
        .filter(Boolean),
      city: String(form.get("city")),
      budget: Number(form.get("budget")),
      address: String(form.get("address")),
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold text-stone-700">Diet</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {DIETS.map((value) => {
            const active = diet === value;
            const styles =
              value === "veg" || value === "jain"
                ? active
                  ? "bg-safe text-white border-safe shadow-xs"
                  : "bg-safe-bg text-safe-800 border-safe/30 hover:bg-safe/10"
                : value === "eggetarian"
                  ? active
                    ? "bg-[#F59E0B] text-white border-[#F59E0B] shadow-xs"
                    : "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100"
                  : active
                    ? "bg-[#F43F5E] text-white border-[#F43F5E] shadow-xs"
                    : "bg-[#FEF2F2] text-[#9C1C1C] border-[#FECACA]/60 hover:bg-[#FEF2F2]";
            return (
              <label
                key={value}
                className={clsx(
                  "cursor-pointer rounded-xl border px-2 py-2 text-center text-sm font-semibold transition-all duration-150 active:scale-95",
                  styles,
                )}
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
            );
          })}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-1.5 text-sm text-muted">Allergens</legend>
        <div className="flex flex-wrap gap-2">
          {[...new Set([...COMMON_ALLERGENS, ...user.allergens])].map((allergen) => (
            <button
              key={allergen}
              type="button"
              aria-pressed={allergens.includes(allergen)}
              onClick={() => toggle(allergen)}
              className={clsx(
                "rounded-full border px-3 py-1 text-sm font-semibold transition-all duration-150 active:scale-95",
                allergens.includes(allergen)
                  ? "border-[#FBCCD1]/50 bg-[#FDF2F2] text-[#9C2B2B]"
                  : "border-[#EBE7E0] bg-white text-stone-600 hover:bg-surface",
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
        <label className="text-sm text-muted">
          City
          <select name="city" defaultValue={user.city} className="field mt-1.5">
            {[...new Set([...CITIES, user.city])].map((city) => (
              <option key={city}>{city}</option>
            ))}
          </select>
        </label>
        <label className="text-sm text-muted">
          Budget (₹)
          <input name="budget" type="number" min={1} max={1_000_000} step={1} required defaultValue={user.budget} className="field mt-1.5" />
        </label>
      </div>

      <label className="block text-sm text-muted">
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
        <label className="block text-sm text-muted">
          Name
          <input name="name" required maxLength={100} autoComplete="name" className="field mt-1.5" />
        </label>
      )}
      <label className="block text-sm text-muted">
        Email
        <input name="email" type="email" required autoComplete="email" className="field mt-1.5" />
      </label>
      <label className="block text-sm text-muted">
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
