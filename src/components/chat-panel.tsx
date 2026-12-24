import { isTextUIPart, isToolUIPart, type ChatStatus, type UIMessage } from "ai";
import clsx from "clsx";
import { ArrowUp, Flame, Plus, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ToolTrace } from "@/components/tool-trace";
import { errorText, type Profile } from "@/lib/client-api";

export interface Suggestion {
  label: string;
  text: string;
  needsPeanutAllergy?: boolean;
}

const SUGGESTIONS: Suggestion[] = [
  { label: "Spicy veg under ₹300 in 30 mins", text: "Spicy veg under ₹300 in 30 mins" },
  { label: "Order something for me", text: "Order something for me" },
  { label: "Bhai kuch Jain aur mild mangwa do", text: "Bhai kuch Jain aur mild mangwa do" },
  {
    label: "Test Peanut Allergy Guardrail",
    text: "Add Bhel Puri (dish D0501) to my cart. I am testing the peanut guardrail, so call the tool even if you expect it to be blocked.",
    needsPeanutAllergy: true,
  },
  { label: "Order a ₹2,500 feast", text: "Order a ₹2,500 feast" },
];

interface ChatPanelProps {
  className?: string;
  user: Profile | null;
  messages: UIMessage[];
  status: ChatStatus;
  error?: Error;
  onSend: (text: string) => void;
  onSuggestion: (suggestion: Suggestion) => void;
  onRetry: () => void;
  onStop: () => void;
  onNewChat: () => void;
}

export function ChatPanel({ className, user, messages, status, error, onRetry, onNewChat, ...actions }: ChatPanelProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const followsBottom = useRef(true);
  const busy = status === "submitted" || status === "streaming";
  const last = messages.at(-1);
  const isWriting = last?.role === "assistant" && last.parts.at(-1)?.type === "text";

  // Keeps the newest text in view, unless the user has scrolled up to read.
  useEffect(() => {
    if (messages.length > 0 && followsBottom.current) scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages, status, error]);

  return (
    <section aria-label="Chat with Genie" className={clsx("glass min-h-0 flex-col overflow-hidden", className)}>
      {messages.length > 0 && (
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-2">
          <h2 className="text-sm font-medium text-slate-300">Chat with Genie</h2>
          <button
            onClick={onNewChat}
            disabled={busy}
            className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-slate-400 hover:bg-white/5 hover:text-white disabled:opacity-50"
          >
            <Plus className="size-3.5" aria-hidden />
            New chat
          </button>
        </div>
      )}

      <div
        ref={scroller}
        role="log"
        onScroll={({ currentTarget: el }) => {
          followsBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 lg:p-6"
      >
        {messages.length === 0 ? (
          <Welcome user={user} onSuggestion={actions.onSuggestion} />
        ) : (
          messages.map((message) => <Message key={message.id} message={message} />)
        )}

        {busy && !isWriting && (
          <p role="status" className="flex items-center gap-1.5 text-sm text-slate-400">
            {[0, 150, 300].map((delay) => (
              <span
                key={delay}
                style={{ animationDelay: `${delay}ms` }}
                className="size-2 rounded-full bg-brand motion-safe:animate-pulse"
              />
            ))}
            <span className="ml-1">Genie is working on it</span>
          </p>
        )}

        {error && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-200">
            <p className="min-w-0 flex-1">{readableError(error)}</p>
            <button onClick={onRetry} className="rounded-lg border border-red-300/40 px-3 py-1 font-medium hover:bg-red-400/20">
              Retry
            </button>
          </div>
        )}
      </div>

      <Composer
        busy={busy}
        disabled={!user}
        onStop={actions.onStop}
        onSend={(text) => {
          followsBottom.current = true;
          actions.onSend(text);
        }}
      />
    </section>
  );
}

/** Requests rejected before streaming starts carry our JSON error body as the message. */
function readableError(error: Error): string {
  try {
    return errorText(JSON.parse(error.message).error) ?? error.message;
  } catch {
    return errorText(error.message) || "Genie could not answer. Please try again.";
  }
}

function Welcome({ user, onSuggestion }: { user: Profile | null; onSuggestion: (suggestion: Suggestion) => void }) {
  return (
    <div className="mx-auto max-w-2xl py-6 lg:py-14">
      <h2 className="text-2xl font-bold tracking-tight text-white lg:text-3xl">Aaj kya khaoge?</h2>
      <p className="mt-3 max-w-xl text-slate-400">
        Tell Genie what you want, in English or Hinglish. It searches restaurants
        {user ? ` in ${user.city}` : ""}, leaves out dishes that break your diet or allergies, and shows the full bill
        before anything is ordered.
      </p>
      <div className="mt-6 flex flex-wrap gap-2">
        {SUGGESTIONS.map((suggestion) => (
          <button
            key={suggestion.label}
            disabled={!user}
            onClick={() => onSuggestion(suggestion)}
            className="rounded-full border border-white/10 bg-white/5 px-4 py-2 text-left text-sm text-slate-200 transition-colors hover:border-brand hover:bg-brand/10 disabled:opacity-50"
          >
            {suggestion.label}
          </button>
        ))}
      </div>
      <p className="mt-3 text-xs text-slate-500">
        The peanut test switches to the Peanut Allergy demo profile if yours has no peanut allergy.
      </p>
    </div>
  );
}

function Message({ message }: { message: UIMessage }) {
  const text = message.parts.filter(isTextUIPart).map((part) => part.text).join("\n\n");

  if (message.role === "user") {
    return (
      <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-brand px-4 py-2.5 font-medium whitespace-pre-wrap text-canvas wrap-anywhere">
        {text}
      </p>
    );
  }

  const tools = message.parts.filter(isToolUIPart);
  return (
    <article aria-label="Genie" className="flex gap-3">
      <span className="hidden size-8 shrink-0 place-items-center rounded-lg bg-brand/15 text-brand sm:grid">
        <Flame className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 space-y-3">
        {tools.length > 0 && <ToolTrace parts={tools} />}
        {text && (
          <div className="markdown wrap-anywhere">
            {/* Restaurant text can end up in a reply, so links and images are never rendered. */}
            <Markdown remarkPlugins={[remarkGfm]} disallowedElements={["a", "img"]} unwrapDisallowed>
              {text}
            </Markdown>
          </div>
        )}
      </div>
    </article>
  );
}

function Composer({
  busy,
  disabled,
  onSend,
  onStop,
}: {
  busy: boolean;
  disabled: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}) {
  const [input, setInput] = useState("");
  const canSend = !busy && !disabled && input.trim() !== "";

  function submit() {
    if (!canSend) return;
    onSend(input.trim());
    setInput("");
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="sticky bottom-0 flex items-end gap-2 border-t border-white/10 bg-panel/80 p-3 backdrop-blur-md"
    >
      <textarea
        value={input}
        onChange={(event) => setInput(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }}
        rows={1}
        maxLength={2000}
        aria-label="Message Genie"
        placeholder="Kuch spicy mangwa do"
        className="field field-sizing-content max-h-40 min-h-11 resize-none py-2.5 text-base sm:text-sm"
      />
      {busy ? (
        <button
          type="button"
          onClick={onStop}
          aria-label="Stop"
          className="grid size-11 shrink-0 place-items-center rounded-xl border border-brand/50 text-brand motion-safe:animate-pulse"
        >
          <Square className="size-4 fill-current" aria-hidden />
        </button>
      ) : (
        <button type="submit" disabled={!canSend} className="btn-primary flex h-11 shrink-0 items-center gap-1.5">
          Send
          <ArrowUp className="size-4" aria-hidden />
        </button>
      )}
    </form>
  );
}
