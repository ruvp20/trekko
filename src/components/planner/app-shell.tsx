import * as React from "react";
import { Avatar } from "@/components/avatar";
import { Button } from "@/components/button";
import { CommandPalette, type CommandItem } from "@/components/command-palette";
import { CompassIcon } from "@/components/icons/compass";
import { HomeIcon } from "@/components/icons/home";
import { MapPinIcon } from "@/components/icons/map-pin";
import { PlusIcon } from "@/components/icons/plus";
import { UserIcon } from "@/components/icons/user";
import { UsersIcon } from "@/components/icons/users";
import { WalletIcon } from "@/components/icons/wallet";
import { LiquidTabs } from "@/components/liquid-tabs";
import { PillSelect } from "@/components/pill-select";
import { ShareInviteDialog } from "@/components/planner/modals";
import { useTrips } from "@/context/trip-context";
import type { NavTab } from "@/types/trip";

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    trips,
    activeTrip,
    setActiveTripId,
    activeTab,
    setActiveTab,
    userName,
    setExpenseModalOpen,
    setTripModalOpen,
    setJoinModalOpen,
    currency,
    setCurrency,
    isOnline,
    pendingSyncCount,
    isSyncingQueue,
    isStandalonePWA,
  } = useTrips();

  const [shareOpen, setShareOpen] = React.useState(false);

  const navItems: {
    id: NavTab;
    label: string;
    icon: (active: boolean) => React.ReactNode;
  }[] = [
    {
      id: "home",
      label: "Home",
      icon: (active) => <HomeIcon size={17} active={active} />,
    },
    {
      id: "trips",
      label: "Trips",
      icon: (active) => <MapPinIcon size={17} active={active} />,
    },
    {
      id: "plan",
      label: "Plan",
      icon: (active) => <CompassIcon size={17} active={active} />,
    },
    {
      id: "expenses",
      label: "Expenses",
      icon: (active) => <WalletIcon size={17} active={active} />,
    },
    {
      id: "you",
      label: "You",
      icon: (active) => <UserIcon size={17} active={active} />,
    },
  ];

  const commandItems: CommandItem[] = React.useMemo(
    () => [
      {
        id: "cmd-new-trip",
        group: "Actions",
        label: "Create new trip",
        description: "Set dates, budget, and get a 6-digit code",
        icon: <MapPinIcon size={16} />,
        shortcut: ["N"],
        onSelect: () => setTripModalOpen(true),
      },
      {
        id: "cmd-join-trip",
        group: "Actions",
        label: "Join trip with 6-digit code",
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
              onSelect: () => setExpenseModalOpen(true),
            },
            {
              id: "cmd-share-code",
              group: "Actions",
              label: `Share 6-digit code (${activeTrip.joinCode})`,
              description: `Invite travelers to ${activeTrip.name}`,
              icon: <UsersIcon size={16} />,
              onSelect: () => setShareOpen(true),
            },
          ]
        : []),
      {
        id: "cmd-nav-home",
        group: "Go to",
        label: "Home overview",
        icon: <HomeIcon size={16} />,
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
      ...trips.map((t) => ({
        id: `cmd-trip-${t.id}`,
        group: "Switch trip",
        label: t.name,
        description: `${t.destination} · Code ${t.joinCode}`,
        icon: <CompassIcon size={16} />,
        onSelect: () => setActiveTripId(t.id),
      })),
      {
        id: "cmd-currency",
        group: "Preferences",
        label: `Currency (${currency})`,
        keywords: ["inr", "usd", "eur", "rupee", "dollar", "euro"],
        items: [
          { id: "cur-inr", label: "Indian Rupee (INR)", onSelect: () => setCurrency("INR") },
          { id: "cur-usd", label: "US Dollar (USD)", onSelect: () => setCurrency("USD") },
          { id: "cur-eur", label: "Euro (EUR)", onSelect: () => setCurrency("EUR") },
        ],
      },
    ],
    [
      activeTrip,
      currency,
      setActiveTab,
      setActiveTripId,
      setCurrency,
      setExpenseModalOpen,
      setJoinModalOpen,
      setTripModalOpen,
      trips,
    ]
  );

  return (
    <div className="min-h-dvh overflow-x-clip bg-background text-foreground pb-28 md:pb-12">
      <header className="sticky top-0 z-30 border-b border-border/80 bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setActiveTab("home")}
              className="font-heading text-[25px] font-bold tracking-[-0.04em] text-foreground transition-opacity hover:opacity-85 shrink-0 cursor-pointer"
            >
              trekko<span className="text-primary">.</span>
            </button>

            {activeTrip && (
              <>
                <div className="hidden sm:block h-5 w-px bg-border shrink-0" />
                <div className="shrink-0">
                  <PillSelect
                    label="Active trip"
                    size="sm"
                    value={activeTrip.id}
                    onValueChange={setActiveTripId}
                    options={trips.map((t) => ({
                      value: t.id,
                      label: t.name,
                      description: `${t.destination} · ${t.joinCode}`,
                    }))}
                    className="max-w-[165px] sm:max-w-[200px]"
                  />
                </div>
              </>
            )}
          </div>

          <div className="hidden md:flex items-center">
            <LiquidTabs
              label="Primary navigation"
              size="sm"
              value={activeTab}
              onValueChange={(v) => setActiveTab(v as NavTab)}
              tabs={navItems.map((item) => ({
                value: item.id,
                label: item.label,
                icon: item.icon(activeTab === item.id),
              }))}
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(!isOnline || pendingSyncCount > 0 || isSyncingQueue || isStandalonePWA) && (
              <span
                title={
                  !isOnline
                    ? `Offline mode (${pendingSyncCount} queued locally)`
                    : isSyncingQueue
                      ? `Sending ${pendingSyncCount} offline update(s) one by one`
                      : pendingSyncCount > 0
                        ? `${pendingSyncCount} pending upload(s)`
                        : "Running locally in offline-ready PWA mode"
                }
                className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/70 px-2.5 py-1 text-[11px] font-medium text-primary tabular-nums"
              >
                <span
                  className={`size-1.5 rounded-full ${
                    !isOnline
                      ? "bg-[#d9a14a]"
                      : isSyncingQueue
                        ? "bg-primary animate-pulse"
                        : "bg-[#1f7353]"
                  }`}
                />
                {!isOnline
                  ? pendingSyncCount > 0
                    ? `Offline · ${pendingSyncCount} queued`
                    : "Offline"
                  : isSyncingQueue
                    ? `Syncing (${pendingSyncCount} left)`
                    : pendingSyncCount > 0
                      ? `${pendingSyncCount} queued`
                      : "PWA Local"}
              </span>
            )}
            <div className="hidden xl:block">
              <CommandPalette
                items={commandItems}
                triggerLabel="Search…"
                placeholder="Jump to a trip, action, or code…"
              />
            </div>

            <div className="hidden md:flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                icon={<UsersIcon size={14} />}
                onClick={() => setJoinModalOpen(true)}
              >
                Join
              </Button>
              <Button
                variant="primary"
                size="sm"
                icon={<PlusIcon size={14} />}
                onClick={() =>
                  activeTrip ? setExpenseModalOpen(true) : setTripModalOpen(true)
                }
              >
                {activeTrip ? "Add expense" : "New trip"}
              </Button>
            </div>

            <button
              type="button"
              onClick={() => setActiveTab("you")}
              aria-label="Open profile and preferences"
              className="rounded-full transition-transform active:scale-95 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Avatar name={userName === "You" ? "Traveler" : userName} size="md" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl overflow-x-clip px-4 pt-5 sm:px-6 sm:pt-7">
        {children}
      </main>

      {/* Mobile bottom dock with LiquidTabs spring pill transition */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed inset-x-3 bottom-[max(12px,env(safe-area-inset-bottom))] z-30 mx-auto max-w-md"
      >
        <LiquidTabs
          layout="dock"
          block
          label="Mobile navigation"
          value={activeTab}
          onValueChange={(next) => {
            setActiveTab(next as NavTab);
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
          tabs={navItems.map((item) => ({
            value: item.id,
            label: item.label,
            icon: item.icon(activeTab === item.id),
          }))}
          className="bg-card/95 shadow-[0_12px_32px_rgba(6,64,43,0.16)] backdrop-blur-xl"
        />
      </nav>

      <ShareInviteDialog
        trip={activeTrip}
        open={shareOpen}
        onOpenChange={setShareOpen}
      />
    </div>
  );
}
