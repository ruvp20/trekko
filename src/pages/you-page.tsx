import { PageHeader } from "@/components/page-header";
import * as React from "react";
import { Cloud, RefreshCw } from "lucide-react";
import { ActionButton } from "@/components/action-button";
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

  const totalDays = React.useMemo(
    () => trips.reduce((acc, t) => acc + t.days.length, 0),
    [trips]
  );

  const totalBudgetINR = React.useMemo(
    () => trips.reduce((acc, t) => acc + t.budgetINR, 0),
    [trips]
  );

  return (
    <div className="flex flex-col gap-7">
      <PageHeader
        title="Your space"
        description="Traveler profile, currency settings, and offline app status."
        condense={false}
        className="trekko-hairline-heading"
      />

      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="flex flex-col gap-4 lg:col-span-6">
          <div
            className="trekko-stagger rounded-2xl border border-border bg-card p-5"
            style={{ "--stagger": 1 } as React.CSSProperties}
          >
            <div className="flex items-center gap-4">
              <Avatar
                name={userName === "You" ? "Traveler" : userName}
                size="lg"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-heading text-[20px] font-bold">
                    <InlineEdit
                      label="Your name"
                      value={userName}
                      onSave={(next) => setUserName(next)}
                    />
                  </h2>
                  <Badge tone="primary" size="sm">
                    {isStandalonePWA
                      ? "PWA Local"
                      : authSession?.mode === "account"
                        ? `@${authSession.username}`
                        : "trekko"}
                  </Badge>
                </div>
                <p className="text-[12.5px] text-muted-foreground">
                  Click your name to update how it appears in trip splits.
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
                  {authSession?.mode === "account" ? "Switch user" : "Login"}
                </Button>
              )}
            </div>

            <div className="mt-5 grid grid-cols-3 gap-2.5 border-t border-border pt-4">
              <div>
                <div className="text-[11px] text-muted-foreground">Trips</div>
                <div className="mt-0.5 font-heading text-[22px] font-bold tabular-nums">
                  <NumberRoll value={trips.length} />
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">Planned days</div>
                <div className="mt-0.5 font-heading text-[22px] font-bold tabular-nums">
                  <NumberRoll value={totalDays} />
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">Budgets</div>
                <div className="mt-0.5 font-heading text-[18px] font-bold tabular-nums truncate">
                  {formatMoney(totalBudgetINR, currency)}
                </div>
              </div>
            </div>
          </div>

          <div
            className="trekko-stagger rounded-2xl border border-border bg-card p-5 flex flex-col gap-5"
            style={{ "--stagger": 2 } as React.CSSProperties}
          >
            <h3 className="font-heading text-[18px] font-bold">Preferences</h3>

            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
              <div className="flex items-center gap-3 min-w-0">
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
                  { value: "light", label: "Light", icon: <SunIcon size={14} /> },
                  { value: "dark", label: "Dark", icon: <MoonIcon size={14} /> },
                ]}
              />
            </div>

            <div className="flex items-center justify-between gap-4 border-b border-border pb-4">
              <div className="flex items-center gap-3 min-w-0">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
                  <GlobeIcon size={16} />
                </span>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold">Default currency</div>
                  <div className="text-[11.5px] text-muted-foreground">
                    Charts, splits &amp; inputs
                  </div>
                </div>
              </div>
              <div className="w-32 shrink-0">
                <Select
                  label="Default currency"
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
              <div className="flex items-center gap-3 min-w-0">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
                  <UsersIcon size={16} />
                </span>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold">Join via 6-character code</div>
                  <div className="text-[11.5px] text-muted-foreground">
                    Enter an organizer’s invite code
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

        <div className="flex flex-col gap-4 lg:col-span-6">
          <div
            className="trekko-stagger rounded-2xl border border-border bg-card p-5 flex flex-col gap-4"
            style={{ "--stagger": 2 } as React.CSSProperties}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-heading text-[18px] font-bold">
                  Install &amp; Offline PWA
                </h3>
                <p className="mt-1 text-[12.5px] text-muted-foreground">
                  {isStandalonePWA
                    ? "Running as an installed standalone app with offline caching."
                    : "trekko works offline and can be installed to your home screen or desktop."}
                </p>
              </div>
              <Badge tone="success" size="sm" dot>
                {isStandalonePWA ? "Installed" : "PWA Ready"}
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

          <div
            className="trekko-stagger rounded-2xl border border-border bg-card p-5 flex flex-col gap-4"
            style={{ "--stagger": 3 } as React.CSSProperties}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
                  <Cloud size={16} />
                </span>
                <div>
                  <h3 className="font-heading text-[18px] font-bold">
                    Cloud Sync (Cloudflare D1)
                  </h3>
                  <p className="mt-1 text-[12.5px] text-muted-foreground">
                    {pendingSyncCount > 0
                      ? !isOnline
                        ? `Offline: ${pendingSyncCount} change${pendingSyncCount === 1 ? "" : "s"} queued — will send one by one when internet arrives.`
                        : isSyncingQueue
                          ? `Sending ${pendingSyncCount} queued update(s) to Cloudflare D1 one by one…`
                          : `${pendingSyncCount} change(s) ready to sync to D1.`
                      : cloudDbStatus.available && isOnline
                        ? `Workspace${authSession?.username ? ` (@${authSession.username})` : ""} syncs automatically across devices${lastCloudSyncAt ? ` · Last synced ${new Date(lastCloudSyncAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}.`
                        : "Offline mode active — your trips stay cached locally and sync when connected."}
                  </p>
                </div>
              </div>
              <Badge
                tone={
                  !isOnline
                    ? "warning"
                    : cloudDbStatus.available
                      ? "success"
                      : "primary"
                }
                size="sm"
                dot
              >
                {!isOnline
                  ? "Offline queue"
                  : cloudDbStatus.available
                    ? "Cloud synced"
                    : "Local cache"}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                icon={<RefreshCw size={13} />}
                onClick={() => void syncCloudTrips()}
              >
                Sync now ({cloudDbStatus.database ?? "trekko-db"})
              </Button>
            </div>
          </div>

          <div
            className="trekko-stagger rounded-2xl border border-border bg-card p-5 flex items-center justify-between gap-4"
            style={{ "--stagger": 4 } as React.CSSProperties}
          >
            <div>
              <h3 className="font-heading text-[17px] font-bold">Offline cache</h3>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                Clear cached trips stored in this browser (cloud trips remain safe in D1).
              </p>
            </div>
            <ActionButton
              variant="outline"
              size="sm"
              disabled={trips.length === 0}
              icon={<TrashIcon size={13} />}
              labels={{
                idle: "Clear local cache",
                pending: "Clearing…",
                success: "Cleared",
              }}
              action={async () => {
                await new Promise((r) => setTimeout(r, 250));
                clearAllTrips();
              }}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
