import { z } from "zod";
import { DIETS, normalizeAllergenList, normalizeDiet } from "@/lib/guardrails";

export const errorResponse = (status: number, error: string) => Response.json({ error }, { status });

export const unauthorized = () => errorResponse(401, "Unauthorized");

const dietSchema = z.string().transform((value, ctx) => {
  const diet = normalizeDiet(value);
  if (diet) return diet;
  ctx.addIssue({ code: "custom", message: `must be one of: ${DIETS.join(", ")}` });
  return z.NEVER;
});

/** Profile fields a user may set. Every field is optional. */
export const profileSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    address: z.string().trim().min(1).max(300),
    diet: dietSchema,
    allergens: z.array(z.string().max(50)).max(30).transform(normalizeAllergenList),
    city: z.string().trim().min(1).max(60),
    budget: z.number().int().positive().max(1_000_000),
  })
  .partial();

export const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(8).max(200),
});

/** Parses a JSON body, or returns a ready-made 400 response. */
export async function parseBody<T extends z.ZodType>(
  req: Request,
  schema: T,
): Promise<{ data: z.output<T>; error?: never } | { data?: never; error: Response }> {
  const result = schema.safeParse(await req.json().catch(() => null));
  if (result.success) return { data: result.data };
  const message = result.error.issues
    .map((issue) => [issue.path.join("."), issue.message].filter(Boolean).join(": "))
    .join("; ");
  return { error: errorResponse(400, message) };
}
