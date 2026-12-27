import { z } from "zod";
import {
  addToCart,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from "@/lib/commerce-service";

/** The 8 commerce tools, shared by the /mcp server and the Genie chat agent. */
export interface CommerceTool {
  description: string;
  inputSchema: z.ZodObject;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
  /** `userId` always comes from the authenticated request, never from the model. */
  run: (userId: string, input: unknown) => Promise<unknown>;
}

const NO_INPUT_INSTRUCTION = "Do not retry with empty {}. Explain this clearly to the user or suggest valid alternatives.";

function defineTool<Schema extends z.ZodObject>(
  definition: Omit<CommerceTool, "inputSchema" | "run"> & {
    inputSchema: Schema;
    run: (userId: string, args: z.output<Schema>) => Promise<unknown>;
  },
): CommerceTool {
  const { inputSchema, run } = definition;
  return {
    ...definition,
    run: async (userId, input) => {
      try {
        // Missing or partially provided required input must never throw or surface INTERNAL_ERROR.
        if (input === null || input === undefined) {
          return {
            ok: false,
            error: "No input was provided.",
            instruction: NO_INPUT_INSTRUCTION,
          };
        }
        let parsed: z.output<Schema>;
        try {
          parsed = inputSchema.parse(input);
        } catch (error) {
          throw new Error(toPublicMessage(error));
        }
        return await run(userId, parsed);
      } catch (error) {
        // Rethrow business/guardrail errors so the MCP layer returns their message and the chat
        // agent records an output-error with the code (never a raw INTERNAL_ERROR string).
        throw new Error(toPublicMessage(error));
      }
    },
  };
}

const orderId = z.string().min(1).describe("Order id returned by place_order");

export const COMMERCE_TOOLS = {
  search_restaurants: defineTool({
    description:
      "Search restaurants, best match first. Uses the user's own city unless one is given. Each result has up to 5 sample dishes that already fit the user's diet and allergens; dishesHiddenForSafety counts matches that do not. Restaurants with isOpen false cannot take orders.",
    inputSchema: z
        .object({
          query: z
            .string()
            .optional()
            .describe("Words to find in a restaurant name, its description or a dish name, e.g. 'biryani'"),
          city: z.string().optional().describe("City name, e.g. 'Mumbai'"),
          cuisine: z
            .string()
            .optional()
            .describe("South Indian, North Indian, Chinese, Street Food, Healthy, Seafood, Biryani or Desserts"),
          vegOnly: z.boolean().optional().describe("Only consider vegetarian dishes"),
          spiceLevel: z
            .enum(["mild", "medium", "spicy"])
            .optional()
            .describe("Filter dishes by spice level: 'mild', 'medium', or 'spicy'"),
          maxPrice: z.number().positive().optional().describe("Highest price of a single dish in rupees"),
          minRating: z.number().min(0).max(5).optional().describe("Lowest restaurant rating, 0 to 5"),
          maxEta: z.number().positive().optional().describe("Longest delivery time in minutes"),
        })
        .passthrough()
        .describe("Search filters; all optional and safe to omit (call with {})"),
      annotations: { readOnlyHint: true },
      run: async (userId, params) => (await searchRestaurants(userId, params ?? {})).results,
    }),

  get_menu: defineTool({
    description:
      "Get a restaurant's details and full menu. safeForUser tells whether a dish fits the user's diet and allergens; blockedReason explains why not.",
    inputSchema: z.object({ restaurantId: z.string().min(1).describe("Restaurant id, e.g. 'R001'") }),
    annotations: { readOnlyHint: true },
    run: (userId, { restaurantId }) => getMenu(userId, restaurantId),
  }),

  add_to_cart: defineTool({
    description:
      "Add a dish to the cart. The quantity is added to what is already there; 0 or less removes the dish completely. Fails if the restaurant is closed, the dish breaks the user's diet or allergens, or the cart holds dishes from another restaurant.",
    inputSchema: z.object({
      dishId: z.string().min(1).describe("Dish id, e.g. 'D0001'"),
      quantity: z.number().int().max(100).default(1).describe("How many to add; 0 or less removes the dish"),
    }),
    run: (userId, { dishId, quantity }) => addToCart(userId, dishId, quantity),
  }),

  view_cart: defineTool({
    description: "Show the cart with items, subtotal, delivery fee and total.",
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true },
    run: viewCart,
  }),

  preview_order: defineTool({
    description:
      "Get the final bill and a confirmationId that is valid for 10 minutes. Always call this before place_order and show the total to the user. Changing the cart cancels the confirmationId.",
    inputSchema: z.object({}),
    run: previewOrder,
  }),

  place_order: defineTool({
    description:
      "Place the previewed order. Call this only after the user has seen the preview and agreed to it. Totals above ₹2,000 also need highValueConfirmed set to true, after the user has explicitly confirmed the amount.",
    inputSchema: z.object({
      confirmationId: z.string().min(1).describe("confirmationId returned by preview_order"),
      highValueConfirmed: z
        .boolean()
        .default(false)
        .describe("True only if the user explicitly confirmed a total above ₹2,000"),
    }),
    annotations: { destructiveHint: true },
    run: (userId, { confirmationId, highValueConfirmed }) =>
      placeOrder(userId, confirmationId, highValueConfirmed),
  }),

  track_order: defineTool({
    description: "Get the live status and timeline of one of the user's orders.",
    inputSchema: z.object({ orderId }),
    run: (userId, args) => trackOrder(userId, args.orderId),
  }),

  cancel_order: defineTool({
    description: "Cancel an order. Only possible while its status is PLACED or ACCEPTED.",
    inputSchema: z.object({ orderId }),
    annotations: { destructiveHint: true },
    run: (userId, args) => cancelOrder(userId, args.orderId),
  }),
} satisfies Record<string, CommerceTool>;

/** Our own errors start with a code such as "GUARDRAIL_BLOCKED: ". */
export const isRuleError = (message: string) => /^[A-Z]+(?:_[A-Z]+)+: /.test(message);

/** Database errors contain query and connection details, so only our own messages are shown. */
export function toPublicMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (isRuleError(message)) {
    // Make the cart-restaurant conflict actionable for the LLM so it can ask before failing.
    if (/^CART_CONFLICT: /.test(message)) {
      return (
        "CART_CONFLICT: Your cart currently has items from another restaurant. " +
        "Tell the user which restaurant is currently in their cart and ask if they'd like to clear it first " +
        "or add items from that restaurant instead."
      );
    }
    return message;
  }
  console.error(error);
  // Never surface a raw INTERNAL_ERROR string to the model/user: return a clear,
  // actionable message so the assistant always knows how to recover.
  return "Something went wrong on our side. Please try again or adjust the request.";
}
