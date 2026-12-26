import type { Dish, Order, Prisma, Restaurant, User } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  sanitizeText,
  validateDishSafety,
  validateHighValueOrder,
  validateRestaurantOpen,
} from "@/lib/guardrails";

const DELIVERY_FEE = 40;
const HIGH_VALUE_LIMIT = 2000;
const CONFIRMATION_TTL_MS = 10 * 60 * 1000;
const MAX_RESTAURANTS = 15;
const MAX_SAMPLE_DISHES = 5;

// Neon can take a few seconds to wake up, longer than Prisma's default limits allow.
const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 };

type Db = Prisma.TransactionClient;

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

async function requireUser(db: Db, userId: string): Promise<User> {
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user) throw new Error("USER_NOT_FOUND: No user exists for this session.");
  return user;
}

/**
 * Loads the user and holds a row lock until the transaction ends. Agents often fire tool calls
 * in parallel; without this, two add_to_cart calls could mix restaurants in one cart and two
 * place_order calls could spend the same confirmation.
 */
async function lockUser(tx: Db, userId: string): Promise<User> {
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
  return requireUser(tx, userId);
}

const etaMinutes = (r: Pick<Restaurant, "prepTime" | "distanceKm">) =>
  r.prepTime + Math.round(r.distanceKm * 4);

function restaurantInfo(r: Restaurant) {
  return {
    id: r.id,
    name: r.name,
    cuisine: r.cuisine,
    city: r.city,
    rating: r.rating,
    prepTime: r.prepTime,
    distanceKm: r.distanceKm,
    etaMinutes: etaMinutes(r),
    isOpen: r.isOpen,
    description: sanitizeText(r.description),
  };
}

function dishInfo(d: Dish) {
  return {
    id: d.id,
    name: d.name,
    description: sanitizeText(d.description),
    diet: d.diet,
    isJain: d.isJain,
    spiceLevel: d.spiceLevel,
    allergens: d.allergens,
    price: d.price,
    prepTime: d.prepTime,
    rating: d.rating,
  };
}

