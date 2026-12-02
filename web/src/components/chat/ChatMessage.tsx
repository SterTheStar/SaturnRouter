import { memo, useEffect, useState } from "react";
import {
  RiArrowDownSLine as ChevronDown,
  RiArrowRightSLine as ChevronRight,
  RiLoader4Line as LoaderCircle,
  RiFileCopyLine as CopyLine,
  RiCheckLine as CheckLine,
  RiRefreshLine as RefreshLine,
  RiEditLine as EditLine,
  RiDeleteBinLine as DeleteBinLine,
  RiCloseLine as CloseLine,
  RiImageLine as ImageLine,
  RiMusic2Line as AudioLine,
  RiVideoLine as VideoLine,
  RiFilePdf2Line as PdfLine,
} from "@remixicon/react";
import { Button } from "@/components/ui/button";
import type { ChatAttachmentMeta, ChatMessage, ModelWithProvider } from "../../types";
import { classifyChatError } from "../../lib/chat-errors";
import { formatDuration, formatTokens, formatTps } from "../../lib/chat";
import { useAttachmentPayload } from "../../hooks/use-attachment-payload";
import { Markdown } from "./Markdown";
import MessageActions, { MessageActionButton } from "./MessageActions";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

function AssistantAudio({ audio }: { audio: { data?: string; format?: string; transcript?: string } }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!audio.data) { setUrl(""); return; }
    const mime = audio.format?.startsWith("audio/") ? audio.format : `audio/${audio.format ?? "mpeg"}`;
    let objectUrl = "";
    try {
      const binary = atob(audio.data);
      const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
      objectUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
      setUrl(objectUrl);
    } catch {
      setUrl("");
    }
    return () => { if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [audio.data, audio.format]);
  return <div className="mt-2 max-w-xl space-y-2">{url && <audio controls src={url} className="w-full" />}{audio.transcript && <p className="text-sm text-muted-foreground">{audio.transcript}</p>}</div>;
}

function formatModelNumber(value: number | null) {
  return value == null ? "—" : new Intl.NumberFormat().format(value);
}

function ModelTooltip({ model }: { model: ModelWithProvider }) {
  const capabilities = Object.entries(model.capabilities)
    .filter(([, enabled]) => enabled === true)
    .map(([name]) => name)
    .join(", ");

  return (
    <TooltipContent className="flex max-w-sm flex-col items-start gap-1">
      <span className="font-normal">{model.display_name || model.model_id}</span>
      <span>Provider: {model.provider_name}</span>
      <span className="break-all">Model ID: {model.model_id}</span>
      {model.pretty_id && <span className="break-all">Public ID: {model.pretty_id}</span>}
      <span>Context: {formatModelNumber(model.context_window)} tokens</span>
      <span>Max output: {formatModelNumber(model.max_output_tokens)} tokens</span>
      <span>Capabilities: {capabilities || "—"}</span>
      <span className="break-all text-muted-foreground">Record ID: {model.id}</span>
    </TooltipContent>
  );
}

/**
 * Image attachment: the list carries only a thumbnail, so the full picture is
 * fetched when it is opened and kept until it is closed again.
 */
function ImageAttachment({
  chatId,
  messageId,
  attachment,
}: {
  chatId: string;
  messageId: string;
  attachment: ChatAttachmentMeta;
}) {
  const [open, setOpen] = useState(false);
  const { url, loading } = useAttachmentPayload(chatId, messageId, attachment, open);
  const thumb = attachment.thumbnail ?? null;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group/image relative overflow-hidden rounded-lg border border-border bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
        title={attachment.name}
        aria-label={`Show ${attachment.name ?? "image"}`}
      >
        {thumb ? (
          <img src={thumb} alt={attachment.name ?? ""} className="max-h-56 max-w-full object-cover" />
        ) : (
          <span className="flex h-20 w-40 items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
            <ImageLine className="size-4" /> {attachment.name}
          </span>
        )}
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40 text-xs font-normal text-white opacity-0 transition-opacity group-hover/image:opacity-100">
          {loading ? "Loading…" : "View"}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setOpen(false)}
      className="overflow-hidden rounded-lg border border-border bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
      title="Collapse image"
      aria-label="Collapse image"
    >
      {thumb && (loading || !url) ? (
        <img src={thumb} alt={attachment.name ?? ""} className="max-h-56 max-w-full object-cover opacity-60" />
      ) : url ? (
        <img src={url} alt={attachment.name ?? ""} className="max-h-[28rem] max-w-full object-contain" />
      ) : (
        <span className="flex h-20 w-40 items-center justify-center text-[11px] text-muted-foreground">
          {loading ? "Loading…" : "Image unavailable"}
        </span>
      )}
    </button>
  );
}

