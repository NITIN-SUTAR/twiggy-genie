import { unauthorized } from "@/lib/api";
import { getUserFromRequest } from "@/lib/auth";
import { clearCart, viewCart } from "@/lib/commerce-service";

interface GroupParticipant {
  id: string;
  name: string;
}

interface GroupRecord {
  hostUserId: string;
  participants: GroupParticipant[];
}

/**
 * Shared group registry persisted on globalThis so it survives hot reloads and warm
 * serverless invocations (a module-level Map would reset on cold start). The host user's
 * existing DB record is the source of truth for identity; participants are kept here as a
 * lightweight JSON store. Schema is intentionally NOT modified (no new columns/models).
 */
const globalStore = globalThis as unknown as { __twiggyGroups?: Map<string, GroupRecord> };
const groupParticipants = (globalStore.__twiggyGroups ??= new Map<string, GroupRecord>());

function getGroup(groupId: string): GroupRecord | undefined {
  return groupParticipants.get(groupId);
}

function setGroup(groupId: string, record: GroupRecord) {
  groupParticipants.set(groupId, record);
}

export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return unauthorized();
  const groupId = new URL(req.url).searchParams.get("groupId");
  const cart = await viewCart(user.id);
  // ALWAYS include participants so the host sees joined friends live.
  const participants = groupId ? getGroup(groupId)?.participants ?? [] : [];
  return Response.json({ ...cart, participants });
}

export async function POST(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return unauthorized();

  const body = await req.json().catch(() => null);
  const action = typeof body?.action === "string" ? body.action : "";

  if (action === "join_group") {
    const groupId = typeof body?.groupId === "string" ? body.groupId : "";
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!groupId || !name) {
      return Response.json({ error: "groupId and a non-empty name are required." }, { status: 400 });
    }
    const existing = getGroup(groupId);
    const participants = existing?.participants ?? [];
    if (!participants.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      participants.push({ id: `${user.id}:${name}`, name });
    }
    // Persist on the global store (fast cache) keyed by groupId + host user.
    setGroup(groupId, { hostUserId: existing?.hostUserId ?? user.id, participants });
    return Response.json({ ok: true, participants });
  }

  // Default POST behavior: add a dish to the caller's cart.
  const dishId = typeof body?.dishId === "string" ? body.dishId : "";
  const quantity = typeof body?.quantity === "number" ? body.quantity : NaN;
  if (!dishId || !Number.isFinite(quantity)) {
    return Response.json({ error: "dishId and a numeric quantity are required." }, { status: 400 });
  }
  try {
    const { addToCart } = await import("@/lib/commerce-service");
    return Response.json(await addToCart(user.id, dishId, quantity), { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return unauthorized();
  return Response.json(await clearCart(user.id));
}