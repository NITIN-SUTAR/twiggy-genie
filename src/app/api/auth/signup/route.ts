import { Prisma } from "@prisma/client";
import { credentialsSchema, errorResponse, parseBody, profileSchema } from "@/lib/api";
import { hashPassword, toPublicUser } from "@/lib/auth";
import { prisma } from "@/lib/db";

export async function POST(req: Request) {
  const { data, error } = await parseBody(req, credentialsSchema.extend(profileSchema.shape));
  if (error) return error;

  const { password, ...profile } = data;
  try {
    const user = await prisma.user.create({
      data: {
        ...profile,
        address: profile.address ?? `123 MG Road, ${profile.city ?? "Bengaluru"}`,
        password: await hashPassword(password),
        token: crypto.randomUUID(),
      },
    });
    return Response.json({ token: user.token, user: toPublicUser(user) }, { status: 201 });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return errorResponse(409, "An account with this email already exists.");
    }
    throw err;
  }
}
