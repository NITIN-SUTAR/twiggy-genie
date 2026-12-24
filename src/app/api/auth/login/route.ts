import { credentialsSchema, errorResponse, parseBody } from "@/lib/api";
import { toPublicUser, verifyPassword } from "@/lib/auth";
import { prisma } from "@/lib/db";

export async function POST(req: Request) {
  const { data, error } = await parseBody(req, credentialsSchema);
  if (error) return error;

  const user = await prisma.user.findUnique({ where: { email: data.email } });
  if (!user?.password || !(await verifyPassword(data.password, user.password))) {
    return errorResponse(401, "Invalid email or password.");
  }
  return Response.json({ token: user.token, user: toPublicUser(user) });
}
