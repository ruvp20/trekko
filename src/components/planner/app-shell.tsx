import * as React from "react";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { CommandPalette, type CommandItem } from "@/components/command-palette";
import { QuickAddDialog } from "@/components/planner/quick-add-dialog";
import { Popover } from "@/components/popover";
import { Sidebar, SidebarTrigger } from "@/components/sidebar";
import { ThemeToggle } from "@/components/theme-toggle";
import { BellIcon } from "@/components/icons/bell";
import { CompassIcon } from "@/components/icons/compass";
import { ListIcon } from "@/components/icons/list";
import { LiveThemeIcon } from "@/components/icons/live-theme";
import { MapIcon } from "@/components/icons/map";
import { MoonIcon } from "@/components/icons/moon";
import { SettingsIcon } from "@/components/icons/settings";
import { MapPinIcon } from "@/components/icons/map-pin";
import { PlusIcon } from "@/components/icons/plus";
import { SunIcon } from "@/components/icons/sun";
import { UserIcon } from "@/components/icons/user";
import { UsersIcon } from "@/components/icons/users";
import { WalletIcon } from "@/components/icons/wallet";
import { ShareInviteDialog } from "@/components/planner/modals";
import { useTheme } from "@/lib/theme";
import { useTrips } from "@/context/trip-context";
import type { NavTab } from "@/types/trip";

const NAV_ITEMS = [
  { id: "home", label: "Groups", Icon: UsersIcon },
  { id: "people", label: "People", Icon: UserIcon },
  { id: "activity", label: "Activity", Icon: ListIcon },
  { id: "plan", label: "Plan", Icon: MapIcon },
  { id: "you", label: "Account", Icon: SettingsIcon },
] satisfies { id: NavTab; label: string; Icon: typeof UsersIcon }[];

