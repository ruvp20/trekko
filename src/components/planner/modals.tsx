import {
  beginGoogleSignIn,
  clearPendingGoogleSignIn,
  GOOGLE_SIGN_IN_FINISHED,
  prepareGoogleSignIn,
  type PreparedGoogleSignIn,
} from "@/lib/google-sign-in";
import * as React from "react";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { CityAutocomplete } from "@/components/city-autocomplete";
import { CodeInput } from "@/components/code-input";
import { CopyButton } from "@/components/copy-button";
import { CurrencyInput } from "@/components/currency-input";
import { DateRangePicker, type DateRange, type DateRangePreset } from "@/components/date-range-picker";
import { Dialog } from "@/components/dialog";
import { CameraIcon } from "@/components/icons/camera";
import { MapPinIcon } from "@/components/icons/map-pin";
import { SparklesIcon } from "@/components/icons/sparkles";
import { TrashIcon } from "@/components/icons/trash";
import { Input } from "@/components/input";
import { Select } from "@/components/select";
import { TimePicker } from "@/components/time-picker";
import { ExpenseEditorDialog } from "@/components/planner/expense-editor-dialog";
import { SettleUpDialog } from "@/components/planner/settle-dialog";
import { CURRENCIES } from "@/data/constants";
import { resolvePlaceAsync, resolvePlaceSync, type GeocodedPlace } from "@/lib/geocoder";
import { compressCoverPhoto } from "@/lib/image-utils";
import { encodeInviteLink, normalizeJoinCode } from "@/lib/join-code";
import { formatLocalDateISO, getTodayISO, toINR } from "@/lib/trip-math";
import { useTrips } from "@/context/trip-context";
import type { StopKind, Trip } from "@/types/trip";

export function AddExpenseDialog() {
  return (
    <>
      <ExpenseEditorDialog />
      <SettleUpDialog />
    </>
  );
}

const addDays = (d: Date, n: number) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

const TRIP_PRESETS: DateRangePreset[] = [
  {
    label: "3-day weekend",
    range: (t) => ({ start: addDays(t, 7), end: addDays(t, 9) }),
  },
  {
    label: "5-day escape",
    range: (t) => ({ start: addDays(t, 14), end: addDays(t, 18) }),
  },
  {
    label: "Week-long trail",
    range: (t) => ({ start: addDays(t, 30), end: addDays(t, 36) }),
  },
];

