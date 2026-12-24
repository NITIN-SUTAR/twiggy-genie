import { prisma } from "@/lib/db";
import { errorResponse } from "@/lib/api";
import { DIETS, normalizeAllergenList, normalizeDiet } from "@/lib/guardrails";

const MAX_BUDGET = 1_000_000;

export async function POST(req: Request) {
  const json: unknown = await req.json().catch(() => null);
  const body = (json && typeof json === "object" ? json : {}) as Record<string, unknown>;

  const diet = body.diet ? normalizeDiet(body.diet) : "veg";
  if (!diet) return errorResponse(400, `diet must be one of: ${DIETS.join(", ")}`);

  const city = (typeof body.city === "string" && body.city.trim()) || "Bengaluru";
  const budget = Math.round(Number(body.budget));

  const user = await prisma.user.create({
    data: {
      token: crypto.randomUUID(),
      diet,
      allergens: Array.isArray(body.allergens) ? normalizeAllergenList(body.allergens) : [],
      city,
      budget: budget > 0 && budget <= MAX_BUDGET ? budget : 500,
      address: `123 MG Road, ${city}`,
    },
  });
  return Response.json({ token: user.token });
}
