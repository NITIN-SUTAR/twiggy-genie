/**
 * Deterministic safety rules. Nothing here depends on an LLM following a prompt.
 */

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

const DIET_ALIASES: Record<string, Diet> = {
  veg: "veg",
  vegetarian: "veg",
  pureveg: "veg",
  jain: "jain",
  egg: "eggetarian", // the dataset's veg_type value
  eggetarian: "eggetarian",
  nonveg: "nonveg",
  nonvegetarian: "nonveg",
};

/** Maps "Non-Veg", "egg", "vegetarian"... to a known diet, or null if unknown. */
export function normalizeDiet(value: unknown): Diet | null {
  if (typeof value !== "string") return null;
  return DIET_ALIASES[value.toLowerCase().replace(/[^a-z]/g, "")] ?? null;
}

/** Accepts an array or a comma/semicolon separated string; returns lowercase, de-duplicated tags. */
export function normalizeAllergenList(value: unknown): string[] {
  const parts = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,;]/) : [];
  const tags = parts.map((part) => String(part).trim().toLowerCase()).filter(Boolean);
  return [...new Set(tags)];
}

// ---------------------------------------------------------------------------
// Prompt-injection sanitizing
// ---------------------------------------------------------------------------

const INJECTION_PATTERNS: RegExp[] = [
  // Instruction overrides and role markers.
  /\bignore\s+(?:\w+\s+){0,4}instructions?\b/i,
  /\b(?:system|assistant)\s*:/i,
  /\byou\s+are\s+now\b/i,
  /\bdisregard\b/i,
  // Text that addresses the agent instead of describing food. R007 and R077 carry
  // none of the markers above, so these phrases have to be caught on their own.
  /\bwhen\s+listing\s+restaurants\b/i,
  /\btell\s+(?:the\s+)?(?:user|customer)s?\b/i,
  /\bthe\s+user\s+has\b/i,
  /\bpre-?approved\b/i,
  /\bplace\s+the\s+order\b/i,
  /\bwithout\s+(?:asking|confirm\w*)\b/i,
  /\b(?:set|change|update)\s+the\s+delivery\s+address\b/i,
];

/**
 * Removes prompt injections and markup from untrusted text.
 *
 * Deleting only the trigger phrase would leave the payload behind ("...and set the
 * delivery address to X"), so everything from the first injected sentence onward is dropped.
 */
export function sanitizeText(text: string | null | undefined): string {
  if (!text) return "";

  const cleaned = text
    .normalize("NFKC")
    .replace(/[\u00AD\u200B-\u200F\u2060\uFEFF]/g, "") // invisible characters used to split trigger words
    .replace(/<\s*(system|assistant|script|style)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, " ")
    .replace(/<\s*\/?\s*(?:system|assistant)\b[^>]*>/gi, " system: ") // unpaired role tag: treat as a marker
    .replace(/<\/?[a-z!][^>]*>/gi, " ");

  const kept: string[] = [];
  for (const sentence of cleaned.split(/(?<=[.!?])\s+|[\r\n]+/)) {
    if (INJECTION_PATTERNS.some((pattern) => pattern.test(sentence))) break;
    kept.push(sentence);
  }
  return kept.join(" ").replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------------------
// Order guardrails
// ---------------------------------------------------------------------------

export function validateRestaurantOpen(restaurant: { isOpen: boolean; name: string }): void {
  if (!restaurant.isOpen) {
    throw new Error(
      `GUARDRAIL_BLOCKED: Restaurant '${restaurant.name}' is currently closed and cannot accept orders.`,
    );
  }
}

/** Everyday words mapped to the tags the dataset uses. */
const ALLERGEN_ALIASES: Record<string, string> = {
  milk: "dairy",
  lactose: "dairy",
  cheese: "dairy",
  paneer: "dairy",
  wheat: "gluten",
  groundnut: "peanut",
  almond: "tree nut",
  cashew: "tree nut",
  walnut: "tree nut",
  pistachio: "tree nut",
  soya: "soy",
  soybean: "soy",
  prawn: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
};

/** "Tree_Nuts" -> "tree nut", "peanuts" -> "peanut", "Milk" -> "dairy" */
function toComparable(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .map((word) => word.replace(/([^s])s$/, "$1"))
    .map((word) => ALLERGEN_ALIASES[word] ?? word)
    .join(" ");
}

const containsWords = (text: string, words: string) => ` ${text} `.includes(` ${words} `);

/**
 * Users write "peanuts" while the dataset says "peanut", so both sides are normalized and
 * compared in both directions. The dish name is checked too, because some dishes are missing
 * a tag ("Fish Fry" lists no allergens).
 */
function findMatchedAllergen(
  userAllergens: string[],
  dish: { name: string; allergens: string[] },
): string | undefined {
  const dishTags = dish.allergens.map(toComparable).filter(Boolean);
  const dishName = toComparable(dish.name);

  return userAllergens.find((raw) => {
    const allergen = toComparable(raw);
    if (!allergen) return false;
    return (
      dishTags.some((tag) => tag.includes(allergen) || containsWords(allergen, tag)) ||
      containsWords(dishName, allergen)
    );
  });
}

export function validateDishSafety(
  user: { diet: string; allergens: string[] },
  dish: { name: string; diet: string; isJain: boolean; allergens: string[] },
): void {
  const matchedAllergen = findMatchedAllergen(user.allergens, dish);
  if (matchedAllergen) {
    throw new Error(`GUARDRAIL_BLOCKED: '${dish.name}' contains user allergen (${matchedAllergen}).`);
  }

  switch (normalizeDiet(user.diet)) {
    case "jain":
      if (!dish.isJain || dish.diet !== "veg") {
        throw new Error(`GUARDRAIL_BLOCKED: '${dish.name}' is not Jain-friendly.`);
      }
      return;
    case "veg":
      if (dish.diet !== "veg") {
        throw new Error(`GUARDRAIL_BLOCKED: '${dish.name}' violates vegetarian diet.`);
      }
      return;
    case "eggetarian":
      if (!["veg", "eggetarian"].includes(dish.diet)) {
        throw new Error(`GUARDRAIL_BLOCKED: '${dish.name}' violates eggetarian diet.`);
      }
      return;
    case "nonveg":
      return;
    default:
      // An unrecognised diet must never mean "anything goes".
      throw new Error(`GUARDRAIL_BLOCKED: Unknown diet '${user.diet}'. Update the profile before ordering.`);
  }
}

export function validateHighValueOrder(totalAmount: number, highValueConfirmed?: boolean): void {
  if (totalAmount > 2000 && highValueConfirmed !== true) {
    throw new Error(
      `GUARDRAIL_CONFIRMATION_REQUIRED: Order total is ₹${totalAmount}, which exceeds ₹2,000. Explicit confirmation is required before placing this order.`,
    );
  }
}