export function CreateTripDialog() {
  const { currency, tripModalOpen, setTripModalOpen, addTrip } = useTrips();
  const cfg = CURRENCIES[currency];

  const today = React.useMemo(() => new Date(`${getTodayISO()}T12:00:00`), []);
  const [name, setName] = React.useState("");
  const [destination, setDestination] = React.useState("");
  const [originCity, setOriginCity] = React.useState("");
  const [range, setRange] = React.useState<DateRange>({
    start: addDays(today, 14),
    end: addDays(today, 17),
  });
  const [budget, setBudget] = React.useState<number | null>(
    currency === "INR" ? 20000 : currency === "USD" ? 300 : 280
  );
  const [coTravelers, setCoTravelers] = React.useState("");
  const [heroImage, setHeroImage] = React.useState<string | undefined>(undefined);
  const [destPreview, setDestPreview] = React.useState<GeocodedPlace | null>(null);
  const [originPreview, setOriginPreview] = React.useState<GeocodedPlace | null>(null);
  const [locatingDest, setLocatingDest] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const coverInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const trimmed = destination.trim();
    if (!trimmed || resolvePlaceSync(trimmed)?.precision === "exact") return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void resolvePlaceAsync(trimmed, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) {
            if (res) setDestPreview(res);
            setLocatingDest(false);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setLocatingDest(false);
        });
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [destination]);

  React.useEffect(() => {
    const trimmed = originCity.trim();
    if (!trimmed || trimmed.toLowerCase() === "home" || resolvePlaceSync(trimmed)?.precision === "exact") return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void resolvePlaceAsync(trimmed, controller.signal).then((res) => {
        if (!controller.signal.aborted && res) setOriginPreview(res);
      });
    }, 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [originCity]);

  const handleCoverFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const compressed = await compressCoverPhoto(file);
      setHeroImage(compressed);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not attach cover photo.");
    }
  };

  const handleSubmit = async (e: React.FormEvent, close: () => void) => {
    e.preventDefault();
    if (!name.trim() || !destination.trim()) {
      setError("Please enter a trip name and destination.");
      return;
    }

    setSubmitting(true);
    let finalDest = destPreview;
    if (!finalDest || finalDest.precision === "country") {
      const fastResolve = await Promise.race([
        resolvePlaceAsync(destination.trim()),
        new Promise<null>((r) => window.setTimeout(() => r(null), 1200)),
      ]);
      if (fastResolve) finalDest = fastResolve;
    }

    let finalOrigin = originPreview;
    const cleanOrigin = originCity.trim();
    if (cleanOrigin && cleanOrigin.toLowerCase() !== "home" && !finalOrigin) {
      const fastOrigin = await Promise.race([
        resolvePlaceAsync(cleanOrigin),
        new Promise<null>((r) => window.setTimeout(() => r(null), 900)),
      ]);
      if (fastOrigin) finalOrigin = fastOrigin;
    }

    const startISO = formatLocalDateISO(range.start);
    const endISO = formatLocalDateISO(range.end);
    const extraNames = coTravelers
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    addTrip({
      name: name.trim(),
      destination: destination.trim(),
      originCity: cleanOrigin || "Home",
      startDate: startISO,
      endDate: endISO,
      budgetINR: toINR(budget ?? 20000, currency),
      coTravelers: extraNames,
      heroImage,
      destCoords: finalDest ? { lat: finalDest.lat, lon: finalDest.lon } : undefined,
      originCoords: finalOrigin ? { lat: finalOrigin.lat, lon: finalOrigin.lon } : undefined,
      country: finalDest?.country || undefined,
    });
    setSubmitting(false);
    close();
  };

  return (
    <Dialog
      open={tripModalOpen}
      onOpenChange={setTripModalOpen}
      onAfterClose={() => {
        setName("");
        setDestination("");
        setOriginCity("");
        setCoTravelers("");
        setHeroImage(undefined);
        setDestPreview(null);
        setLocatingDest(false);
        setOriginPreview(null);
        setError(null);
      }}
      title="Create a trip"
      description="A randomized 6-character code (letters & numbers) is generated so friends can join."
      size="md"
    >
      {({ close }) => (
        <form onSubmit={(e) => void handleSubmit(e, close)} className="flex flex-col gap-4">
          <Input
            label="Trip name"
            placeholder="e.g. Goa getaway, Kyoto spring"
            value={name}
            onValueChange={(v) => {
              setName(v);
              if (error) setError(null);
            }}
            clearable
            required
          />

          <div className="flex flex-col gap-1.5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <CityAutocomplete
                label="Destination"
                placeholder="Search any city worldwide…"
                value={destination}
                onValueChange={(v) => {
                  setDestination(v);
                  const match = v.trim() ? resolvePlaceSync(v.trim()) : null;
                  setDestPreview(match);
                  setLocatingDest(Boolean(v.trim()) && match?.precision !== "exact");
                  if (error) setError(null);
                }}
                onSelectPlace={(p) => {
                  if (p) setDestPreview(p);
                }}
                iconType="pin"
                clearable
                required
              />
              <CityAutocomplete
                label="Starting from (optional)"
                placeholder="Search departure city…"
                value={originCity}
                onValueChange={(value) => {
                  setOriginCity(value);
                  const city = value.trim();
                  setOriginPreview(city && city.toLowerCase() !== "home" ? resolvePlaceSync(city) : null);
                }}
                onSelectPlace={(p) => {
                  if (p) setOriginPreview(p);
                }}
                iconType="origin"
                clearable
              />
            </div>

            {destination.trim() && (
              <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                <MapPinIcon size={12} className="text-primary shrink-0" />
                {destPreview ? (
                  <span>
                    Map pin: <strong className="font-medium text-foreground">{destPreview.displayName}</strong>{" "}
                    <span className="tabular-nums">
                      ({destPreview.lat.toFixed(2)}°, {destPreview.lon.toFixed(2)}°)
                    </span>
                  </span>
                ) : locatingDest ? (
                  <span>Finding location on world map…</span>
                ) : (
                  <span>Will locate on world map once submitted</span>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-foreground">Cover photo (optional)</span>
            <input
              ref={coverInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handleCoverFile(e)}
              className="sr-only"
            />
            {heroImage ? (
              <div className="relative h-28 w-full overflow-hidden rounded-xl border border-border">
                <img
                  src={heroImage}
                  alt="Trip cover preview"
                  className="h-full w-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/15 to-transparent" />
                <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    icon={<CameraIcon size={12} />}
                    onClick={() => coverInputRef.current?.click()}
                    className="bg-card text-foreground hover:bg-accent"
                  >
                    Change
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    icon={<TrashIcon size={12} />}
                    onClick={() => setHeroImage(undefined)}
                    className="bg-card text-destructive hover:bg-accent"
                  >
                    Remove
                  </Button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => coverInputRef.current?.click()}
                className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border-field)] bg-[var(--surface-field)] px-4 py-3 text-[12.5px] font-medium text-muted-foreground transition-colors hover:border-primary/55 hover:bg-secondary/45 hover:text-foreground cursor-pointer"
              >
                <CameraIcon size={15} className="text-primary" />
                Upload cover photo (JPG, PNG, WebP)
              </button>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-foreground">Travel dates</span>
            <DateRangePicker
              value={range}
              onValueChange={setRange}
              min={today}
              unit="days"
              presets={TRIP_PRESETS}
              align="start"
            />
          </div>

          <CurrencyInput
            label={`Trip budget (${cfg.symbol})`}
            currency={cfg.code}
            locale={cfg.locale}
            min={100}
            step={currency === "INR" ? 1000 : 25}
            value={budget}
            onValueChange={setBudget}
            clearable
          />

          <Input
            label="Co-travelers (optional)"
            placeholder="Comma-separated names, or share the 6-character code later"
            value={coTravelers}
            onValueChange={setCoTravelers}
          />

          {error && <p className="text-[12px] font-medium text-destructive">{error}</p>}

          <div className="mt-2 flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={submitting}>
              {submitting ? "Creating…" : "Create trip"}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

export function JoinTripDialog() {
  const {
    userName,
    joinModalOpen,
    setJoinModalOpen,
    pendingJoinCode,
    setPendingJoinCode,
    joinTripByCode,
  } = useTrips();

  const [memberName, setMemberName] = React.useState(
    userName === "You" ? "" : userName
  );
  const [codeValue, setCodeValue] = React.useState(pendingJoinCode);
  const [joinError, setJoinError] = React.useState<string | null>(null);
  const [wasJoinOpen, setWasJoinOpen] = React.useState(joinModalOpen);

  const [lastCode, setLastCode] = React.useState(pendingJoinCode);
  if (lastCode !== pendingJoinCode) {
    setLastCode(pendingJoinCode);
    if (pendingJoinCode) setCodeValue(normalizeJoinCode(pendingJoinCode));
  }

  if (joinModalOpen !== wasJoinOpen) {
    setWasJoinOpen(joinModalOpen);
    if (joinModalOpen) {
      setMemberName(userName === "You" ? "" : userName);
      if (pendingJoinCode) {
        setCodeValue(normalizeJoinCode(pendingJoinCode));
      }
    }
  }

  const handleJoin = async (code: string): Promise<boolean> => {
    setJoinError(null);
    const ok = await joinTripByCode(code, memberName || userName || "Traveler");
    if (!ok) {
      setJoinError(`No trip found with code ${code}. Ask the organizer for their 6-character code or invite link.`);
      return false;
    }
    setPendingJoinCode("");
    window.setTimeout(() => setJoinModalOpen(false), 450);
    return true;
  };

  return (
    <Dialog
      open={joinModalOpen}
      onOpenChange={(open) => {
        setJoinModalOpen(open);
        if (!open) {
          setJoinError(null);
          setCodeValue("");
          setPendingJoinCode("");
        }
      }}
      title="Join a trip"
      description="Enter the 6-character invite code (letters & numbers) shared by the trip owner."
      size="sm"
    >
      {({ close }) => (
        <div className="flex flex-col gap-4">
          <Input
            label="Your name"
            placeholder="e.g. Aarav"
            value={memberName}
            onValueChange={setMemberName}
            clearable
          />

          <div className="rounded-2xl border border-[var(--border-field)] bg-card p-4">
            <CodeInput
              label="6-character trip code"
              length={6}
              groups={[3, 3]}
              alphanumeric
              value={codeValue}
              onValueChange={(v) => {
                setCodeValue(v);
                if (joinError) setJoinError(null);
              }}
              onComplete={handleJoin}
              autoFocus
            />
          </div>

          {joinError && (
            <p className="text-[12px] leading-relaxed text-destructive">{joinError}</p>
          )}

          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={codeValue.length !== 6}
              onClick={() => void handleJoin(codeValue)}
            >
              Join trip
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

export function ShareInviteDialog({
  trip,
  open,
  onOpenChange,
  onAfterClose,
}: {
  onAfterClose?: () => void;
  trip: Trip | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { regenerateJoinCode, isOwner } = useTrips();

  if (!trip) return null;

  const canManageCode = isOwner(trip);
  const inviteUrl = encodeInviteLink(trip);
  const formattedCode = `${trip.joinCode.slice(0, 3)} ${trip.joinCode.slice(3)}`;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onAfterClose={onAfterClose}
      title={`Invite to ${trip.name}`}
      description="Share this randomized 6-character code or invite link so friends can join your trip."
      size="sm"
    >
      {({ close }) => (
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between rounded-2xl border border-primary/20 bg-secondary/40 px-4 py-3.5">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                6-character join code
              </div>
              <div className="mt-0.5 font-mono text-[26px] font-bold tracking-[0.14em] text-primary tabular-nums">
                {formattedCode}
              </div>
            </div>
            <CopyButton
              text={trip.joinCode}
              label="Copy code"
              copiedLabel="Copied"
              showLabel
              variant="secondary"
              size="md"
            />
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-field)] bg-[var(--surface-field)] px-3 py-2.5">
            <span className="truncate text-[12px] text-muted-foreground">
              {inviteUrl}
            </span>
            <CopyButton
              text={inviteUrl}
              label="Copy link"
              copiedLabel="Copied"
              showLabel
              variant="outline"
              size="sm"
            />
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            {canManageCode ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                icon={<SparklesIcon size={14} />}
                onClick={() => regenerateJoinCode(trip.id)}
              >
                New code
              </Button>
            ) : (
              <span className="text-[11px] text-muted-foreground">
                Only trip owner can reset code
              </span>
            )}
            <Button type="button" variant="primary" size="sm" onClick={close}>
              Done
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

export function DeleteTripDialog() {
  const { trips, isOwner, deleteTrip, deleteGroupId, setDeleteGroupId, activeTab, setActiveTab } = useTrips();
  const target = trips.find((item) => item.id === deleteGroupId);
  // Retain the visible copy while the panel returns to its trigger.
  const [previous, setPrevious] = React.useState<Trip>();
  if (target && target !== previous) setPrevious(target);
  const trip = target ?? previous;
  if (!trip) return null;

  return (
    <Dialog
      open={Boolean(target && isOwner(target))}
      onOpenChange={(open) => { if (!open) setDeleteGroupId(null); }}
      onAfterClose={() => setPrevious(undefined)}
      title={`Delete “${trip.name}”?`}
      description={`This permanently removes its itinerary (${trip.days.length} days) and ${trip.expenses.length} logged expenses.`}
      size="sm"
    >
      {({ close }) => (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-[12.5px] text-muted-foreground">
            <Badge tone="neutral" size="sm">
              {`Code ${trip.joinCode}`}
            </Badge>
            <span className="truncate">{trip.destination}</span>
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              icon={<TrashIcon size={14} />}
              onClick={() => {
                if (!target || !isOwner(target)) return;
                deleteTrip(target.id);
                if (activeTab === "expenses") setActiveTab("home");
                close();
              }}
            >
              Delete group
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

export function AddStopDialog({
  open,
  onOpenChange,
  dayNumber,
  tripId,
  onAfterClose,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dayNumber: number;
  tripId?: string;
  onAfterClose?: () => void;
}) {
  const { currency, addStop, trips } = useTrips();
  const group = tripId ? trips.find((trip) => trip.id === tripId) : undefined;
  const cfg = CURRENCIES[currency];

  const [time, setTime] = React.useState("14:30");
  const [title, setTitle] = React.useState("");
  const [location, setLocation] = React.useState("");
  const [kind, setKind] = React.useState<StopKind>("explore");
  const [cost, setCost] = React.useState<number | null>(0);

  const handleSubmit = (e: React.FormEvent, close: () => void) => {
    e.preventDefault();
    if (!title.trim()) return;
    const added = addStop({
      dayNumber,
      time: time || "12:00",
      title: title.trim(),
      location: location.trim() || "Destination",
      kind,
      durationHrs: 2,
      estimatedINR: toINR(cost ?? 0, currency),
    }, tripId);
    if (!added) return;
    setTitle("");
    setLocation("");
    setCost(0);
    close();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onAfterClose={onAfterClose}
      title={`Add stop to Day ${dayNumber}`}
      description={group?.name ?? "Schedule an activity, meal, stay, or transit leg."}
      size="sm"
    >
      {({ close }) => (
        <form onSubmit={(e) => handleSubmit(e, close)} className="flex flex-col gap-4">
          <Input
            label="Stop title"
            placeholder="e.g. Check in, ferry crossing, cafe"
            value={title}
            onValueChange={setTitle}
            required
          />
          <Input
            label="Location"
            placeholder="e.g. Old town"
            value={location}
            onValueChange={setLocation}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TimePicker
              label="Time"
              value={time}
              onValueChange={(v) => setTime(v || "12:00")}
              hour12
              minuteStep={5}
            />
            <Select
              label="Type"
              value={kind}
              onValueChange={(v) => setKind(v as StopKind)}
              options={[
                { value: "explore", label: "Explore" },
                { value: "food", label: "Food & Cafe" },
                { value: "transit", label: "Transit" },
                { value: "stay", label: "Stay" },
              ]}
            />
          </div>
          <CurrencyInput
            label={`Estimated cost (${cfg.symbol})`}
            currency={cfg.code}
            locale={cfg.locale}
            min={0}
            value={cost}
            onValueChange={setCost}
          />
          <div className="mt-1 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Add to day
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

export function LoginDialog() {
  const {
    loginModalOpen,
    setLoginModalOpen,
    continueLocalOffline,
    loginWithPassword,
    pendingJoinCode,
    isOnline,
    isStandalonePWA,
  } = useTrips();
  const [starting, setStarting] = React.useState(false);
  const [preparedGoogle, setPreparedGoogle] = React.useState<PreparedGoogleSignIn | null>(null);
  const [preparingGoogle, setPreparingGoogle] = React.useState(false);
  const [awaitingGoogle, setAwaitingGoogle] = React.useState(false);
  const [prepareVersion, setPrepareVersion] = React.useState(0);
  const [googleError, setGoogleError] = React.useState("");
  const redirecting = React.useRef(false);
  const passwordLock = React.useRef(false);
  const [showPasswordForm, setShowPasswordForm] = React.useState(false);
  const [mode, setMode] = React.useState<"signin" | "create">("signin");
  const [username, setUsername] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState("");
  const formId = React.useId();
  // Installed apps and the local development proxy need the original window
  // to claim the session after Google returns through the production callback.
  const useBrowserWindow = isStandalonePWA || import.meta.env.DEV;

  React.useEffect(() => {
    if (!loginModalOpen || !isOnline || !useBrowserWindow || awaitingGoogle) return;
    const controller = new AbortController();
    setPreparedGoogle(null);
    setPreparingGoogle(true);
    void prepareGoogleSignIn(pendingJoinCode, controller.signal, true).then((prepared) => {
      if (controller.signal.aborted) return;
      setPreparedGoogle(prepared);
      setGoogleError("");
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setGoogleError(error instanceof Error ? error.message : "Could not prepare Google sign-in.");
    }).finally(() => {
      if (!controller.signal.aborted) setPreparingGoogle(false);
    });
    return () => controller.abort();
  }, [loginModalOpen, isOnline, useBrowserWindow, pendingJoinCode, prepareVersion, awaitingGoogle]);

  React.useEffect(() => {
    const finish = () => {
      setAwaitingGoogle(false);
      setPreparedGoogle(null);
    };
    window.addEventListener(GOOGLE_SIGN_IN_FINISHED, finish);
    return () => window.removeEventListener(GOOGLE_SIGN_IN_FINISHED, finish);
  }, []);

  async function submitPassword(event: React.FormEvent) {
    event.preventDefault();
    if (passwordLock.current || redirecting.current || !isOnline) return;
    passwordLock.current = true;
    setSubmitting(true);
    setError("");
    try {
      const failure = await loginWithPassword(mode, username, password);
      if (failure) setError(failure);
      else setPassword("");
    } finally {
      passwordLock.current = false;
      setSubmitting(false);
    }
  }

  // When the browser restores the sign-in page after using Back, allow a fresh attempt.
  React.useEffect(() => {
    const resetRedirect = () => {
      redirecting.current = false;
      setStarting(false);
    };
    window.addEventListener("pageshow", resetRedirect);
    return () => window.removeEventListener("pageshow", resetRedirect);
  }, []);

  async function startGoogleSignIn() {
    if (redirecting.current || passwordLock.current || !isOnline || awaitingGoogle) return;
    if (useBrowserWindow && !preparedGoogle) {
      setPrepareVersion((version) => version + 1);
      return;
    }
    redirecting.current = true;
    setStarting(true);
    setGoogleError("");
    try {
      if (useBrowserWindow && preparedGoogle) {
        // Prepared in advance so the external browser opens in the original
        // click gesture, without a blank popup or a second sign-in button.
        const url = beginGoogleSignIn(preparedGoogle, true);
        setAwaitingGoogle(true);
        setPreparedGoogle(null);
        window.open(url, "_blank", "noopener,noreferrer");
      } else {
        const prepared = await prepareGoogleSignIn(pendingJoinCode);
        const url = beginGoogleSignIn(prepared, false);
        window.location.assign(url);
        return;
      }
    } catch (error) {
      setGoogleError(error instanceof Error ? error.message : "Could not open Google sign-in. Try again.");
      if (useBrowserWindow) {
        setAwaitingGoogle(false);
        setPrepareVersion((version) => version + 1);
      }
    }
    redirecting.current = false;
    setStarting(false);
  }

  return (
    <Dialog
      open={loginModalOpen}
      onOpenChange={(open) => {
        if (!open && (passwordLock.current || redirecting.current)) return;
        setLoginModalOpen(open);
      }}
      onAfterClose={() => {
        setShowPasswordForm(false);
        setPreparedGoogle(null);
        setAwaitingGoogle(false);
        setGoogleError("");
        setMode("signin");
        setUsername("");
        setPassword("");
        setError("");
      }}
      title="Sign in to Trekko"
      description={isOnline
        ? "Sign in to sync trips across devices."
        : "Sign-in needs an internet connection. You can still use Trekko offline."}
      size="sm"
    >
      {({ close }) => (
        <div className="grid gap-3 py-2">
          <Button
            variant="primary"
            size="lg"
            className="w-full"
            status={starting || preparingGoogle || awaitingGoogle ? "pending" : undefined}
            statusLabels={{ pending: "Sign in with Google" }}
            disabled={!isOnline || starting || submitting || preparingGoogle || awaitingGoogle}
            onClick={startGoogleSignIn}
          >
            Sign in with Google
          </Button>
          {awaitingGoogle && (
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>Waiting for Google sign-in…</span>
              <button type="button" className="cursor-pointer font-medium text-primary" onClick={() => {
                clearPendingGoogleSignIn();
                setAwaitingGoogle(false);
              }}>Try again</button>
            </div>
          )}
          {googleError && <p role="alert" className="text-sm text-negative">{googleError}</p>}
          <Button
            variant="outline"
            aria-expanded={showPasswordForm}
            aria-controls={formId}
            disabled={starting || submitting || !isOnline}
            onClick={() => {
              setShowPasswordForm(!showPasswordForm);
              setError("");
              if (showPasswordForm) setPassword("");
            }}
          >
            Use username and password
          </Button>
          {showPasswordForm && (
            <form id={formId} onSubmit={(event) => void submitPassword(event)} className="grid gap-3 rounded-2xl border border-border bg-card p-3">
              <div role="group" aria-label="Password account options" className="flex flex-wrap gap-2">
                <Button size="sm" variant={mode === "signin" ? "primary" : "ghost"} aria-pressed={mode === "signin"} disabled={submitting}
                  onClick={() => { setMode("signin"); setPassword(""); setError(""); }}>
                  Sign in
                </Button>
                <Button size="sm" variant={mode === "create" ? "primary" : "ghost"} aria-pressed={mode === "create"} disabled={submitting}
                  onClick={() => { setMode("create"); setPassword(""); setError(""); }}>
                  Create account
                </Button>
              </div>
              <Input label="Username" autoComplete="username" value={username} onValueChange={setUsername} required minLength={2} maxLength={32} disabled={submitting} />
              <Input label="Password" type="password" autoComplete={mode === "create" ? "new-password" : "current-password"}
                value={password} onValueChange={setPassword} required minLength={mode === "create" ? 15 : undefined} maxLength={128}
                hint={mode === "create" ? "Use at least 15 characters." : undefined} disabled={submitting} />
              {error && <p role="alert" className="text-sm text-negative">{error}</p>}
              <Button type="submit" status={submitting ? "pending" : undefined} statusLabels={{ pending: mode === "create" ? "Creating account…" : "Signing in…" }}
                disabled={!isOnline || submitting || starting}>
                {mode === "create" ? "Create account" : "Sign in"}
              </Button>
            </form>
          )}
          <Button
            variant="ghost"
            disabled={starting || submitting}
            onClick={() => {
              continueLocalOffline();
              close();
            }}
          >
            Use Trekko offline
          </Button>
        </div>
      )}
    </Dialog>
  );
}
