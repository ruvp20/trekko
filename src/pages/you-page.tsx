import * as React from "react";
import { ActionButton } from "@/components/action-button";
import { Avatar } from "@/components/avatar";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { GlobeIcon } from "@/components/icons/globe";
import { LuggageIcon } from "@/components/icons/luggage";
import { SparklesIcon } from "@/components/icons/sparkles";
import { TrashIcon } from "@/components/icons/trash";
import { UsersIcon } from "@/components/icons/users";
import { InlineEdit } from "@/components/inline-edit";
import { NumberRoll } from "@/components/number-roll";
import { Select } from "@/components/select";
import { CURRENCIES } from "@/data/constants";
import { isDirectoryPickerSupported } from "@/lib/device-storage";
import { formatMoney } from "@/lib/trip-math";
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
    localFolderInfo,
    connectLocalFolder,
    reconnectLocalFolder,
    disconnectLocalFolder,
    exportBackupJson,
    importBackupJson,
    cloudDbStatus,
    syncCloudTrips,
    authSession,
    setLoginModalOpen,
    logoutToLanding,
    isOnline,
    pendingSyncCount,
    isSyncingQueue,
  } = useTrips();

  const importRef = React.useRef<HTMLInputElement>(null);
  const pickerSupported = isDirectoryPickerSupported();

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) await importBackupJson(file);
  };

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
      <div>
        <h1 className="font-heading text-[30px] font-bold tracking-[-0.02em]">
          Your space
        </h1>
        <p className="mt-1 text-[13.5px] text-muted-foreground">
          Traveler profile, currency settings, and offline app status.
        </p>
      </div>

      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="flex flex-col gap-4 lg:col-span-6">
          <div className="rounded-2xl border border-border bg-card p-5">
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

          <div className="rounded-2xl border border-border bg-card p-5 flex flex-col gap-5">
            <h3 className="font-heading text-[18px] font-bold">Preferences</h3>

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
                  <div className="text-[13.5px] font-semibold">Join via 6-digit code</div>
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
          <div className="rounded-2xl border border-border bg-card p-5 flex flex-col gap-4">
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

          <div className="rounded-2xl border border-border bg-card p-5 flex flex-col gap-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
                  <LuggageIcon size={16} />
                </span>
                <div>
                  <h3 className="font-heading text-[18px] font-bold">
                    Device storage (trekko folder)
                  </h3>
                  <p className="mt-1 text-[12.5px] text-muted-foreground">
                    {pendingSyncCount > 0
                      ? !isOnline
                        ? `Offline: ${pendingSyncCount} change${pendingSyncCount === 1 ? "" : "s"} queued — will send one by one when internet arrives.`
                        : isSyncingQueue
                          ? `Sending ${pendingSyncCount} queued update(s) to Cloudflare D1 one by one…`
                          : `${pendingSyncCount} change(s) ready to sync to D1.`
                      : localFolderInfo.status === "connected"
                        ? `Syncing trips, plans, and cover photos into "${localFolderInfo.folderName ?? "trekko"}/" on your device.`
                        : localFolderInfo.status === "needs-permission"
                          ? `Permission needed to resume auto-saving to "${localFolderInfo.folderName ?? "trekko"}/".`
                          : pickerSupported
                            ? "Pick a location on your device to save a real trekko/ folder with trekko-workspace.json, per-trip files, and covers/."
                            : "Automatically stores data inside the browser's private on-device trekko storage (OPFS + IndexedDB). Export JSON backups anytime."}
                  </p>
                </div>
              </div>
              <Badge
                tone={
                  localFolderInfo.status === "connected"
                    ? "success"
                    : localFolderInfo.status === "needs-permission"
                      ? "warning"
                      : "primary"
                }
                size="sm"
                dot
              >
                {localFolderInfo.status === "connected"
                  ? "Folder synced"
                  : localFolderInfo.status === "needs-permission"
                    ? "Reconnect"
                    : localFolderInfo.opfsActive
                      ? "OPFS active"
                      : "Local"}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {cloudDbStatus.available && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void syncCloudTrips()}
                >
                  Sync D1 ({cloudDbStatus.database ?? "trekko-db"})
                </Button>
              )}
              {pickerSupported && localFolderInfo.status === "needs-permission" && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void reconnectLocalFolder()}
                >
                  Reconnect {localFolderInfo.folderName ?? "trekko"} folder
                </Button>
              )}

              {pickerSupported && localFolderInfo.status !== "connected" && (
                <Button
                  variant={localFolderInfo.status === "needs-permission" ? "outline" : "primary"}
                  size="sm"
                  onClick={() => void connectLocalFolder()}
                >
                  Connect trekko folder
                </Button>
              )}

              {pickerSupported && localFolderInfo.status === "connected" && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void connectLocalFolder()}
                  >
                    Change folder
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void disconnectLocalFolder()}
                  >
                    Disconnect
                  </Button>
                </>
              )}

              <Button
                variant="outline"
                size="sm"
                onClick={exportBackupJson}
              >
                Export backup (.json)
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => importRef.current?.click()}
              >
                Import .json
              </Button>
              <input
                ref={importRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleImportFile(e)}
                className="sr-only"
              />
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card p-5 flex items-center justify-between gap-4">
            <div>
              <h3 className="font-heading text-[17px] font-bold">Local workspace</h3>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                Remove all trips and expenses stored in this browser.
              </p>
            </div>
            <ActionButton
              variant="outline"
              size="sm"
              disabled={trips.length === 0}
              icon={<TrashIcon size={13} />}
              labels={{
                idle: "Clear all trips",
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
