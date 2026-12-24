import { errorResponse, unauthorized } from "@/lib/api";
import { getUserFromRequest } from "@/lib/auth";
import { cancelOrder } from "@/lib/commerce-service";
import { isRuleError, toPublicMessage } from "@/lib/commerce-tools";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getUserFromRequest(req);
  if (!user) return unauthorized();

  try {
    return Response.json(await cancelOrder(user.id, (await params).id));
  } catch (error) {
    const message = toPublicMessage(error);
    if (!isRuleError(message) || message.startsWith("INTERNAL_ERROR")) return errorResponse(500, message);
    return errorResponse(message.startsWith("ORDER_NOT_FOUND") ? 404 : 409, message);
  }
}