/** Why this user may not order the dish, or null when it is fine. */
function blockedReason(user: User, dish: Dish): string | null {
  try {
    validateDishSafety(user, dish);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

async function buildCart(db: Db, userId: string) {
  const rows = await db.cartItem.findMany({
    where: { userId },
    include: { dish: { include: { restaurant: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  const items = rows.map(({ dish, quantity }) => ({
    dishId: dish.id,
    name: dish.name,
    price: dish.price,
    quantity,
    lineTotal: dish.price * quantity,
    diet: dish.diet,
    allergens: dish.allergens,
  }));
  const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
  const deliveryFee = items.length > 0 ? DELIVERY_FEE : 0;
  const total = subtotal + deliveryFee;
  const restaurant = rows[0]?.dish.restaurant;

  return {
    dishes: rows.map((row) => row.dish),
    restaurant,
    summary: {
      restaurant: restaurant
        ? {
            id: restaurant.id,
            name: restaurant.name,
            isOpen: restaurant.isOpen,
            etaMinutes: etaMinutes(restaurant),
          }
        : null,
      items,
      subtotal,
      deliveryFee,
      total,
      requiresHighValueConfirmation: total > HIGH_VALUE_LIMIT,
    },
  };
}

/** Cart that is ready to order: not empty, restaurant open, every dish still safe for the user. */
async function buildOrderableCart(tx: Db, user: User) {
  const cart = await buildCart(tx, user.id);
  if (!cart.restaurant) throw new Error("CART_EMPTY: Your cart is empty. Add dishes before ordering.");
  validateRestaurantOpen(cart.restaurant);
  // Diet and allergens can change after a dish was added, so they are checked again here.
  for (const dish of cart.dishes) validateDishSafety(user, dish);
  return { restaurant: cart.restaurant, summary: cart.summary };
}

/** A preview only covers the cart the user saw, so any cart change ends it. */
async function expireOpenPreviews(tx: Db, userId: string) {
  await tx.orderConfirmation.updateMany({
    where: { userId, used: false, expiresAt: { gt: new Date() } },
    data: { expiresAt: new Date() },
  });
}

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

export interface SearchParams {
  query?: string;
  city?: string;
  cuisine?: string;
  vegOnly?: boolean;
  spiceLevel?: "mild" | "medium" | "spicy";
  maxPrice?: number;
  minRating?: number;
  maxEta?: number;
}

export async function searchRestaurants(userId: string, params: SearchParams = {}) {
  const user = await requireUser(prisma, userId);
  const { vegOnly, spiceLevel, maxPrice, minRating, maxEta } = params;
  const query = params.query?.trim();
  const cuisine = params.cuisine?.trim();
  const contains = (value: string) => ({ contains: value, mode: "insensitive" as const });

  const dishFilter: Prisma.DishWhereInput = {
    ...(vegOnly ? { diet: "veg" } : {}),
    ...(spiceLevel ? { spiceLevel: { equals: spiceLevel, mode: "insensitive" } } : {}),
    ...(maxPrice !== undefined ? { price: { lte: maxPrice } } : {}),
    // Always enforce the authenticated user's diet so Jain/veg/eggetarian users only see dishes
    // they can actually eat. Jain users only see isJain veg dishes.
    ...(user.diet === "jain" ? { diet: "veg", isJain: true } : {}),
    ...(user.diet === "veg" ? { diet: "veg" } : {}),
    ...(user.diet === "eggetarian" ? { diet: { in: ["veg", "eggetarian"] } } : {}),
    // Allergen exclusion (with aliases) is handled client-side by blockedReason.
  };

  const restaurants = await prisma.restaurant.findMany({
    where: {
      city: { equals: params.city?.trim() || user.city, mode: "insensitive" },
      isOpen: true,
      ...(cuisine ? { cuisine: contains(cuisine) } : {}),
      ...(minRating !== undefined ? { rating: { gte: minRating } } : {}),
      ...(query
        ? {
            OR: [
              { name: contains(query) },
              { description: contains(query) },
              { dishes: { some: { ...dishFilter, name: contains(query) } } },
            ],
          }
        : {}),
    },
    include: { dishes: { where: dishFilter, orderBy: [{ rating: "desc" }, { id: "asc" }] } },
  });

  const results = restaurants
    .filter((r) => maxEta === undefined || etaMinutes(r) <= maxEta)
    .map((r) => {
      const named = query ? r.dishes.filter((d) => d.name.toLowerCase().includes(query.toLowerCase())) : [];
      const matching = named.length > 0 ? named : r.dishes;
      const safe = matching.filter((d) => !blockedReason(user, d));
      // For a non-veg profile, surface non-veg dishes first so they aren't pushed past the sample cap.
      const prioritized = user.diet === "nonveg" ? [...safe].sort((a, b) => Number(b.diet === "nonveg") - Number(a.diet === "nonveg")) : safe;
      return {
        ...restaurantInfo(r),
        sampleDishes: prioritized.slice(0, MAX_SAMPLE_DISHES).map(dishInfo),
        matchingDishes: matching.length,
        // Tells the agent that matches exist but this user's diet or allergens rule them out.
        dishesHiddenForSafety: matching.length - safe.length,
      };
    })
    .filter((r) => r.sampleDishes.length > 0)
    .sort(
      (a, b) =>
        Number(b.isOpen) - Number(a.isOpen) ||
        Number(b.sampleDishes.length > 0) - Number(a.sampleDishes.length > 0) ||
        b.rating - a.rating ||
        a.id.localeCompare(b.id),
    )
    .slice(0, MAX_RESTAURANTS);

  let hint: string | null = null;
  if (results.length === 0) {
    const filters: string[] = [];
    if (maxEta !== undefined) filters.push(`maxEta: ${maxEta} mins`);
    if (spiceLevel) filters.push(`spiceLevel: ${spiceLevel}`);
    if (query) filters.push(`query: "${query}"`);
    if (cuisine) filters.push(`cuisine: ${cuisine}`);
    if (minRating !== undefined) filters.push(`minRating: ${minRating}`);
    if (maxPrice !== undefined) filters.push(`maxPrice: ₹${maxPrice}`);
    const filterText = filters.length > 0 ? ` with ${filters.join(", ")}` : "";
    hint = `No open restaurants match all strict filters${filterText}. Do not retry with empty {}, inform the user politely and offer the closest alternatives.`;
  }

  return { results, hint };
}

export async function getMenu(userId: string, restaurantId: string) {
  const [user, restaurant] = await Promise.all([
    requireUser(prisma, userId),
    prisma.restaurant.findUnique({
      where: { id: restaurantId },
      include: { dishes: { orderBy: { id: "asc" } } },
    }),
  ]);
  if (!restaurant) throw new Error(`RESTAURANT_NOT_FOUND: No restaurant with id '${restaurantId}'.`);

  return {
    restaurant: restaurantInfo(restaurant),
    dishes: restaurant.dishes.map((dish) => {
      const reason = blockedReason(user, dish);
      return { ...dishInfo(dish), safeForUser: reason === null, blockedReason: reason };
    }),
  };
}

// ---------------------------------------------------------------------------
// Cart
// ---------------------------------------------------------------------------

/** Adds `quantity` to whatever is already in the cart. Zero or less removes the dish. */
export async function addToCart(userId: string, dishId: string, quantity: number = 1) {
  if (!Number.isInteger(quantity)) throw new Error("INVALID_QUANTITY: Quantity must be a whole number.");

  return prisma.$transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    const dish = await tx.dish.findUnique({ where: { id: dishId }, include: { restaurant: true } });
    if (!dish) throw new Error(`DISH_NOT_FOUND: No dish with id '${dishId}'.`);

    if (quantity <= 0) {
      // Runs before the guardrails so a dish that became unsafe can still be taken out.
      await tx.cartItem.deleteMany({ where: { userId, dishId } });
    } else {
      validateRestaurantOpen(dish.restaurant);
      validateDishSafety(user, dish);

      const conflict = await tx.cartItem.findFirst({
        where: { userId, dish: { restaurantId: { not: dish.restaurantId } } },
      });
      if (conflict) {
        throw new Error(
          `CART_CONFLICT: Your cart already has items from another restaurant. Clear your cart first before ordering from ${dish.restaurant.name}.`,
        );
      }

      await tx.cartItem.upsert({
        where: { userId_dishId: { userId, dishId } },
        create: { userId, dishId, quantity },
        update: { quantity: { increment: quantity } },
      });
    }

    await expireOpenPreviews(tx, userId);
    return (await buildCart(tx, userId)).summary;
  }, TX_OPTIONS);
}

export async function viewCart(userId: string) {
  return (await buildCart(prisma, userId)).summary;
}

export async function clearCart(userId: string) {
  return prisma.$transaction(async (tx) => {
    await lockUser(tx, userId);
    await tx.cartItem.deleteMany({ where: { userId } });
    await expireOpenPreviews(tx, userId);
    return (await buildCart(tx, userId)).summary;
  }, TX_OPTIONS);
}

// ---------------------------------------------------------------------------
// Ordering
// ---------------------------------------------------------------------------

export async function previewOrder(userId: string) {
  return prisma.$transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    const { summary } = await buildOrderableCart(tx, user);
    const confirmation = await tx.orderConfirmation.create({
      data: { userId, total: summary.total, expiresAt: new Date(Date.now() + CONFIRMATION_TTL_MS) },
    });

    return {
      confirmationId: confirmation.id,
      expiresAt: confirmation.expiresAt,
      ...summary,
      message: summary.requiresHighValueConfirmation
        ? `Total is ₹${summary.total}, which is above ₹${HIGH_VALUE_LIMIT}. Ask the user to confirm this high-value order explicitly, then call place_order with highValueConfirmed set to true.`
        : `Total is ₹${summary.total}. Show this to the user and call place_order only after they confirm.`,
    };
  }, TX_OPTIONS);
}

export async function placeOrder(
  userId: string,
  confirmationId: string,
  highValueConfirmed: boolean = false,
) {
  if (!confirmationId) {
    throw new Error("CONFIRMATION_REQUIRED: Preview the order first and pass its confirmationId.");
  }

  return prisma.$transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    const confirmation = await tx.orderConfirmation.findFirst({ where: { id: confirmationId, userId } });
    if (!confirmation) throw new Error("CONFIRMATION_NOT_FOUND: This confirmation does not exist.");
    if (confirmation.used) {
      throw new Error("CONFIRMATION_USED: This confirmation was already used to place an order.");
    }
    if (confirmation.expiresAt < new Date()) {
      throw new Error(
        "CONFIRMATION_EXPIRED: This confirmation timed out or the cart changed after it was created. Preview the order again.",
      );
    }

    const { restaurant, summary } = await buildOrderableCart(tx, user);
    if (summary.total !== confirmation.total) {
      throw new Error(
        `TOTAL_CHANGED: The total is now ₹${summary.total} instead of ₹${confirmation.total}. Preview the order again.`,
      );
    }
    validateHighValueOrder(confirmation.total, highValueConfirmed);

    await tx.orderConfirmation.update({ where: { id: confirmation.id }, data: { used: true } });
    const order = await tx.order.create({
      data: {
        userId,
        status: "PLACED",
        totalAmount: confirmation.total,
        items: summary.items.map((item) => ({
          ...item,
          restaurantId: restaurant.id,
          restaurantName: restaurant.name,
        })),
      },
    });
    await tx.cartItem.deleteMany({ where: { userId } });
    return order;
  }, TX_OPTIONS);
}

// ---------------------------------------------------------------------------
// Tracking
// ---------------------------------------------------------------------------

const ORDER_STAGES = [
  { status: "PLACED", fromSeconds: 0 },
  { status: "ACCEPTED", fromSeconds: 10 },
  { status: "PREPARING", fromSeconds: 25 },
  { status: "OUT_FOR_DELIVERY", fromSeconds: 40 },
  { status: "DELIVERED", fromSeconds: 55 },
];
const CANCELLABLE = ["PLACED", "ACCEPTED"];
const FINAL = ["DELIVERED", "CANCELLED"];

function stageAt(createdAt: Date): string {
  const seconds = (Date.now() - createdAt.getTime()) / 1000;
  return ORDER_STAGES.findLast((stage) => seconds >= stage.fromSeconds)?.status ?? "PLACED";
}

/** Moves a live order to the stage its age implies and saves the change. */
async function syncOrder(order: Order): Promise<Order> {
  const status = stageAt(order.createdAt);
  if (FINAL.includes(order.status) || status === order.status) return order;

  // Matching on the old status keeps a cancellation that lands in between from being overwritten.
  await prisma.order.updateMany({ where: { id: order.id, status: order.status }, data: { status } });
  return prisma.order.findUniqueOrThrow({ where: { id: order.id } });
}

function withTimeline(order: Order) {
  const reached = ORDER_STAGES.findIndex((stage) => stage.status === order.status);
  const timeline =
    order.status === "CANCELLED"
      ? [
          { status: "PLACED", at: order.createdAt, reached: true },
          { status: "CANCELLED", at: null, reached: true }, // the schema stores no cancellation time
        ]
      : ORDER_STAGES.map((stage, index) => ({
          status: stage.status,
          at: new Date(order.createdAt.getTime() + stage.fromSeconds * 1000),
          reached: index <= reached,
        }));
  return { ...order, timeline };
}

async function findOrder(userId: string, orderId: string): Promise<Order> {
  const order = await prisma.order.findFirst({ where: { id: orderId, userId } });
  if (!order) throw new Error(`ORDER_NOT_FOUND: No order with id '${orderId}'.`);
  return order;
}

export async function trackOrder(userId: string, orderId: string) {
  return withTimeline(await syncOrder(await findOrder(userId, orderId)));
}

export async function listOrders(userId: string) {
  const orders = await prisma.order.findMany({ where: { userId }, orderBy: { createdAt: "desc" } });
  return Promise.all(orders.map(async (order) => withTimeline(await syncOrder(order))));
}

export async function cancelOrder(userId: string, orderId: string) {
  // Sync first: the stored status can lag behind an order that is already being cooked.
  const order = await syncOrder(await findOrder(userId, orderId));
  if (CANCELLABLE.includes(order.status)) {
    const { count } = await prisma.order.updateMany({
      where: { id: order.id, status: { in: CANCELLABLE } },
      data: { status: "CANCELLED" },
    });
    if (count === 1) return withTimeline({ ...order, status: "CANCELLED" });
  }

  const { status } = await findOrder(userId, orderId);
  throw new Error(
    status === "CANCELLED"
      ? "CANCEL_NOT_ALLOWED: This order is already cancelled."
      : `CANCEL_NOT_ALLOWED: This order can no longer be cancelled because it is already ${status.toLowerCase().replaceAll("_", " ")}.`,
  );
}
