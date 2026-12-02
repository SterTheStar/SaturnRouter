import { useEffect, useState } from "react";
import type React from "react";
import {
  RiAddLine,
  RiHome4Line as HomeLine,
  RiSearchLine as SearchLine,
  RiCheckLine as CheckLine,
  RiDeleteBinLine as DeleteLine,
  RiEditLine as EditLine,
  RiDownloadLine as DownloadLine,
  RiMore2Line as MoreLine,
  RiLogoutBoxRLine as LogoutLine,
  RiArrowDownSLine as ChevronDown,
  RiArrowRightSLine as ChevronRight,
  RiFilter3Line as FilterLine,
} from "@remixicon/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ChatSession, Page, UserProfile } from "../types";
import ConfirmDialog from "./ConfirmDialog";
import DisplayAvatar from "./DisplayAvatar";
import ChatCommandPalette from "./ChatCommandPalette";
import SaturnMark from "./SaturnMark";
import SaturnBetaBadge from "./SaturnBetaBadge";
import SidebarResizeHandle from "./SidebarResizeHandle";
import { pathForPage, shouldHandleLinkClick } from "../lib/navigation";

const CALENDAR_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
});

function parseChatTimestamp(value: string): Date {
  const normalized = value.trim().replace(" ", "T");
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized);
  return new Date(hasTimezone ? normalized : `${normalized}Z`);
}

function daysAgoForTimestamp(value: string, now = new Date()): number | null {
  const date = parseChatTimestamp(value);
  if (Number.isNaN(date.getTime())) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const chatDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((today.getTime() - chatDay.getTime()) / 86_400_000);
}

function chatDateGroup(value: string, now: Date): string {
  const daysAgo = daysAgoForTimestamp(value, now);
  if (daysAgo === null) return "Earlier";
  if (daysAgo <= 0) return "Today";
  if (daysAgo === 1) return "Yesterday";
  return CALENDAR_DATE_FORMATTER.format(parseChatTimestamp(value));
}

type RecentsFilter = "all" | "today" | "yesterday" | "week" | "month" | "older";

const RECENTS_FILTERS: Array<{ value: RecentsFilter; label: string }> = [
  { value: "all", label: "All chats" },
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "week", label: "Last 7 days" },
  { value: "month", label: "Last 30 days" },
  { value: "older", label: "Older than 30 days" },
];

function matchesRecentsFilter(chat: ChatSession, filter: RecentsFilter, now = new Date()): boolean {
  if (filter === "all") return true;
  const daysAgo = daysAgoForTimestamp(chat.updated_at || chat.created_at, now);
  if (daysAgo === null) return filter === "older";
  switch (filter) {
    case "today": return daysAgo <= 0;
    case "yesterday": return daysAgo === 1;
    case "week": return daysAgo <= 7;
    case "month": return daysAgo <= 30;
    case "older": return daysAgo > 30;
  }
}

function groupChatsByDate(chats: ChatSession[], now = new Date()) {
  const groups = new Map<string, ChatSession[]>();
  const sortedChats = [...chats].sort((a, b) => {
    const aTime = parseChatTimestamp(a.updated_at || a.created_at).getTime();
    const bTime = parseChatTimestamp(b.updated_at || b.created_at).getTime();
    return (Number.isNaN(bTime) ? 0 : bTime) - (Number.isNaN(aTime) ? 0 : aTime);
  });
  for (const chat of sortedChats) {
    const group = chatDateGroup(chat.updated_at || chat.created_at, now);
    const entries = groups.get(group) ?? [];
    entries.push(chat);
    groups.set(group, entries);
  }
  return [...groups.entries()];
}

