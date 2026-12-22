"use client";

import { useState, useCallback, useEffect, type ComponentType, type SVGProps } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { authClient } from "@/lib/auth/client";
import { MOBILE_TABS } from "@/components/layout/MobileTabBar";
import { pendingApprovals, type ApprovalWorkflow } from "@/lib/autopilot/pending-approvals";
import {
  AdjustmentsHorizontalIcon,
  ArchiveBoxIcon,
  BookOpenIcon,
  CpuChipIcon,
  EllipsisHorizontalIcon,
  InboxStackIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  RectangleGroupIcon,
  ShareIcon,
  StarIcon as StarIconOutline,
  TrashIcon,
  ViewColumnsIcon,
  WrenchScrewdriverIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { StarIcon as StarIconSolid } from "@heroicons/react/20/solid";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NirloWordmark } from "@/components/ui/QuillLogo";
import { SettingsModal } from "@/components/ui/SettingsModal";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { isConversationOpen } from "@/lib/chat/open-conversation";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type SessionData = {
  user: { id: string; name: string; email: string; image?: string | null } | null;
} | null;

type Chat = { id: string; title: string };
type IconComponent = ComponentType<SVGProps<SVGSVGElement>>;

interface CommandLink {
  id: string;
  label: string;
  href: string;
  icon: IconComponent;
}

const PINNED_KEY = "quill-pinned-chats";
const sidebarHistoryActionClass = "h-7 w-7 rounded-md text-quill-muted hover:bg-quill-border hover:text-quill-muted";

const NAV_ROW_CLASS = "flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-sm text-quill-text";

interface SidebarProps {
  /** Closes the phone's sliding menu. */
  onClose?: () => void;
  /** Hides the sidebar of the wide screens. */
  onHide?: () => void;
  /** Whether an approval waits, when the page knows; otherwise the sidebar asks the server. */
  approvalWaiting?: boolean;
}

// The same pages as the phone's tab bar. Settings is the account row at the bottom.
const NAV_LINKS = MOBILE_TABS.filter((tab) => tab.href !== "/settings");

const MORE_LINKS: CommandLink[] = [
  { id: "missions", label: "Mission Inbox", href: "/missions", icon: InboxStackIcon },
  { id: "artifacts", label: "Artifact History", href: "/artifacts", icon: ArchiveBoxIcon },
  { id: "mcp", label: "MCP Catalog", href: "/mcp", icon: WrenchScrewdriverIcon },
  { id: "skills", label: "Skills", href: "/skills", icon: CpuChipIcon },
  { id: "docs", label: "Docs", href: "/docs", icon: BookOpenIcon },
  { id: "pricing", label: "Pricing", href: "/pricing", icon: RectangleGroupIcon },
];

function matchesQuery(query: string, ...values: Array<string | undefined>) {
  if (!query) return true;
  return values.some((value) => value?.toLowerCase().includes(query));
}

