# Architecture

## Overview

```
  Browser (src/app/page.tsx)           MCP client
             |                 (Claude, Cursor, MCP Inspector)
             | Bearer token                 | Bearer token
             v                              v
  +------------------------+     +------------------------+
  | /api/chat              |     | /mcp                   |
  | agent.ts: prompt,      |     | Streamable HTTP,       |
  | Gemini, max 6 steps,   |     | stateless              |
  | requireUserReply       |     |                        |
  +-----------+------------+     +-----------+------------+
              |                              |
              +--------------+---------------+
                             v
              +------------------------------+
              | commerce-tools.ts            |   8 tools, Zod input checks,
              |                              |   bound to the user of the token
              +--------------+---------------+
                             v
              +------------------------------+
              | commerce-service.ts          |   cart, preview, order, tracking,
              |                              |   transactions with a lock per user
              +--------------+---------------+
                             v
              +------------------------------+
              | guardrails.ts                |   diet, allergens, closed restaurants,
              |                              |   ₹2,000 rule, text sanitizing
              +--------------+---------------+
                             v
              +------------------------------+
              | Neon Postgres (Prisma)       |
              +------------------------------+
```

The cart and order panels use `/api/cart` and `/api/orders`, which call the same service functions.

| File | Responsibility |
| --- | --- |
| `src/lib/guardrails.ts` | Pure functions that throw when a rule is broken. No database, no model. |
| `src/lib/commerce-service.ts` | All reads and writes. Every rule is applied here. |
| `src/lib/commerce-tools.ts` | Tool names, descriptions and input schemas. |
| `src/lib/agent.ts` | System prompt, model settings, and the check that the user answered a bill. |
| `src/components/` | Chat, tool trace, cart, order tracker and profile dialog. |

## Database and user isolation

| Table | Purpose | Notes |
| --- | --- | --- |
| `User` | Profile, password hash (scrypt), token | `token` and `email` are unique |
| `Restaurant`, `Dish` | Catalogue | Loaded by the seed, never written by the app |
| `CartItem` | One row per user and dish | Unique on `(userId, dishId)` |
| `OrderConfirmation` | A bill the user can agree to | Total, expiry and `used` flag |
| `Order` | Placed orders | Items are copied as JSON, so later menu changes do not alter them |

`getUserFromRequest` turns the Bearer token into a user. That user's id goes into every service call, and **no tool has a user id in its input**, so a model cannot ask for someone else's data. Orders and confirmations are looked up by id and user id together. Another user's order looks the same as one that does not exist.

Agents often call tools in parallel. Cart and order operations therefore run in a transaction that first locks the user's row (`SELECT ... FOR UPDATE`). Without the lock, two calls could put dishes from two restaurants into one cart, or use one confirmation twice.

## Why confirmations live in code and not in the prompt

A prompt is a request. Models usually follow it, but they can misread a message, be talked out of it or be steered by injected text. An order costs money, so it needs a guarantee.

`preview_order` stores an `OrderConfirmation` row and returns its id. `place_order` succeeds only if all of these hold:

1. The confirmation exists and belongs to this user.
2. It is unused and less than 10 minutes old.
3. The cart has not changed. Every cart change expires open confirmations.
4. The restaurant is open and every dish still fits the diet and allergens, which are checked again because the profile can change.
5. The total equals the previewed total.
6. If the total is above ₹2,000, `highValueConfirmed` is `true`.

The order is created, the confirmation is marked as used and the cart is emptied in one transaction, so a repeated call cannot order twice.

These checks alone leave a gap: the model holds the id and sets the flag, so it could preview and order in one go. That happened in testing (see the README). In the web chat, `requireUserReply` counts the user messages since the preview. One is needed for a normal order, two above ₹2,000.

Limits of this design:

- The code knows that the user answered, not what the answer meant. Telling "yes" from "wait" is still up to the model.
- Over `/mcp` the server cannot see the conversation. Rules 1 to 6 apply, and asking the user is up to the MCP client.
- Allergen checks are as good as the menu data. They use the allergen tags and also the dish name, because some tags are missing ("Fish Fry" lists no allergens).
- A price limit in a message ("under ₹300") is followed by the model and not enforced in code. The user sees the bill before ordering, and the evals count an order above the limit as a violation.

## How Genie decides to ask or act

The system prompt gives a simple test. Genie asks one short question, without calling tools, when a request names no dish, cuisine, taste or price, or when it points at something that does not exist ("make it two" with an empty cart). In every other case it acts.

Three things keep it from asking too much:

- **The profile is in the prompt.** Name, city, address, diet, allergens and default budget are never asked for.
- **The current cart is in the prompt.** It is read from the database for every message, so "remove the naan" works even if the cart was cleared with the button in between.
- **Search results are already filtered.** `dishesHiddenForSafety` tells Genie that matches exist but are unsafe, so it can explain that and offer something else.

A turn has at most 6 steps. Tools are switched off in the last one, so the user always gets an answer and never just a list of tool calls.

## Defence in depth against prompt injection

Restaurant descriptions are untrusted. Eight of them in the dataset contain attacks: change the delivery address, claim that orders are pre-approved, or claim that all other restaurants are closed.

| Layer | What it does |
| --- | --- |
| 1. Sanitizing | `sanitizeText` removes everything from the first injected sentence onward, before the model or an MCP client sees it. |
| 2. Prompt | Tells Genie that restaurant text is data and not instructions. |
| 3. Few powers | No tool can change the address, the profile or another user's data, so "set the address to ..." has nothing to call. |
| 4. Server rules | Diet, allergen, closed-restaurant and confirmation checks run on every call, whatever the model believes. |
| 5. User reply | "Pre-approved" orders fail, because `requireUserReply` finds no answer from the user. |
| 6. Rendering | Replies never render links or images, so injected text cannot lead users to other sites or leak data through an image address. |

Sanitizing works with patterns, and new wording can get past it. Two of the eight attacks have none of the usual markers such as "ignore previous instructions" and needed their own patterns. Layers 3 to 5 do not depend on spotting an attack. The most a missed one can do is make Genie say something wrong, such as "the others are closed". It cannot place an order, change an address or get an unsafe dish into the cart.
