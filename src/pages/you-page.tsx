import { PageHeader } from "@/components/page-header";
import * as React from "react";
import { Cloud, RefreshCw } from "lucide-react";
import { Dialog } from "@/components/dialog";
import { Avatar } from "@/components/avatar";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { GlobeIcon } from "@/components/icons/globe";
import { LiveThemeIcon } from "@/components/icons/live-theme";
import { MoonIcon } from "@/components/icons/moon";
import { SparklesIcon } from "@/components/icons/sparkles";
import { SunIcon } from "@/components/icons/sun";
import { TrashIcon } from "@/components/icons/trash";
import { UsersIcon } from "@/components/icons/users";
import { InlineEdit } from "@/components/inline-edit";
import { NumberRoll } from "@/components/number-roll";
import { SegmentedControl } from "@/components/segmented-control";
import { Select } from "@/components/select";
import { CURRENCIES } from "@/data/constants";
import { formatMoney } from "@/lib/trip-math";
import { APPEARANCE_ACCENTS, useAppearanceAccent } from "@/lib/appearance-accent";
import { useTheme, type ThemePreference } from "@/lib/theme";
import { useTrips } from "@/context/trip-context";
import type { CurrencyCode } from "@/types/trip";

export function YouPage() {
  const {
    trips,
    userName,
    setUserName,
    currency,
    setCurrency,
    setJoinModalOpen,
    clearAllTrips,
    canInstallPWA,
    isStandalonePWA,
    promptInstallPWA,
    cloudDbStatus,
    lastCloudSyncAt,
    syncCloudTrips,
    authSession,
    setLoginModalOpen,
    logoutToLanding,
    isOnline,
    pendingSyncCount,
    isSyncingQueue,
  } = useTrips();
  const { theme, resolvedTheme, isDark, setTheme } = useTheme();

  const [accent, setAccent] = useAppearanceAccent();
  const [confirmClear, setConfirmClear] = React.useState(false);
  const totalDays = React.useMemo(
    () => trips.reduce((acc, t) => acc + t.days.length, 0),
    [trips]
  );

  const totalBudgetINR = React.useMemo(
    () => trips.reduce((acc, t) => acc + t.budgetINR, 0),
    [trips]
  );

  return (
    <div className="trekko-page account">
      <PageHeader
        title="Account"
        condense={false}
        className="trekko-hairline-heading"
      />

      <section className="account-layout">
        <div className="grid min-w-0 gap-4">
          <div className="desk-card account-profile">
            <div className="flex items-center gap-3">
              <Avatar
                name={userName === "You" ? "Traveler" : userName}
                size="lg"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="min-w-0 font-heading text-[20px] font-bold">
                    <InlineEdit
                      label="Your name"
                      wrap
                      value={userName}
                      onSave={(next) => setUserName(next)}
                    />
                  </h2>
                  <Badge tone="primary" size="sm">
                    {isStandalonePWA
                      ? "On device"
                      : authSession?.mode === "account"
                        ? `@${authSession.username}`
                        : "Local"}
                  </Badge>
                </div>
                <p className="text-[12.5px] text-muted-foreground">
                  Select your name to edit it.
                </p>
              </div>
              {authSession?.mode === "account" && !isStandalonePWA ? (
                <Button variant="ghost" size="sm" onClick={logoutToLanding}>
                  Log out
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setLoginModalOpen(true)}
                >
                  {authSession?.mode === "account" ? "Switch user" : "Sign in"}
                </Button>
              )}
            </div>

            <div className="mt-5 grid grid-cols-[1fr_1.2fr_1.5fr] gap-2 border-t border-border pt-4">
              <div>
                <div className="text-[11px] text-muted-foreground">Trips</div>
                <div className="mt-0.5 font-heading text-[22px] font-bold tabular-nums">
                  <NumberRoll value={trips.length} />
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  Planned days
                </div>
                <div className="mt-0.5 font-heading text-[22px] font-bold tabular-nums">
                  <NumberRoll value={totalDays} />
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  Total budget
                </div>
                <div className="mt-0.5 font-heading text-[20px] font-bold wrap-anywhere tabular-nums">
                  {formatMoney(totalBudgetINR, currency)}
                </div>
              </div>
            </div>
          </div>

          <div className="desk-card preferences grid gap-4">
            <h3 className="font-heading text-[18px] font-bold">Preferences</h3>

            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
                  <LiveThemeIcon size={16} active={isDark} />
                </span>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold">Theme</div>
                  <div className="text-[11.5px] text-muted-foreground">
                    {theme === "system"
                      ? `Matches device (${resolvedTheme})`
                      : theme === "dark"
                        ? "Always dark"
                        : "Always light"}
                  </div>
                </div>
              </div>
              <SegmentedControl
                label="Theme"
                size="sm"
                value={theme}
                onValueChange={(v) => setTheme(v as ThemePreference)}
                options={[
                  { value: "system", label: "System" },
                  {
                    value: "light",
                    label: "Light",
                    icon: <SunIcon size={14} />,
                  },
                  {
                    value: "dark",
                    label: "Dark",
                    icon: <MoonIcon size={14} />,
                  },
                ]}
              />
            </div>

            <div className="grid gap-2 border-b border-border py-1 pb-4">
              <span className="text-[13.5px] font-semibold">Accent color</span>
              <SegmentedControl
                label="Accent color"
                size="sm"
                value={accent}
                onValueChange={setAccent}
                options={APPEARANCE_ACCENTS.map(({ value, label, color }) => ({
                  value,
                  label,
                  icon: <span aria-hidden="true" className="size-2.5 rounded-full" style={{ backgroundColor: color }} />,
                }))}
              />
            </div>
            <div className="flex items-center justify-between gap-4 border-b border-border pb-4">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
                  <GlobeIcon size={16} />
                </span>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold">
                    Default currency
                  </div>
                  <div className="text-[11.5px] text-muted-foreground">
                    Used for expenses and balances
                  </div>
                </div>
              </div>
              <div className="w-32 shrink-0">
                <Select
                  label="Default currency"
                  mobileDrawer={false}
                  hideLabel
                  size="sm"
                  value={currency}
                  onValueChange={(v) => setCurrency(v as CurrencyCode)}
                  options={Object.values(CURRENCIES).map((c) => ({
                    value: c.code,
                    label: `${c.code} (${c.symbol})`,
                    description: c.label,
                  }))}
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
                  <UsersIcon size={16} />
                </span>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold">Join a trip</div>
                  <div className="text-[11.5px] text-muted-foreground">
                    Use a six-character code
                  </div>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setJoinModalOpen(true)}
              >
                Enter code
              </Button>
            </div>
          </div>
        </div>

        <div className="grid min-w-0 gap-4">
          <div className="desk-card flex flex-col gap-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-heading text-[18px] font-bold">
                  Offline access
                </h3>
                <p className="mt-1 text-[12.5px] text-muted-foreground">
                  {isStandalonePWA
                    ? "Trekko is installed on this device."
                    : "Trips are saved on this device for offline use."}
                </p>
              </div>
              <Badge tone="success" size="sm" dot>
                {isStandalonePWA ? "Installed" : "Local"}
              </Badge>
            </div>

            {canInstallPWA && !isStandalonePWA && (
              <Button
                variant="primary"
                size="md"
                icon={<SparklesIcon size={14} />}
                onClick={() => void promptInstallPWA()}
              >
                Install trekko app
              </Button>
            )}
          </div>

          <div className="desk-card flex flex-col gap-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
                  <Cloud size={16} />
                </span>
                <div>
                  <h3 className="font-heading text-[18px] font-bold">
                    Cloud sync
                  </h3>
                  <p className="mt-1 text-[12.5px] text-muted-foreground">
                    {pendingSyncCount > 0
                      ? `${pendingSyncCount} update${pendingSyncCount === 1 ? "" : "s"} ${isSyncingQueue ? "syncing…" : "waiting to sync."}`
                      : authSession?.mode !== "account"
                        ? "Your trips are saved on this device. Sign in to sync across devices."
                        : !isOnline
                          ? "Changes will sync when you reconnect."
                          : !cloudDbStatus.available
                            ? "Sync is unavailable. Your changes are saved locally."
                            : lastCloudSyncAt
                              ? `Last synced at ${new Date(lastCloudSyncAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`
                              : "Changes sync automatically."}
                  </p>
                </div>
              </div>
              <Badge tone={isOnline ? "neutral" : "warning"} size="sm" dot>
                {!isOnline
                  ? "Offline"
                  : authSession?.mode !== "account"
                    ? "Local"
                    : isSyncingQueue
                      ? "Syncing"
                      : cloudDbStatus.available
                        ? "Online"
                        : "Unavailable"}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                icon={<RefreshCw size={13} />}
                onClick={() =>
                  authSession?.mode === "account"
                    ? void syncCloudTrips()
                    : setLoginModalOpen(true)
                }
                disabled={isSyncingQueue}
              >
                {authSession?.mode === "account"
                  ? "Sync now"
                  : "Sign in to sync"}
              </Button>
            </div>
          </div>
          <div className="desk-card grid gap-3">
            <h3>On this device</h3>
            <a
              className="device-link"
              href="?preview=landing"
              target="_blank"
              rel="noopener noreferrer"
            >
              Preview landing page <span aria-hidden>↗</span>
            </a>
            <Button
              className="w-fit"
              variant="outline"
              size="sm"
              disabled={trips.length === 0}
              icon={<TrashIcon size={14} />}
              onClick={() => setConfirmClear(true)}
            >
              Clear local cache
            </Button>
          </div>
        </div>
        <Dialog
          open={confirmClear}
          onOpenChange={setConfirmClear}
          size="sm"
          title="Clear local trips?"
          description="This removes trips and pending changes from this browser. Trips saved only here will be lost. Synced copies stay in your account."
          footer={({ close }) => (
            <>
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  close();
                  clearAllTrips();
                }}
              >
                Clear local cache
              </Button>
            </>
          )}
        />
      </section>
    </div>
  );
}