const MOBILE_DESTINATIONS = [
  NAV_ITEMS[0],
  NAV_ITEMS[1],
  null,
  NAV_ITEMS[2],
  NAV_ITEMS[3],
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    trips,
    activeTrip,
    setActiveTripId,
    activeTab,
    setActiveTab,
    userName,
    openAddExpense,
    setTripModalOpen,
    setJoinModalOpen,
    currency,
    setCurrency,
    isOnline,
    pendingSyncCount,
    isSyncingQueue,
    isStandalonePWA,
    markNotificationsRead,
  } = useTrips();

  const [quickAddOpen, setQuickAddOpen] = React.useState(false);
  const quickAddOpener = React.useRef<HTMLButtonElement>(null);
  function openQuickAdd(event: React.MouseEvent<HTMLButtonElement>) {
    quickAddOpener.current = event.currentTarget;
    setQuickAddOpen(true);
  }
  const [shareOpen, setShareOpen] = React.useState(false);
  const { theme, resolvedTheme, isDark, setTheme } = useTheme();

  const commandItems: CommandItem[] = React.useMemo(
    () => [
      {
        id: "cmd-new-trip",
        group: "Actions",
        label: "Create new trip",
        description: "Set dates, budget, and get a 6-character code",
        icon: <MapPinIcon size={16} />,
        shortcut: ["N"],
        onSelect: () => setTripModalOpen(true),
      },
      {
        id: "cmd-join-trip",
        group: "Actions",
        label: "Join trip with 6-character code",
        description: "Enter a friend's invite code",
        icon: <UsersIcon size={16} />,
        shortcut: ["J"],
        onSelect: () => setJoinModalOpen(true),
      },
      ...(activeTrip
        ? [
            {
              id: "cmd-add-expense",
              group: "Actions",
              label: "Add an expense",
              description: `Log spending for ${activeTrip.name}`,
              icon: <PlusIcon size={16} />,
              shortcut: ["E"],
              onSelect: () => openAddExpense(),
            },
            {
              id: "cmd-share-code",
              group: "Actions",
              label: `Share 6-character code (${activeTrip.joinCode})`,
              description: `Invite travelers to ${activeTrip.name}`,
              icon: <UsersIcon size={16} />,
              onSelect: () => setShareOpen(true),
            },
          ]
        : []),
      {
        id: "cmd-nav-home",
        group: "Go to",
        label: "Groups",
        icon: <UsersIcon size={16} />,
        onSelect: () => setActiveTab("home"),
      },
      {
        id: "cmd-nav-trips",
        group: "Go to",
        label: "Trips & invite codes",
        icon: <MapPinIcon size={16} />,
        onSelect: () => setActiveTab("trips"),
      },
      {
        id: "cmd-nav-plan",
        group: "Go to",
        label: "Itinerary & packing",
        icon: <CompassIcon size={16} />,
        onSelect: () => setActiveTab("plan"),
      },
      {
        id: "cmd-nav-expenses",
        group: "Go to",
        label: "Expenses & settle up",
        icon: <WalletIcon size={16} />,
        onSelect: () => setActiveTab("expenses"),
      },
      ...NAV_ITEMS.filter(
        ({ id }) => id === "people" || id === "activity" || id === "you"
      ).map(({ id, label, Icon }) => ({
        id: `cmd-nav-${id}`,
        group: "Go to",
        label,
        icon: <Icon size={16} />,
        onSelect: () => setActiveTab(id),
      })),
      ...trips.map((t) => ({
        id: `cmd-trip-${t.id}`,
        group: "Switch trip",
        label: t.name,
        description: `${t.destination} · Code ${t.joinCode}`,
        icon: <CompassIcon size={16} />,
        onSelect: () => {
          setActiveTripId(t.id);
          setActiveTab("expenses");
        },
      })),
      {
        id: "cmd-theme",
        group: "Preferences",
        label: `Theme (${
          theme === "system"
            ? `System · ${resolvedTheme === "dark" ? "Dark" : "Light"}`
            : theme === "dark"
              ? "Dark"
              : "Light"
        })`,
        icon: <LiveThemeIcon size={16} active={isDark} />,
        keywords: ["theme", "dark", "light", "system", "appearance", "mode"],
        items: [
          {
            id: "theme-light",
            label: "Light",
            description: theme === "light" ? "Active" : undefined,
            icon: <SunIcon size={16} />,
            onSelect: () => setTheme("light"),
          },
          {
            id: "theme-dark",
            label: "Dark",
            description: theme === "dark" ? "Active" : undefined,
            icon: <MoonIcon size={16} />,
            onSelect: () => setTheme("dark"),
          },
          {
            id: "theme-system",
            label: "System",
            description:
              theme === "system"
                ? `Active (${resolvedTheme === "dark" ? "Dark" : "Light"})`
                : "Match device appearance",
            icon: <LiveThemeIcon size={16} active={isDark} />,
            onSelect: () => setTheme("system"),
          },
        ],
      },
      {
        id: "cmd-currency",
        group: "Preferences",
        label: `Currency (${currency})`,
        keywords: ["inr", "usd", "eur", "rupee", "dollar", "euro"],
        items: [
          {
            id: "cur-inr",
            label: "Indian Rupee (INR)",
            onSelect: () => setCurrency("INR"),
          },
          {
            id: "cur-usd",
            label: "US Dollar (USD)",
            onSelect: () => setCurrency("USD"),
          },
          {
            id: "cur-eur",
            label: "Euro (EUR)",
            onSelect: () => setCurrency("EUR"),
          },
        ],
      },
    ],
    [
      activeTrip,
      currency,
      isDark,
      resolvedTheme,
      setActiveTab,
      setActiveTripId,
      setCurrency,
      setTheme,
      openAddExpense,
      setJoinModalOpen,
      setTripModalOpen,
      theme,
      trips,
    ]
  );

  const currentNav =
    activeTab === "expenses" || activeTab === "trips" ? "home" : activeTab;
  const currentLabel =
    activeTab === "expenses"
      ? (activeTrip?.name ?? "Expenses")
      : activeTab === "trips"
        ? "Manage trips"
        : NAV_ITEMS.find(({ id }) => id === currentNav)?.label;
  const navigate = (id: NavTab) => {
    setActiveTab(id);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  const navItems = NAV_ITEMS.map(({ id, label, Icon }) => ({
    id,
    label,
    icon: Icon,
  }));
  const navigateItem = (value: string) => {
    const item = NAV_ITEMS.find(({ id }) => id === value);
    if (item) navigate(item.id);
  };

  const brand = (
    <>
      <span className="trekko-brand-mark">
        <CompassIcon size={20} />
      </span>
      <span className="trekko-brand-name">
        trekko<span>.</span>
      </span>
    </>
  );

  return (
    <div className="trekko-shell">
      <a className="trekko-skip" href="#main-content">
        Skip to content
      </a>
      <Sidebar
        className="trekko-hairline-sidebar min-h-dvh"
        label="Primary navigation"
        defaultWidth={224}
        drawerBelow={0}
        resizable={false}
        shortcut={false}
        value={currentNav}
        onValueChange={navigateItem}
        sections={[{ id: "workspace", items: navItems }]}
        brand={
          <button
            type="button"
            className="trekko-brand trekko-sidebar-brand"
            aria-label="Trekko groups"
            onClick={() => navigate("home")}
          >
            {brand}
          </button>
        }
        user={{ name: userName === "You" ? "Traveler" : userName }}
        userMenu={[
          {
            id: "profile",
            label: "Account settings",
            onSelect: () => navigate("you"),
          },
        ]}
      >
        <div className="trekko-workspace">
          <header className="trekko-topbar">
            <div className="trekko-topbar-inner">
              <div className="trekko-app-mark">
                <SidebarTrigger className="trekko-sidebar-trigger" />
                <div className="trekko-breadcrumb">
                  {currentNav === "home" && activeTab !== "home" && (
                    <>
                      <Button variant="link" onClick={() => navigate("home")}>
                        Groups
                      </Button>
                      <span aria-hidden="true">/</span>
                    </>
                  )}
                  <span>{currentLabel}</span>
                </div>
              </div>
              <div className="trekko-tools">
                {(!isOnline ||
                  pendingSyncCount > 0 ||
                  isSyncingQueue ||
                  isStandalonePWA) && (
                  <span className="trekko-sync-label" role="status">
                    {!isOnline
                      ? "Offline"
                      : isSyncingQueue
                        ? "Syncing"
                        : pendingSyncCount > 0
                          ? `${pendingSyncCount} queued`
                          : "On device"}
                  </span>
                )}
                <CommandPalette
                  items={commandItems}
                  triggerLabel="Search"
                  placeholder="Find a group, page, or action"
                  className="trekko-search-trigger"
                />
                <div className="trekko-header-controls">
                  <ThemeToggle className="trekko-header-theme" />
                  {(() => {
                    const selfId =
                      activeTrip?.members.find((m) => m.isSelf)?.id ??
                      activeTrip?.members[0]?.id ??
                      "usr-self";
                    const notifs = (activeTrip?.notifications ?? []).filter(
                      (n) =>
                        !n.recipientIds ||
                        n.recipientIds.length === 0 ||
                        n.recipientIds.includes(selfId)
                    );
                    const isUnread = (n: (typeof notifs)[number]) =>
                      !n.read && !(n.readByIds ?? []).includes(selfId);
                    const unreadCount = notifs.filter(isUnread).length;
                    return (
                      <Popover
                        label="Notifications"
                        align="end"
                        width={310}
                        trigger={
                          <button
                            type="button"
                            aria-label="Notifications"
                            className="trekko-header-notifications relative grid size-9 cursor-pointer place-items-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-secondary/50"
                          >
                            <BellIcon size={16} />
                            {unreadCount > 0 && (
                              <span className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[9.5px] font-bold text-primary-foreground tabular-nums">
                                {unreadCount > 9 ? "9+" : unreadCount}
                              </span>
                            )}
                          </button>
                        }
                      >
                        {({ close }) => (
                          <div className="flex flex-col gap-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-heading text-[15px] font-bold">
                                Notifications
                              </span>
                              {unreadCount > 0 && (
                                <button
                                  type="button"
                                  onClick={markNotificationsRead}
                                  className="cursor-pointer text-[11px] font-semibold text-primary hover:underline"
                                >
                                  Mark all read
                                </button>
                              )}
                            </div>
                            {notifs.length === 0 ? (
                              <p className="py-4 text-center text-[12px] text-muted-foreground">
                                No financial notifications yet.
                              </p>
                            ) : (
                              <div className="flex max-h-72 flex-col gap-2 overflow-y-auto pr-0.5">
                                {notifs.slice(0, 12).map((n) => (
                                  <button
                                    key={n.id}
                                    type="button"
                                    onClick={() => {
                                      markNotificationsRead();
                                      setActiveTab("expenses");
                                      close();
                                    }}
                                    className="cursor-pointer rounded-xl border border-border bg-background/70 p-2.5 text-left transition-colors hover:bg-secondary/35"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="truncate text-[12px] font-semibold text-foreground">
                                        {n.title}
                                      </span>
                                      {isUnread(n) && (
                                        <Badge tone="primary" size="sm">
                                          New
                                        </Badge>
                                      )}
                                    </div>
                                    <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                                      {n.body}
                                    </p>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </Popover>
                    );
                  })()}
                  <button
                    type="button"
                    aria-label="Account settings"
                    aria-current={currentNav === "you" ? "page" : undefined}
                    className="trekko-header-settings grid size-9 cursor-pointer place-items-center rounded-full border border-border bg-card text-foreground hover:bg-secondary/50"
                    onClick={() => navigate("you")}
                  >
                    <SettingsIcon size={17} active={currentNav === "you"} />
                  </button>
                </div>

                <Button
                  variant="primary"
                  size="md"
                  className="trekko-desktop-add"
                  icon={<PlusIcon size={16} />}
                  onClick={openQuickAdd}
                >
                  Quick add
                </Button>
              </div>
            </div>
          </header>
          <main id="main-content" className="trekko-main" tabIndex={-1}>
            <div id="workspace-view" role="region" aria-label={currentLabel}>
              {children}
            </div>
          </main>
        </div>
      </Sidebar>
      <nav
        aria-label="Mobile navigation"
        className="trekko-mobile-nav"
        style={
          {
            "--dock-slot": Math.max(
              0,
              MOBILE_DESTINATIONS.findIndex((item) => item?.id === currentNav)
            ),
          } as React.CSSProperties
        }
        data-selected={currentNav !== "you"}
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
            return;
          const buttons = [...event.currentTarget.querySelectorAll("button")];
          const current = buttons.indexOf(event.target as HTMLButtonElement);
          if (current < 0) return;
          event.preventDefault();
          const offset = event.key === "ArrowLeft" ? -1 : 1;
          const index =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? buttons.length - 1
                : (current + offset + buttons.length) % buttons.length;
          const next = buttons[index];
          next.focus();
          if (next.classList.contains("trekko-dock-tab")) next.click();
        }}
      >
        <span className="trekko-dock-pill" aria-hidden="true" />
        <div className="trekko-dock-ink" aria-hidden="true">
          {MOBILE_DESTINATIONS.map((item) => {
            if (!item) return <span key="add-space" />;
            const { id, label, Icon } = item;
            return (
              <span className="trekko-dock-tab" key={id}>
                <Icon active={currentNav === id} size={20} />
                <span>{label}</span>
              </span>
            );
          })}
        </div>
        {MOBILE_DESTINATIONS.map((item) => {
          if (!item)
            return (
              <Button
                key="add"
                variant="primary"
                size="icon"
                title="Quick add"
                aria-label="Quick add"
                aria-haspopup="dialog"
                aria-expanded={quickAddOpen}
                className="trekko-mobile-add"
                icon={<PlusIcon size={22} />}
                onClick={openQuickAdd}
              />
            );
          const { id, label, Icon } = item;
          const selected = currentNav === id;
          return (
            <button
              key={id}
              type="button"
              className="trekko-dock-tab"
              aria-current={selected ? "page" : undefined}
              onClick={() => navigate(id)}
            >
              <Icon active={selected} size={20} />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>
      <QuickAddDialog
        open={quickAddOpen}
        onOpenChange={setQuickAddOpen}
        opener={quickAddOpener}
      />
      <ShareInviteDialog
        trip={activeTrip}
        open={shareOpen}
        onOpenChange={setShareOpen}
      />
    </div>
  );
}
