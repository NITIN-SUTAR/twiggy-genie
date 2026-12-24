import type { toPublicUser } from "@/lib/auth";
import type { viewCart } from "@/lib/commerce-service";

export type Profile = Omit<ReturnType<typeof toPublicUser>, "createdAt">;
export type Cart = Awaited<ReturnType<typeof viewCart>>;

export interface Session {
  token: string;
  user: Profile;
}

export interface Order {
  id: string;
  status: string;
  totalAmount: number;
  createdAt: string;
  items: { dishId: string; name: string; quantity: number; restaurantName: string }[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Calls our own JSON API and throws an ApiError with a readable message when it fails. */
export async function api<T>(
  path: string,
  token?: string,
  { method = "GET", body }: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw new ApiError("Could not reach the server. Check your connection and try again.", 0);
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(errorText(data?.error) ?? "Something went wrong. Please try again.", res.status);
  return data as T;
}

/** Drops the machine-readable code: "CANCEL_NOT_ALLOWED: This order..." becomes "This order...". */
export function errorText(error: unknown): string | undefined {
  return typeof error === "string" ? error.replace(/^[A-Z]+(?:_[A-Z]+)+: /, "") : undefined;
}

export const rupees = (amount: number) => `₹${amount.toLocaleString("en-IN")}`;
