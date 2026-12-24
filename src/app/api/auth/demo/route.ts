import { z } from "zod";
import { errorResponse, parseBody } from "@/lib/api";
import { toPublicUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { DEMO_USERS } from "@/lib/demo-users";

const demoSchema = z.object({ token: z.string() });

export async function POST(req: Request) {
  const { data, error } = await parseBody(req, demoSchema);
  if (error) return error;

  const demo = DEMO_USERS.find((user) => user.token === data.token);
  if (!demo) return errorResponse(400, "token: must be one of the demo tokens");

  // Everyone shares these accounts and can edit them, so each switch restores the preset.
  const { token, name, diet, allergens, city, budget, address } = demo;
  const profile = { name, diet, allergens, city, budget, address };
  const user = await prisma.user.upsert({
    where: { token },
    update: profile,
    create: { token, ...profile },
  });
  return Response.json({ token: user.token, user: toPublicUser(user) });
}