function UserAttachments({
  chatId,
  messageId,
  attachments,
}: {
  chatId: string;
  messageId: string;
  attachments: NonNullable<ChatMessage["attachments"]>;
}) {
  return (
    <div className="mt-1.5 flex max-w-[77%] flex-wrap justify-end gap-1.5">
      {attachments.map((attachment) => {
        const meta = attachment as ChatAttachmentMeta;
        if (meta.kind === "image") {
          return <ImageAttachment key={meta.id} chatId={chatId} messageId={messageId} attachment={meta} />;
        }
        return (
        <div
          key={meta.id}
          className="flex max-w-44 items-center gap-1.5 rounded-lg border border-border bg-card px-2 py-1 text-[11px] text-muted-foreground"
          title={meta.name}
        >
          {attachment.kind === "audio" ? (
            <AudioLine className="size-4 shrink-0 text-muted-foreground" />
          ) : attachment.kind === "video" ? (
            <VideoLine className="size-4 shrink-0 text-muted-foreground" />
          ) : attachment.kind === "file" ? (
            <PdfLine className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <span className="flex size-5 shrink-0 items-center justify-center rounded bg-muted text-[8px] font-normal text-muted-foreground">
              TXT
            </span>
          )}
          <span className="truncate">{meta.name}</span>
        </div>
        );
      })}
    </div>
  );
}

function ChatStatsFooter({
  stats,
  modelName,
  model,
}: {
  stats: NonNullable<ChatMessage["stats"]>;
  modelName?: string;
  model?: ModelWithProvider;
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {stats.model && (
        <Tooltip>
          <TooltipTrigger className="max-w-48 cursor-help truncate font-mono underline decoration-dotted underline-offset-2">
            {modelName || stats.model}
          </TooltipTrigger>
          {model ? <ModelTooltip model={model} /> : (
            <TooltipContent>Model ID: {stats.model}</TooltipContent>
          )}
        </Tooltip>
      )}
      <span className="font-mono">
        {formatTokens(stats.completion_tokens)} out
      </span>
      <span className="font-mono">{formatDuration(stats.duration_ms)}</span>
      {stats.tps > 0 && (
        <span className="font-mono font-normal text-primary">
          {formatTps(stats.tps)}
        </span>
      )}
    </div>
  );
}

function ThinkingBlock({ content, streaming }: { content: string; streaming?: boolean }) {
  const [open, setOpen] = useState(Boolean(streaming));

  useEffect(() => {
    setOpen(Boolean(streaming));
  }, [streaming]);

  return (
    <div className="mb-2">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex items-center gap-1 rounded-md text-xs font-normal text-muted-foreground transition-colors hover:text-foreground"
      >
        {open ? (
          <ChevronDown className="size-3.5" />
        ) : (
          <ChevronRight className="size-3.5" />
        )}
        Thinking
      </button>
      {open && (
        <div className="mt-1.5 py-1 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
          {content}
        </div>
      )}
    </div>
  );
}

function formatMessageTime(value?: string): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(date);
}

function messageRawText(content: ChatMessage["content"]): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n");
}

