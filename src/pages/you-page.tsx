import * as React from "react";
import {
  ArrowUpRight,
  Cloud,
  Download,
  Palette,
  RefreshCw,
  Wallet,
} from "lucide-react";
import { Avatar } from "@/components/avatar";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { Dialog } from "@/components/dialog";
import { InlineEdit } from "@/components/inline-edit";
import { PageHeader } from "@/components/page-header";
import { SegmentedControl } from "@/components/segmented-control";
import { Select } from "@/components/select";
import { TrashIcon } from "@/components/icons/trash";
import { CURRENCIES } from "@/data/constants";
import {
  APPEARANCE_ACCENTS,
  useAppearanceAccent,
} from "@/lib/appearance-accent";
import { useTheme, type ThemePreference } from "@/lib/theme";
import { useTrips } from "@/context/trip-context";
import type { CurrencyCode } from "@/types/trip";

function SettingsSection({
  title,
  icon,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  const id = React.useId();
  return (
    <section className="desk-card settings-section" aria-labelledby={id}>
      <div className="settings-section-heading">
        <span className="settings-section-icon" aria-hidden="true">
          {icon}
        </span>
        <h2 id={id}>{title}</h2>
      </div>
      {children}
    </section>
  );
}

export function YouPage() {
  const {
    trips,
    userName,
    setUserName,
    currency,
    setCurrency,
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
    sessionNeedsReauth,
  } = useTrips();
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [accent, setAccent] = useAppearanceAccent();
  const [confirmClear, setConfirmClear] = React.useState(false);
  const signedIn = authSession?.mode === "account";
  const provider = signedIn
    ? authSession.username.startsWith("google-") &&
      authSession.username.length > 32
      ? "Google account"
      : `@${authSession.username}`
    : "Local workspace";
  const syncStatus = !signedIn
    ? "On this device"
    : !isOnline
      ? "Offline"
      : sessionNeedsReauth
        ? "Sign-in required"
      : isSyncingQueue
        ? "Syncing"
        : cloudDbStatus.available
          ? "Connected"
          : "Unavailable";
  const syncDetail = sessionNeedsReauth
    ? "Your trips and pending changes are saved on this device. Sign in again to resume sync."
    : pendingSyncCount
    ? `${pendingSyncCount} update${pendingSyncCount === 1 ? "" : "s"} ${isSyncingQueue ? "syncing…" : "waiting to sync."}`
    : !signedIn
      ? "Sign in to sync trips across devices."
      : !isOnline
        ? "Changes will sync when you reconnect."
        : !cloudDbStatus.available
          ? "Changes are saved locally while sync is unavailable."
          : lastCloudSyncAt
            ? `Last synced at ${new Date(lastCloudSyncAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`
            : "Changes sync automatically.";

  return (
    <div className="trekko-page account">
      <PageHeader
        title="Settings"
        condense={false}
        className="trekko-hairline-heading"
      />
      <section aria-label="Profile" className="desk-card settings-profile">
        <Avatar name={userName === "You" ? "Traveler" : userName} size="lg" />
        <div className="settings-profile-name">
          <h2>
            <InlineEdit
              label="Your name"
              wrap
              value={userName}
              onSave={setUserName}
            />
          </h2>
          <p>{provider}</p>
        </div>
        <Button
          variant="outline"
          onClick={signedIn ? logoutToLanding : () => setLoginModalOpen(true)}
        >
          {signedIn ? "Sign out" : "Sign in"}
        </Button>
      </section>

      <div className="settings-grid">
        <SettingsSection title="Appearance" icon={<Palette size={17} />}>
          <div className="settings-row">
            <div>
              <strong>Theme</strong>
              <p>
                {theme === "system"
                  ? `Matches this device (${resolvedTheme})`
                  : `Always ${theme}`}
              </p>
            </div>
            <SegmentedControl
              label="Theme"
              size="sm"
              value={theme}
              onValueChange={(value) => setTheme(value as ThemePreference)}
              options={[
                { value: "system", label: "System" },
                { value: "light", label: "Light" },
                { value: "dark", label: "Dark" },
              ]}
            />
          </div>
          <div className="settings-row">
            <strong>Accent color</strong>
            <SegmentedControl
              label="Accent color"
              size="sm"
              value={accent}
              onValueChange={setAccent}
              options={APPEARANCE_ACCENTS.map(({ value, label, color }) => ({
                value,
                label,
                icon: (
                  <span
                    aria-hidden="true"
                    className="size-2.5 rounded-full ring-1 ring-white/50"
                    style={{ backgroundColor: color }}
                  />
                ),
              }))}
            />
          </div>
        </SettingsSection>

        <SettingsSection title="Expenses" icon={<Wallet size={17} />}>
          <div className="settings-row">
            <div>
              <strong>Default currency</strong>
              <p>Used for new trips and your workspace totals.</p>
            </div>
            <div className="w-28 shrink-0">
              <Select
                label="Default currency"
                hideLabel
                mobileDrawer={false}
                size="sm"
                value={currency}
                onValueChange={(value) => setCurrency(value as CurrencyCode)}
                options={Object.values(CURRENCIES).map((option) => ({
                  value: option.code,
                  label: `${option.code} (${option.symbol})`,
                  description: option.label,
                }))}
              />
            </div>
          </div>
        </SettingsSection>

        <SettingsSection title="Sync" icon={<Cloud size={17} />}>
          <div className="settings-row">
            <div>
              <Badge
                tone={signedIn && !isOnline ? "warning" : "neutral"}
                size="sm"
                dot
              >
                {syncStatus}
              </Badge>
              <p className="mt-1.5">{syncDetail}</p>
            </div>
            <Button
              variant="outline"
              size="sm"
              icon={<RefreshCw size={13} />}
              disabled={!isOnline || isSyncingQueue}
              onClick={() =>
                signedIn && !sessionNeedsReauth ? void syncCloudTrips() : setLoginModalOpen(true)
              }
            >
              {signedIn && !sessionNeedsReauth ? "Sync now" : "Sign in to sync"}
            </Button>
          </div>
        </SettingsSection>

        <SettingsSection title="This device" icon={<Download size={17} />}>
          <div className="settings-row">
            <div>
              <strong>Offline access</strong>
              <p>
                {isStandalonePWA
                  ? "Trekko is installed."
                  : "Install from your browser menu to open Trekko without the address bar."}
              </p>
            </div>
            {canInstallPWA && !isStandalonePWA && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void promptInstallPWA()}
              >
                Install app
              </Button>
            )}
          </div>
          <div className="settings-row">
            <div>
              <strong>Local data</strong>
              <p>Remove saved trips and pending changes from this browser.</p>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={trips.length === 0}
              icon={<TrashIcon size={14} />}
              onClick={() => setConfirmClear(true)}
            >
              Clear local cache
            </Button>
          </div>
        </SettingsSection>
      </div>

      <a
        className="settings-preview"
        href="?preview=landing"
        target="_blank"
        rel="noopener noreferrer"
      >
        Preview landing page <ArrowUpRight size={13} aria-hidden="true" />
      </a>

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
    </div>
  );
}
