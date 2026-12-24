import { unauthorized } from "@/lib/api";
import { getUserFromRequest } from "@/lib/auth";
import { listOrders } from "@/lib/commerce-service";

export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return unauthorized();
  return Response.json({ orders: await listOrders(user.id) });
}