function ChatMessageView({
  message,
  chatId,
  streaming,
  modelName,
  model,
  canRegenerate,
  onRegenerate,
  onEdit,
  onDelete,
}: {
  message: ChatMessage;
  /** Needed to fetch attachment payloads on demand. */
  chatId: string;
  streaming?: boolean;
  modelName?: string;
  model?: ModelWithProvider;
  canRegenerate?: boolean;
  onRegenerate?: () => void;
  onEdit?: (text: string) => void;
  onDelete?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(messageRawText(message.content));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  if (message.role === "user") {
    const text = Array.isArray(message.content)
      ? message.content
          .filter((part) => part.type === "text")
          .map((part) => part.text ?? "")
          .join("")
          .trim()
      : message.content;

    if (editing) {
      return (
        <div className="mx-auto flex w-full max-w-4xl flex-col items-end gap-2 px-4 pt-[var(--row-gap)]">
          <textarea
            className="max-h-64 min-h-20 w-full max-w-[77%] resize-y rounded-[var(--radius-card)] border border-border-strong bg-secondary px-3 py-2 text-base leading-6 text-foreground outline-none focus:border-foreground/40"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={4}
            autoFocus
            aria-label="Edit message"
          />
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setEditing(false);
                setDraft("");
              }}
            >
              <CloseLine className="mr-1 size-3.5" /> Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!draft.trim()}
              onClick={() => {
                setEditing(false);
                setDraft("");
                onEdit?.(draft);
              }}
            >
              <CheckLine className="mr-1 size-3.5" /> Save &amp; resend
            </Button>
          </div>
        </div>
      );
    }

    return (
      <div className="group mx-auto flex w-full max-w-4xl flex-col items-end px-4 pt-[var(--row-gap)]">
        {text && (
          <div className="chat-message-user chat-message-enter max-w-[77%] rounded-[var(--radius-card)] bg-secondary px-3 py-2 text-base leading-6 tracking-[-0.32px] text-foreground whitespace-pre-wrap">
            {text}
          </div>
        )}
        {message.attachments?.length ? (
          <UserAttachments chatId={chatId} messageId={message.id} attachments={message.attachments} />
        ) : null}
        {!streaming && (text || onEdit) && (
          <MessageActions timestamp={formatMessageTime(message.created_at)}>
            {text && (
              <MessageActionButton onClick={() => void copyMessage()} title={copied ? "Copied" : "Copy message"}>
                {copied ? <CheckLine className="size-3 text-primary" /> : <CopyLine className="size-3" />} Copy
              </MessageActionButton>
            )}
            {onEdit && (
              <MessageActionButton
                onClick={() => {
                  setDraft(messageRawText(message.content));
                  setEditing(true);
                }}
                title="Edit and resend"
              >
                <EditLine className="size-3" /> Edit
              </MessageActionButton>
            )}
          </MessageActions>
        )}
      </div>
    );
  }

  const classified = message.error ? classifyChatError(message.error) : null;

  return (
    <div className={`group mx-auto w-full max-w-4xl px-4 pt-[var(--row-gap)] text-base leading-6 tracking-[-0.32px] ${streaming ? "" : "chat-message-enter"}`}>
      <div className="min-w-0 max-w-full py-2">
        {message.reasoning ? (
          <div className="message-section">
            <ThinkingBlock content={message.reasoning} streaming={streaming} />
          </div>
        ) : null}
        {typeof message.content === "string" && message.content ? (
          <div className="message-section">
            <Markdown content={message.content} streaming={streaming} />
          </div>
        ) : message.content && typeof message.content === "object" && (message.content as any).audio ? (
          <div className="message-section">
            <Markdown content={(message.content as any).content ?? ""} streaming={streaming} />
            <AssistantAudio audio={(message.content as any).audio} />
          </div>
        ) : streaming ? (
          <div className="flex items-center gap-2 py-1 text-muted-foreground" role="status" aria-live="polite">
            <LoaderCircle className="size-4 animate-spin text-primary" />
            <span className="text-xs">{message.content === "" ? "Thinking" : "Continuing response"}</span>
          </div>
        ) : null}
        {classified ? (
          <div className="message-section">
            <div className="chat-error-panel rounded-lg border border-destructive/25 bg-destructive/5 px-3.5 py-3 text-xs text-destructive" role="alert">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-normal">{classified.title}</p>
                  {classified.hint && classified.kind !== "unknown" && (
                    <p className="mt-0.5 text-destructive/80">{classified.hint}</p>
                  )}
                  {message.error && (
                    <p className="mt-1 break-all text-destructive/70">{message.error}</p>
                  )}
                </div>
                {classified.retryable && onRegenerate && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10"
                    onClick={onRegenerate}
                  >
                    <RefreshLine className="mr-1 size-3.5" /> Retry
                  </Button>
                )}
              </div>
            </div>
          </div>
        ) : null}
        {message.stats && typeof message.content === "string" ? (
          <div className="message-section">
            <ChatStatsFooter stats={message.stats} modelName={modelName} model={model} />
          </div>
        ) : null}
      </div>
      {!streaming && (onRegenerate || onDelete) && (
        <MessageActions timestamp={formatMessageTime(message.created_at)}>
          {typeof message.content === "string" && message.content && (
            <MessageActionButton onClick={() => void copyMessage()} title={copied ? "Copied" : "Copy response"}>
              {copied ? <CheckLine className="size-3 text-primary" /> : <CopyLine className="size-3" />} Copy
            </MessageActionButton>
          )}
          {canRegenerate && onRegenerate && (
            <MessageActionButton onClick={onRegenerate} title="Regenerate response">
              <RefreshLine className="size-3" /> Retry
            </MessageActionButton>
          )}
          {onDelete && (
            <MessageActionButton onClick={onDelete} title="Delete message" destructive>
              <DeleteBinLine className="size-3" /> Delete
            </MessageActionButton>
          )}
        </MessageActions>
      )}
    </div>
  );
}

type ChatMessageViewProps = Parameters<typeof ChatMessageView>[0];

/**
 * Callbacks close over the message id ("onEdit" ⇒ "onEdit:<id>") or are plain
 * wrappers, so a callback whose shape is unchanged still counts as equal.
 * Without this, every re-render of the conversation rebuilt every row.
 */
function callbackSignature(value: unknown): string {
  if (typeof value !== "function") return "";
  return `${value.name}:${value.length}:${value.toString().slice(0, 400)}`;
}

function sameMessageView(previous: ChatMessageViewProps, next: ChatMessageViewProps) {
  return previous.message === next.message
    && previous.chatId === next.chatId
    && previous.streaming === next.streaming
    && previous.modelName === next.modelName
    && previous.model === next.model
    && previous.canRegenerate === next.canRegenerate
    && callbackSignature(previous.onRegenerate) === callbackSignature(next.onRegenerate)
    && callbackSignature(previous.onEdit) === callbackSignature(next.onEdit)
    && callbackSignature(previous.onDelete) === callbackSignature(next.onDelete);
}

export default memo(ChatMessageView, sameMessageView);
