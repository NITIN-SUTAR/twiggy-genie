import { APICallError, convertToModelMessages, LoadAPIKeyError, RetryError, safeValidateUIMessages, streamText } from "ai";
import { createAgent, getAvailableModels } from "@/lib/agent";
import { errorResponse, unauthorized } from "@/lib/api";
import { getUserFromRequest } from "@/lib/auth";
import { toPublicMessage } from "@/lib/commerce-tools";

export const maxDuration = 60;

const MAX_MESSAGES = 80;
const MAX_INPUT_LENGTH = 2000;

const TRANSIENT_NETWORK_ERRORS = /Connect Timeout|ETIMEDOUT|ECONNRESET|fetch failed|UND_ERR_CONNECT_TIMEOUT|P1001|P1017|Can't reach database server|Server has closed the connection/i;
const TOOL_USE_FAILED_ERRORS = /tool_use_failed|Tool choice is none/i;

function isTransientNetworkError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return TRANSIENT_NETWORK_ERRORS.test(message);
}

function isToolUseFailedError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return TOOL_USE_FAILED_ERRORS.test(message);
}

/** Turns model and tool errors into text the user can act on. */
function toChatError(error: unknown): string {
  const cause = RetryError.isInstance(error) ? error.lastError : error;
  const message = cause instanceof Error ? cause.message : String(cause);
  console.error(`Chat error: ${message}`);
  if (LoadAPIKeyError.isInstance(cause)) {
    return "Genie is not set up yet: GOOGLE_GENERATIVE_AI_API_KEY is missing on the server. Please tell your developer to add it.";
  }
  if (APICallError.isInstance(cause)) {
    if (cause.statusCode === 429) return "Genie has reached the Gemini rate limit. Please wait a minute and try again.";
    if (cause.statusCode === 400 || cause.statusCode === 401 || cause.statusCode === 403) {
      return "Gemini rejected the request. Check GOOGLE_GENERATIVE_AI_API_KEY and GEMINI_MODEL on the server.";
    }
    return "Genie is not responding right now. Please try again.";
  }
  return toPublicMessage(error);
}

export async function POST(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return unauthorized();

  const body = await req.json().catch(() => null);
  const validated = await safeValidateUIMessages({ messages: body?.messages });
  if (!validated.success) return errorResponse(400, "messages: must be a list of chat messages");

  const history = validated.data;
  const last = history.at(-1);
  if (last?.role !== "user" || history.some((message) => message.role === "system")) {
    return errorResponse(400, "messages: must end with a user message and contain no system messages");
  }
  const inputLength = last.parts.reduce((sum, part) => sum + (part.type === "text" ? part.text.length : 0), 0);
  if (inputLength > MAX_INPUT_LENGTH) return errorResponse(400, `Message is longer than ${MAX_INPUT_LENGTH} characters.`);
  if (history.length > MAX_MESSAGES) return errorResponse(400, "This chat is too long. Start a new one.");

  // A reply that was stopped halfway can leave a tool call without a result.
  const messages = await convertToModelMessages(history, { ignoreIncompleteToolCalls: true });

  // Fail over across providers (Gemini -> Groq -> OpenRouter) on rate limits,
  // tool_use_failed, or transient network errors so the live app never fails.
  const models = getAvailableModels();
  if (models.length === 0) {
    // No provider configured: surface a clear missing-key error instead of throwing `undefined`.
    throw new Error("Genie is not set up yet: GOOGLE_GENERATIVE_AI_API_KEY (or GROQ_API_KEY / OPENROUTER_API_KEY) is missing on the server.");
  }
  let lastError: unknown;
  for (const availableModel of models) {
    try {
      const result = streamText({
        ...(await createAgent(user, messages, availableModel)),
        abortSignal: req.signal,
        onError: () => {}, // reported through toUIMessageStreamResponse below
      });
      return result.toUIMessageStreamResponse({ onError: toChatError });
    } catch (error) {
      lastError = error;
      const statusCode = APICallError.isInstance(error) ? error.statusCode : undefined;
      const isRateLimited = statusCode !== undefined && (statusCode === 429 || statusCode === 503);
      const isTransient = isTransientNetworkError(error);
      const isToolUseFailed = isToolUseFailedError(error);
      if (!isRateLimited && !isTransient && !isToolUseFailed) throw error;
      console.error(`Chat: ${availableModel.provider} ${isRateLimited ? `answered ${statusCode}` : isToolUseFailed ? "tool_use_failed" : "transient error"}, failing over`);
      continue;
    }
  }
  if (lastError === undefined) {
    throw new Error("Genie is not set up yet: no LLM provider could be reached. Check your API keys on the server.");
  }
  throw lastError;
}