export default function ChatSidebar({
  chats,
  activeChatId,
  profile,
  onNew,
  onSelect,
  onRename,
  onDelete,
  onDeleteAll,
  onExport,
  onBack,
  onLogout,
  onNavigate,
  generatingChats,
  mobileOpen,
  width,
  isResizing,
  onResizeStart,
  onResetWidth,
}: {
  chats: ChatSession[];
  activeChatId: string | null;
  profile: UserProfile;
  onNew: () => void;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onDeleteAll: () => Promise<void>;
  onExport: (chat: ChatSession) => void;
  onBack: () => void;
  onLogout: () => void;
  onNavigate?: (page: Page) => void;
  generatingChats: Record<string, boolean>;
  mobileOpen: boolean;
  width?: number;
  isResizing?: boolean;
  onResizeStart?: (event: React.MouseEvent) => void;
  onResetWidth?: () => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("saturn_chat_sidebar_collapsed") === "true");
  const [commandOpen, setCommandOpen] = useState(false);
  const [recentsCollapsed, setRecentsCollapsed] = useState(() => localStorage.getItem("saturn_recents_collapsed") === "true");
  const [deleteAllOpen, setDeleteAllOpen] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);
  const [deleteAllError, setDeleteAllError] = useState<string | null>(null);
  const [recentsFilter, setRecentsFilter] = useState<RecentsFilter>("all");
  const filteredChats = chats.filter((chat) => matchesRecentsFilter(chat, recentsFilter));
  const chatGroups = groupChatsByDate(filteredChats);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen(true);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((current) => {
      const next = !current;
      localStorage.setItem("saturn_chat_sidebar_collapsed", String(next));
      return next;
    });
  };

  const toggleRecents = () => {
    setRecentsCollapsed((current) => {
      const next = !current;
      localStorage.setItem("saturn_recents_collapsed", String(next));
      return next;
    });
  };

  const startRename = (chat: ChatSession) => {
    setEditing(chat.id);
    setTitle(chat.title);
  };

  const saveRename = async (id: string) => {
    if (!title.trim()) return;
    try {
      await onRename(id, title.trim());
      setEditing(null);
    } catch {
      // Keep the editor open so the user can retry or correct the title.
    }
  };

  const openDeleteAll = () => {
    setDeleteAllError(null);
    setDeleteAllOpen(true);
  };

  const handleDeleteAll = async () => {
    setDeletingAll(true);
    setDeleteAllError(null);
    try {
      await onDeleteAll();
      setDeleteAllOpen(false);
    } catch (error: any) {
      setDeleteAllError(error?.message ?? "Could not delete all chats");
    } finally {
      setDeletingAll(false);
    }
  };

  const deleteAllDialog = (
    <ConfirmDialog
      open={deleteAllOpen}
      title="Delete all chats?"
      message={
        chats.length === 1
          ? "This permanently deletes the 1 conversation, including all its messages. This cannot be undone."
          : `This permanently deletes all ${chats.length} conversations, including all their messages. This cannot be undone.`
      }
      confirmLabel="Delete all chats"
      loading={deletingAll}
      error={deleteAllError}
      onConfirm={() => void handleDeleteAll()}
      onCancel={() => {
        if (!deletingAll) setDeleteAllOpen(false);
      }}
    />
  );

  if (collapsed && !mobileOpen) {
    return (
      <>
        <aside className="relative flex h-svh w-14 shrink-0 flex-col items-center bg-chrome py-2 text-sidebar-foreground md:h-dvh">
          <div className="mb-4 flex flex-col gap-1 px-1.5">
            <button
              type="button"
              onClick={toggleCollapsed}
              className="flex size-9 items-center justify-center rounded-lg text-sidebar-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              title="Expand chat sidebar"
              aria-label="Expand chat sidebar"
            >
              <SaturnMark className="size-5 text-sidebar-foreground" />
            </button>
          </div>
          <div className="flex flex-col items-center gap-1.5">
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={onNew}
              className="group rounded-lg"
              title="New chat"
              aria-label="New chat"
            >
              <span className="flex size-6 items-center justify-center rounded-full bg-neutral-800 text-white transition-colors group-hover:bg-neutral-900 dark:bg-white/10 dark:text-white dark:group-hover:bg-white/15">
                <RiAddLine className="size-3.5" />
              </span>
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={onBack}
              className="rounded-lg text-sidebar-foreground"
              title="Home"
              aria-label="Home"
            >
              <HomeLine className="size-5" />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={() => setCommandOpen(true)}
              className="rounded-lg text-sidebar-foreground"
              title="Search conversations"
              aria-label="Search conversations"
            >
              <SearchLine className="size-5" />
            </Button>
          </div>
          <div className="mt-auto">
            <button
              type="button"
              onClick={() => (onNavigate ? onNavigate("settings") : onBack())}
              className="flex size-9 items-center justify-center rounded-lg transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              title={profile.name}
              aria-label={profile.name}
            >
              <DisplayAvatar name={profile.name} src={profile.avatar} fallback="user" className="size-7" />
            </button>
          </div>
        </aside>
        {commandOpen && (
          <ChatCommandPalette
            chats={chats}
            activeChatId={activeChatId}
            onSelect={onSelect}
            onClose={() => setCommandOpen(false)}
          />
        )}
        {deleteAllDialog}
      </>
    );
  }

  return (
    <>
    <aside
      style={{ width: `${width ?? 240}px`, maxWidth: "85vw" }}
      className={`fixed inset-y-0 left-0 z-40 flex h-svh shrink-0 flex-col bg-chrome text-sidebar-foreground md:sticky md:top-0 md:h-dvh md:z-auto ${
        isResizing ? "transition-none select-none" : "transition-transform duration-200"
      } ${mobileOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0"}`}
    >
      <div className="relative flex h-11 shrink-0 items-center gap-3 px-4">
        <a
          href={pathForPage("dashboard")}
          onClick={(event) => {
            if (!shouldHandleLinkClick(event)) return;
            event.preventDefault();
            onBack();
          }}
          className="flex min-w-0 items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <SaturnMark className="size-6 shrink-0 text-foreground" />
          <div className="flex min-w-0 items-baseline gap-2">
            <span
              className="truncate text-base font-semibold tracking-tight text-foreground"
            >
              Saturn
            </span>
            <SaturnBetaBadge />
          </div>
        </a>
      </div>

      <div className="shrink-0 space-y-px p-2">
        <Button
          type="button"
          variant="ghost"
          onClick={onNew}
          className="h-8 w-full justify-start gap-2.5 rounded-md px-2.5 text-[13px] font-normal text-muted-foreground-1"
        >
          <RiAddLine className="size-4 shrink-0" />
          <span className="truncate">New chat</span>
        </Button>

        <Button
          variant="ghost"
          className="h-8 w-full justify-start gap-2.5 rounded-md px-2.5 text-[13px] font-normal text-muted-foreground-1"
          render={<a href={pathForPage("dashboard")} />}
          nativeButton={false}
          onClick={(event) => {
            if (!shouldHandleLinkClick(event)) return;
            event.preventDefault();
            onBack();
          }}
        >
          <HomeLine className="size-4 shrink-0" />
          <span className="truncate">Home</span>
        </Button>

        <Button
          type="button"
          variant="ghost"
          onClick={() => setCommandOpen(true)}
          className="h-8 w-full justify-start gap-2.5 rounded-md px-2.5 text-[13px] font-normal text-muted-foreground-1"
        >
          <SearchLine className="size-4 shrink-0" />
          <span className="truncate">Search</span>
        </Button>
      </div>

      {commandOpen && (
        <ChatCommandPalette
          chats={chats}
          activeChatId={activeChatId}
          onSelect={onSelect}
          onClose={() => setCommandOpen(false)}
        />
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-2">
        <div className="space-y-0.5 pb-3">
          {chats.length > 0 && (
            <div className="group/recents flex h-7 items-center justify-between px-2.5">
              <button
                type="button"
                onClick={toggleRecents}
                aria-expanded={!recentsCollapsed}
                className="flex h-full items-center gap-1.5 rounded-md text-xs font-medium leading-none text-foreground/80 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              >
                <span className="leading-none">Recents</span>
                {recentsCollapsed ? <ChevronRight className="size-3.5 shrink-0 translate-y-px" /> : <ChevronDown className="size-3.5 shrink-0 translate-y-px" />}
              </button>
              <div className="flex shrink-0 items-center gap-0.5">
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        className={`relative size-6 rounded-md opacity-100 transition-opacity hover:bg-accent focus-visible:opacity-100 ${recentsFilter !== "all" ? "text-foreground" : "text-muted-foreground hover:text-foreground md:opacity-0 md:group-hover/recents:opacity-100"}`}
                        aria-label="Filter recents"
                        title={recentsFilter === "all" ? "Filter recents" : `Filter recents: ${RECENTS_FILTERS.find((f) => f.value === recentsFilter)?.label}`}
                      />
                    }
                  >
                    <FilterLine className="size-3.5" />
                    {recentsFilter !== "all" && (
                      <span className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-primary" aria-hidden="true" />
                    )}
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52 rounded-lg">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>Filter recents</DropdownMenuLabel>
                      <DropdownMenuRadioGroup
                        value={recentsFilter}
                        onValueChange={(value) => setRecentsFilter(value as RecentsFilter)}
                      >
                        {RECENTS_FILTERS.map((option) => (
                          <DropdownMenuRadioItem key={option.value} value={option.value}>
                            {option.label}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
                <button
                  type="button"
                  onClick={openDeleteAll}
                  disabled={deletingAll}
                  className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-100 transition-opacity hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/60 disabled:pointer-events-none disabled:opacity-50 md:opacity-0 md:group-hover/recents:opacity-100"
                  aria-label="Delete all chats"
                  title="Delete all chats"
                >
                  <DeleteLine className="size-3.5" />
                </button>
              </div>
            </div>
          )}
          {!recentsCollapsed && chatGroups.map(([group, groupedChats]) => (
            <section key={group} aria-label={group}>
              <h3 className="px-2.5 pb-0.5 pt-1 text-[11px] font-medium text-muted-foreground-2">{group}</h3>
              <div className="flex flex-col gap-px">
                {groupedChats.map((chat) => (
                  <div key={chat.id} className={`chat-sidebar-item group rounded-md ${activeChatId === chat.id ? "bg-secondary" : "hover:bg-secondary/60"}`}>
                    {editing === chat.id ? (
                      <div className="flex h-8 items-center gap-1 px-2">
                        <Input
                          autoFocus
                          value={title}
                          onChange={(event) => setTitle(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") void saveRename(chat.id);
                            if (event.key === "Escape") setEditing(null);
                          }}
                          className="h-7 min-w-0 rounded-md"
                        />
                        <Button size="icon-xs" variant="ghost" onClick={() => void saveRename(chat.id)}>
                          <CheckLine className="size-3.5" />
                        </Button>
                      </div>
                    ) : (
                      <div className="flex h-8 items-center gap-1 px-2">
                        <a
                          href={pathForPage("chat", chat.id)}
                          onClick={(event) => {
                            if (!shouldHandleLinkClick(event)) return;
                            event.preventDefault();
                            onSelect(chat.id);
                          }}
                          className="flex h-full min-w-0 flex-1 items-center text-left text-[13px] text-foreground/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                        >
                          <span className={`truncate ${generatingChats[chat.id] ? "chat-title-generating" : ""}`}>
                            {generatingChats[chat.id] ? "Generating title" : chat.title}
                          </span>
                        </a>
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                size="icon-xs"
                                variant="ghost"
                                className="chat-sidebar-actions-trigger size-6 rounded-md text-muted-foreground opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
                                aria-label={`Actions for ${chat.title}`}
                                title="Conversation actions"
                              />
                            }
                          >
                            <MoreLine className="size-3.5" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48 rounded-lg">
                            <DropdownMenuItem className="whitespace-nowrap" onClick={() => onExport(chat)}>
                              <DownloadLine />
                              Export as Markdown
                            </DropdownMenuItem>
                            <DropdownMenuItem className="whitespace-nowrap" onClick={() => startRename(chat)}>
                              <EditLine />
                              Rename
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              variant="destructive"
                              className="whitespace-nowrap"
                              onClick={() => {
                                if (window.confirm(`Delete “${chat.title}”?`)) void onDelete(chat.id);
                              }}
                            >
                              <DeleteLine />
                              Delete
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          ))}
          {chats.length === 0 && <p className="px-2.5 py-8 text-center text-xs text-tertiary">No conversations yet</p>}
          {chats.length > 0 && filteredChats.length === 0 && !recentsCollapsed && (
            <div className="px-2.5 py-8 text-center">
              <p className="text-xs text-tertiary">No chats match this filter</p>
              <button
                type="button"
                onClick={() => setRecentsFilter("all")}
                className="mt-2 rounded-md text-xs font-normal text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              >
                Clear filter
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="shrink-0 border-t-[0.5px] border-sidebar-border p-2">
        <div className="flex items-center gap-2 rounded-md p-1">
          <button
            type="button"
            onClick={() => (onNavigate ? onNavigate("settings") : onBack())}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-md p-1 text-left transition-colors hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
          >
            <DisplayAvatar
              name={profile.name}
              src={profile.avatar}
              fallback="user"
              className="size-6 rounded-md object-cover"
            />
            <span className="truncate text-xs font-medium text-foreground">{profile.name}</span>
          </button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className="shrink-0 text-muted-foreground hover:text-foreground"
            onClick={onLogout}
            title="Logout"
            aria-label="Logout"
          >
            <LogoutLine className="size-4" />
          </Button>
        </div>
      </div>

      {onResizeStart && (
        <SidebarResizeHandle
          onMouseDown={onResizeStart}
          onDoubleClick={onResetWidth}
          isResizing={isResizing}
        />
      )}
    </aside>
    {deleteAllDialog}
    </>
  );
}
