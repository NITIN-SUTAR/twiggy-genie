import { parseBody, profileSchema, unauthorized } from "@/lib/api";
import { getUserFromRequest, toPublicUser } from "@/lib/auth";
import { prisma } from "@/lib/db";

export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return unauthorized();
  return Response.json({ user: toPublicUser(user) });
}

export async function PATCH(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return unauthorized();

  const { data, error } = await parseBody(req, profileSchema);
  if (error) return error;

  const updated = await prisma.user.update({ where: { id: user.id }, data });
  return Response.json({ user: toPublicUser(updated) });
}