export function Sidebar({ onClose, onHide, approvalWaiting: knownWaiting }: SidebarProps = {}) {
  const pathname = usePathname();
  const [session, setSession] = useState<SessionData>(null);
  const [sessionStatus, setSessionStatus] = useState<"loading" | "authenticated" | "unauthenticated">("loading");
  const [recentChats, setRecentChats] = useState<Chat[]>([]);
  const [shareToast, setShareToast] = useState<string | null>(null);
  const [deletingChatId, setDeletingChatId] = useState<string | null>(null);
  const [pendingDeleteChat, setPendingDeleteChat] = useState<Chat | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [planLabel, setPlanLabel] = useState<string | null>(null);
  const [loadedWaiting, setLoadedWaiting] = useState(false);
  const approvalWaiting = knownWaiting ?? loadedWaiting;
  const [pinned, setPinned] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const stored = localStorage.getItem(PINNED_KEY);
      return stored ? (JSON.parse(stored) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [openChatMenuId, setOpenChatMenuId] = useState<string | null>(null);

  useEffect(() => {
    authClient
      .getSession()
      .then(({ data }) => {
        if (data?.user) {
          setSession({ user: data.user });
          setSessionStatus("authenticated");
          fetch("/api/chats")
            .then((r) => (r.ok ? r.json() : []))
            .then((chats: Chat[]) => setRecentChats(chats))
            .catch(() => {});
          fetch("/api/me/entitlements", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((body: { planLabel?: string } | null) => setPlanLabel(body?.planLabel ?? null))
            .catch(() => {});
          fetch("/api/autopilot/workflows", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : { workflows: [] }))
            .then((body: { workflows: ApprovalWorkflow[] }) =>
              setLoadedWaiting(pendingApprovals(body.workflows).blocked.length > 0),
            )
            .catch(() => {});
        } else {
          setSessionStatus("unauthenticated");
        }
      })
      .catch(() => setSessionStatus("unauthenticated"));
  }, []);

  const navigateTo = useCallback(
    (href: string) => {
      onClose?.();
      window.location.assign(href);
    },
    [onClose],
  );

  const openChat = useCallback(
    (chatId: string) => {
      const url = new URL("/agent", window.location.origin);
      url.searchParams.set("chat", chatId);
      onClose?.();
      window.location.assign(url.toString());
    },
    [onClose],
  );

  const togglePin = useCallback((id: string) => {
    setPinned((prev) => {
      const next = prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id];
      try {
        localStorage.setItem(PINNED_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const requestDeleteChat = useCallback((chat: Chat) => {
    setPendingDeleteChat(chat);
  }, []);

  const deleteChatFromHistory = useCallback(
    async (chatId: string) => {
      if (deletingChatId === chatId) return;

      setDeletingChatId(chatId);
      try {
        const res = await fetch(`/api/chats/${chatId}`, { method: "DELETE" });
        // 404: already deleted, for example in another tab.
        if (!res.ok && res.status !== 404) return;

        setRecentChats((prev) => prev.filter((chat) => chat.id !== chatId));
        setPinned((prev) => {
          const next = prev.filter((id) => id !== chatId);
          try {
            localStorage.setItem(PINNED_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });

        // Its messages must not stay on screen, nor its address in the history.
        if (isConversationOpen(window.location, chatId)) window.location.replace("/agent");
      } finally {
        setDeletingChatId(null);
      }
    },
    [deletingChatId],
  );

  const confirmDeleteChat = useCallback(async () => {
    if (!pendingDeleteChat) return;
    await deleteChatFromHistory(pendingDeleteChat.id);
    setPendingDeleteChat(null);
  }, [pendingDeleteChat, deleteChatFromHistory]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const sortedChats = [
    ...recentChats.filter((c) => pinned.includes(c.id)),
    ...recentChats.filter((c) => !pinned.includes(c.id)),
  ];
  const filteredChats = sortedChats.filter((chat) => matchesQuery(normalizedQuery, chat.title));

  const accountName = session?.user ? session.user.name || session.user.email.split("@")[0] : "";

  return (
    <TooltipProvider delayDuration={500}>
      <aside
        className="flex h-full w-full shrink-0 flex-col overflow-y-auto border-r border-quill-border bg-quill-surface-2 scroll-smooth overscroll-contain"
        style={{ WebkitOverflowScrolling: "touch" }}
      >
        <div className="shrink-0 border-b border-quill-border px-3 pb-3 pt-3.5">
          <div className="flex items-center justify-between gap-3 pl-2">
            <NirloWordmark height={24} />
            {onHide && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    onClick={onHide}
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Hide sidebar"
                    className="size-9 rounded-lg text-quill-muted hover:bg-quill-surface hover:text-quill-text"
                  >
                    <ViewColumnsIcon className="h-4.5 w-4.5" aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Hide sidebar</TooltipContent>
              </Tooltip>
            )}
            {onClose && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    onClick={onClose}
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Close sidebar"
                    className="size-8 rounded-lg text-quill-muted hover:bg-quill-surface-2 hover:text-quill-text md:hidden"
                  >
                    <XMarkIcon className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Close sidebar</TooltipContent>
              </Tooltip>
            )}
          </div>

          <div className="mt-3 flex gap-2">
            <Button
              onClick={() => navigateTo("/agent")}
              type="button"
              variant="outline"
              className="h-10 flex-1 gap-2 rounded-xl border-quill-border-2 bg-quill-surface text-sm font-semibold text-quill-text hover:bg-quill-bg"
            >
              <PlusIcon className="h-4 w-4" aria-hidden="true" />
              New chat
            </Button>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  onClick={() => {
                    setSearchOpen((open) => !open);
                    setSearchQuery("");
                  }}
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Search chats"
                  aria-expanded={searchOpen}
                  className="size-10 rounded-xl border-quill-border-2 bg-quill-surface text-quill-muted hover:bg-quill-bg hover:text-quill-text"
                >
                  <MagnifyingGlassIcon className="h-4 w-4" aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">Search chats</TooltipContent>
            </Tooltip>
          </div>
          {searchOpen && (
            <Input
              autoFocus
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                setSearchOpen(false);
                setSearchQuery("");
              }}
              placeholder="Search chats"
              aria-label="Search chats"
              className="mt-2 h-10 rounded-xl border-quill-border-2 bg-quill-surface text-sm"
            />
          )}

          <nav aria-label="Main" className="mt-3">
            <ul className="flex flex-col gap-0.5">
              {NAV_LINKS.map(({ label, href, icon: Icon }) => {
                const active = pathname === href;
                return (
                  <li key={href}>
                    <Link
                      href={href}
                      onClick={onClose}
                      aria-current={active ? "page" : undefined}
                      className={`${NAV_ROW_CLASS} ${active ? "bg-quill-border/60 font-semibold" : "font-medium hover:bg-quill-border/40"}`}
                    >
                      <Icon className="h-4.5 w-4.5 shrink-0" strokeWidth={active ? 2 : 1.6} aria-hidden="true" />
                      <span className="flex-1">{label}</span>
                      {href === "/approvals" && approvalWaiting && (
                        <span className="h-2 w-2 rounded-full bg-quill-accent">
                          <span className="sr-only">Waiting for you</span>
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
              <li>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      className={`${NAV_ROW_CLASS} h-auto justify-start font-medium hover:bg-quill-border/40`}
                    >
                      <EllipsisHorizontalIcon className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
                      More
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-56 border-quill-border bg-quill-surface">
                    {MORE_LINKS.map((item) => {
                      const Icon = item.icon;
                      return (
                        <DropdownMenuItem
                          key={item.id}
                          onClick={() => navigateTo(item.href)}
                          className="cursor-pointer gap-2.5 px-2.5 py-2 text-sm"
                        >
                          <Icon className="h-4 w-4 shrink-0 text-quill-muted" aria-hidden="true" />
                          {item.label}
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            </ul>
          </nav>
        </div>

        <div className="flex-1 px-3 py-3">
          <h2 className="px-2.5 pb-1.5 text-[13px] text-quill-muted">Chats</h2>
          <div className="flex flex-col gap-0.5 pb-3">
            {filteredChats.length === 0 &&
              (sessionStatus === "unauthenticated" ? (
                <div className="px-2 py-2">
                  <p className="text-xs leading-relaxed text-quill-muted">
                    Sign in to save and search conversation history.
                  </p>
                </div>
              ) : normalizedQuery ? (
                <p className="px-3 py-2 text-xs italic text-quill-muted">No chats match your search</p>
              ) : (
                <p className="px-3 py-2 text-xs italic text-quill-muted">No conversations yet</p>
              ))}

            {filteredChats.map((chat) => {
              const isPinned = pinned.includes(chat.id);
              const isOpen = isConversationOpen(window.location, chat.id);
              return (
                <div
                  key={chat.id}
                  className={`group relative flex items-center rounded-lg transition-colors ${isOpen ? "bg-quill-border/60" : "hover:bg-quill-border/40"}`}
                >
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => openChat(chat.id)}
                    aria-current={isOpen ? "page" : undefined}
                    className="flex h-9 min-w-0 flex-1 items-center justify-start gap-2 px-2.5 pr-11 text-left hover:bg-transparent md:pr-2.5"
                  >
                    {isPinned && <StarIconSolid className="h-3 w-3 shrink-0 text-quill-muted" aria-hidden="true" />}
                    <span className={`truncate text-[13px] text-quill-text ${isOpen ? "font-semibold" : "font-normal"}`}>
                      {chat.title}
                    </span>
                  </Button>

                  <div
                    className="absolute right-1 top-1/2 hidden -translate-y-1/2 items-center gap-0.5 rounded-md bg-quill-surface-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 md:flex"
                  >
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          onClick={(event) => {
                            event.stopPropagation();
                            togglePin(chat.id);
                          }}
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={isPinned ? "Unpin chat" : "Pin chat to top"}
                          className={`${sidebarHistoryActionClass} ${isPinned ? "text-quill-accent!" : ""}`}
                        >
                          {isPinned ? (
                            <StarIconSolid className="h-2.75 w-2.75" aria-hidden="true" />
                          ) : (
                            <StarIconOutline className="h-2.75 w-2.75" aria-hidden="true" />
                          )}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="left">{isPinned ? "Unpin" : "Pin to top"}</TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          onClick={(event) => {
                            event.stopPropagation();
                            const url = `${window.location.origin}/share/${chat.id}`;
                            navigator.clipboard
                              .writeText(url)
                              .then(() => {
                                setShareToast(chat.id);
                                setTimeout(() => setShareToast(null), 1500);
                              })
                              .catch(() => {
                                setShareToast(`error-${chat.id}`);
                                setTimeout(() => setShareToast(null), 1500);
                              });
                          }}
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={shareToast === chat.id ? "Share link copied" : "Copy share link"}
                          className={`${sidebarHistoryActionClass} ${shareToast === chat.id ? "bg-quill-glow-green-10 text-quill-green" : "text-quill-muted hover:bg-quill-border hover:text-quill-muted"}`}
                        >
                          <ShareIcon className="h-2.75 w-2.75" aria-hidden="true" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="left">
                        {shareToast === chat.id ? "Copied!" : "Copy share link"}
                      </TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          onClick={(event) => {
                            event.stopPropagation();
                            requestDeleteChat(chat);
                          }}
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={deletingChatId === chat.id}
                          aria-label="Delete chat"
                          className="h-7 w-7 rounded-md text-quill-muted transition-all hover:bg-quill-border hover:text-quill-accent-2 disabled:opacity-50"
                        >
                          <TrashIcon className="h-2.75 w-2.75" aria-hidden="true" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="left">Delete chat</TooltipContent>
                    </Tooltip>
                  </div>

                  <div className="absolute right-2 top-0.5 md:hidden">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          onClick={(event) => {
                            event.stopPropagation();
                            setOpenChatMenuId((prev) => (prev === chat.id ? null : chat.id));
                          }}
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label="More chat actions"
                          className="h-8 w-8 rounded-md text-quill-muted hover:bg-quill-border hover:text-quill-muted"
                        >
                          <EllipsisHorizontalIcon className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="left">More actions</TooltipContent>
                    </Tooltip>

                    {openChatMenuId === chat.id && (
                      <div className="absolute right-0 z-20 mt-1 w-36 rounded-lg border border-quill-border bg-quill-surface-2 p-1.5 shadow-xl">
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={(event) => {
                            event.stopPropagation();
                            togglePin(chat.id);
                            setOpenChatMenuId(null);
                          }}
                          className="h-auto w-full justify-start rounded-md px-2 py-1.5 text-left text-xs text-quill-muted hover:bg-quill-border"
                        >
                          {isPinned ? "Unpin" : "Pin to top"}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={(event) => {
                            event.stopPropagation();
                            const url = `${window.location.origin}/share/${chat.id}`;
                            navigator.clipboard
                              .writeText(url)
                              .then(() => {
                                setShareToast(chat.id);
                                setTimeout(() => setShareToast(null), 1500);
                              })
                              .catch(() => {
                                setShareToast(`error-${chat.id}`);
                                setTimeout(() => setShareToast(null), 1500);
                              });
                            setOpenChatMenuId(null);
                          }}
                          className="h-auto w-full justify-start rounded-md px-2 py-1.5 text-left text-xs text-quill-muted hover:bg-quill-border"
                        >
                          Copy share link
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={(event) => {
                            event.stopPropagation();
                            requestDeleteChat(chat);
                            setOpenChatMenuId(null);
                          }}
                          disabled={deletingChatId === chat.id}
                          className="h-auto w-full justify-start rounded-md px-2 py-1.5 text-left text-xs text-quill-accent-2 hover:bg-quill-border disabled:opacity-50"
                        >
                          Delete chat
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="shrink-0 px-3 pb-3 pt-2">
          {sessionStatus === "authenticated" ? (
            <Link
              href="/settings"
              onClick={onClose}
              aria-label="Settings"
              aria-current={pathname === "/settings" ? "page" : undefined}
              className={`flex items-center gap-3 rounded-xl px-2 py-2 ${pathname === "/settings" ? "bg-quill-border/60" : "hover:bg-quill-border/40"}`}
            >
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-quill-border text-[13px] font-bold uppercase text-quill-text"
                aria-hidden="true"
              >
                {accountName[0] ?? "N"}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold text-quill-text">{accountName}</span>
                {planLabel && (
                  <span className="block truncate text-xs text-quill-muted">
                    {planLabel === "Free" ? "Free plan" : planLabel}
                  </span>
                )}
              </span>
              <AdjustmentsHorizontalIcon className="h-4.5 w-4.5 shrink-0 text-quill-muted" aria-hidden="true" />
            </Link>
          ) : (
            // Without an account the settings live in this browser only.
            <Button
              type="button"
              variant="ghost"
              onClick={() => setSettingsOpen(true)}
              className={`${NAV_ROW_CLASS} h-auto justify-start font-medium hover:bg-quill-border/40`}
            >
              <AdjustmentsHorizontalIcon className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
              Settings
            </Button>
          )}
        </div>

        <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />

        {pendingDeleteChat && (
          <div className="fixed inset-0 z-70 flex items-center justify-center bg-black/60 p-4">
            <div className="w-full max-w-sm rounded-2xl border border-quill-border bg-quill-surface-2 p-4 shadow-2xl">
              <h3 className="text-sm font-semibold text-quill-text">Delete this chat?</h3>
              <p className="mt-2 text-xs leading-relaxed text-quill-muted">
                This action cannot be undone. The conversation will be removed from your history.
              </p>
              <p className="mt-2 line-clamp-2 text-xs text-quill-muted">{pendingDeleteChat.title}</p>

              <div className="mt-4 flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPendingDeleteChat(null)}
                  className="h-auto rounded-lg px-3 py-1.5 text-xs text-quill-muted hover:border-quill-border-2 hover:text-quill-text"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    void confirmDeleteChat();
                  }}
                  disabled={deletingChatId === pendingDeleteChat.id}
                  className="h-auto rounded-lg bg-quill-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-quill-accent-2 disabled:opacity-60"
                >
                  {deletingChatId === pendingDeleteChat.id ? "Deleting..." : "Delete"}
                </Button>
              </div>
            </div>
          </div>
        )}
      </aside>
    </TooltipProvider>
  );
}
