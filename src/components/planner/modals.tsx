import * as React from "react";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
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
import { RatioBalancer, type RatioSegment } from "@/components/ratio-balancer";
import { SegmentedControl } from "@/components/segmented-control";
import { Select } from "@/components/select";
import { CURRENCIES, EXPENSE_CATEGORIES } from "@/data/constants";
import { resolvePlaceAsync, resolvePlaceSync, type GeocodedPlace } from "@/lib/geocoder";
import { compressCoverPhoto } from "@/lib/image-utils";
import { encodeInviteLink, normalizeJoinCode } from "@/lib/join-code";
import { getTodayISO, toINR } from "@/lib/trip-math";
import { useTrips } from "@/context/trip-context";
import type { ExpenseCategoryId, SplitType, StopKind, Trip } from "@/types/trip";

export function AddExpenseDialog() {
  const {
    activeTrip,
    currency,
    expenseModalOpen,
    setExpenseModalOpen,
    addExpense,
  } = useTrips();

  const [title, setTitle] = React.useState("");
  const [amount, setAmount] = React.useState<number | null>(null);
  const [category, setCategory] = React.useState<ExpenseCategoryId>("food");
  const [subCategory, setSubCategory] = React.useState("");
  const [paidById, setPaidById] = React.useState("");
  const [splitType, setSplitType] = React.useState<SplitType>("equal");
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [customRatios, setCustomRatios] = React.useState<number[]>([]);
  const [dayNumber, setDayNumber] = React.useState("1");
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!activeTrip) return;
    const memberIds = activeTrip.members.map((m) => m.id);
    setSelectedIds(memberIds);
    setPaidById(activeTrip.members.find((m) => m.isSelf)?.id ?? memberIds[0] ?? "");
    const even = Math.floor(100 / Math.max(1, memberIds.length));
    const list = memberIds.map((_, i) =>
      i === 0 ? 100 - even * (memberIds.length - 1) : even
    );
    setCustomRatios(list);
    setDayNumber("1");
  }, [activeTrip]);

  const ratioSegments: RatioSegment[] = React.useMemo(() => {
    if (!activeTrip) return [];
    return activeTrip.members.map((m, i) => ({
      id: m.id,
      label: m.isSelf ? `${m.name} (You)` : m.name,
      ratio: customRatios[i] ?? Math.round(100 / Math.max(1, activeTrip.members.length)),
    }));
  }, [activeTrip, customRatios]);

  if (!activeTrip) return null;

  const resetForm = () => {
    setTitle("");
    setAmount(null);
    setCategory("food");
    setSubCategory("");
    setSplitType("equal");
    setSelectedIds(activeTrip.members.map((m) => m.id));
    setError(null);
  };

  const handleSubmit = (e: React.FormEvent, close: () => void) => {
    e.preventDefault();
    if (!title.trim()) {
      setError("Enter what the expense was for.");
      return;
    }
    if (!amount || amount <= 0) {
      setError("Enter a valid amount greater than 0.");
      return;
    }
    const memberIds = activeTrip.members.map((m) => m.id);
    const splitWithIds =
      splitType === "selected"
        ? selectedIds.length > 0
          ? selectedIds
          : memberIds
        : memberIds;

    const customShares: Record<string, number> = {};
    if (splitType === "custom") {
      activeTrip.members.forEach((m, i) => {
        customShares[m.id] = ratioSegments[i]?.ratio ?? 0;
      });
    }

    const catMeta = EXPENSE_CATEGORIES.find((c) => c.id === category);
    addExpense({
      title: title.trim(),
      amountINR: toINR(amount, currency),
      category,
      subCategory: subCategory.trim() || catMeta?.defaultSub || "General",
      paidById,
      splitType,
      splitWithIds,
      customShares: splitType === "custom" ? customShares : undefined,
      dayNumber: Number(dayNumber) || 1,
    });
    resetForm();
    close();
  };

  const cfg = CURRENCIES[currency];

  return (
    <Dialog
      open={expenseModalOpen}
      onOpenChange={(open) => {
        setExpenseModalOpen(open);
        if (!open) setError(null);
      }}
      title="Add an expense"
      description={`Split across ${activeTrip.name} (${activeTrip.members.length} ${activeTrip.members.length === 1 ? "member" : "members"})`}
      size="md"
    >
      {({ close }) => (
        <form onSubmit={(e) => handleSubmit(e, close)} className="flex flex-col gap-4">
          <Input
            label="What was it for?"
            placeholder="e.g. Stay booking, lunch, cab"
            value={title}
            onValueChange={(v) => {
              setTitle(v);
              if (error) setError(null);
            }}
            clearable
            required
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <CurrencyInput
              label={`Amount (${cfg.symbol})`}
              currency={cfg.code}
              locale={cfg.locale}
              min={1}
              step={currency === "INR" ? 50 : 5}
              value={amount}
              onValueChange={(v) => {
                setAmount(v);
                if (error) setError(null);
              }}
              placeholder="0"
              clearable
            />
            <Select
              label="Category"
              value={category}
              onValueChange={(v) => setCategory(v as ExpenseCategoryId)}
              options={EXPENSE_CATEGORIES.map((c) => ({
                value: c.id,
                label: c.label,
                description: c.defaultSub,
              }))}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              label="Paid by"
              value={paidById}
              onValueChange={setPaidById}
              options={activeTrip.members.map((m) => ({
                value: m.id,
                label: m.isSelf ? `${m.name} (You)` : m.name,
              }))}
            />
            <Select
              label="Trip day"
              value={dayNumber}
              onValueChange={setDayNumber}
              options={activeTrip.days.map((d) => ({
                value: String(d.dayNumber),
                label: `Day ${d.dayNumber} · ${d.title}`,
              }))}
            />
          </div>

          <Input
            label="Place or note (optional)"
            placeholder="e.g. Airport transfer, cafe"
            value={subCategory}
            onValueChange={setSubCategory}
          />

          {activeTrip.members.length > 1 && (
            <>
              <div className="flex flex-col gap-2">
                <span className="text-[12px] font-medium text-foreground">Split method</span>
                <SegmentedControl
                  label="Split method"
                  block
                  value={splitType}
                  onValueChange={(v) => setSplitType(v as SplitType)}
                  options={[
                    { value: "equal", label: "Equally" },
                    { value: "selected", label: "Selected" },
                    { value: "custom", label: "Custom %" },
                  ]}
                />
              </div>

              {splitType === "selected" && (
                <div className="flex flex-wrap gap-3 rounded-xl border border-border bg-muted/40 p-3">
                  {activeTrip.members.map((m) => {
                    const checked = selectedIds.includes(m.id);
                    return (
                      <Checkbox
                        key={m.id}
                        checked={checked}
                        onCheckedChange={(on) => {
                          setSelectedIds((prev) =>
                            on
                              ? [...prev, m.id]
                              : prev.length > 1
                                ? prev.filter((id) => id !== m.id)
                                : prev
                          );
                        }}
                        label={m.isSelf ? `${m.name} (You)` : m.name}
                      />
                    );
                  })}
                </div>
              )}

              {splitType === "custom" && (
                <div className="rounded-xl border border-border bg-muted/30 p-3">
                  <RatioBalancer
                    label="Drag dividers to set split shares"
                    segments={ratioSegments}
                    minRatio={5}
                    onValueCommit={(ratios) => setCustomRatios(ratios)}
                  />
                </div>
              )}
            </>
          )}

          {error && <p className="text-[12px] font-medium text-destructive">{error}</p>}

          <div className="mt-2 flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Save expense
            </Button>
          </div>
        </form>
      )}
    </Dialog>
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
    if (!trimmed) {
      setDestPreview(null);
      setLocatingDest(false);
      return;
    }
    const sync = resolvePlaceSync(trimmed);
    if (sync) setDestPreview(sync);
    if (sync?.precision === "exact") {
      setLocatingDest(false);
      return;
    }

    const controller = new AbortController();
    setLocatingDest(true);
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
    if (!trimmed || trimmed.toLowerCase() === "home") {
      setOriginPreview(null);
      return;
    }
    const sync = resolvePlaceSync(trimmed);
    if (sync) setOriginPreview(sync);
    if (sync?.precision === "exact") return;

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

    const startISO = range.start.toISOString().slice(0, 10);
    const endISO = range.end.toISOString().slice(0, 10);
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
    setName("");
    setDestination("");
    setOriginCity("");
    setCoTravelers("");
    setHeroImage(undefined);
    setDestPreview(null);
    setOriginPreview(null);
    setSubmitting(false);
    setError(null);
    close();
  };

  return (
    <Dialog
      open={tripModalOpen}
      onOpenChange={(open) => {
        setTripModalOpen(open);
        if (!open) setError(null);
      }}
      title="Create a trip"
      description="A randomized 6-digit invite code is generated so friends can join."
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
              <Input
                label="Destination"
                placeholder="e.g. Paris, France or Udaipur"
                value={destination}
                onValueChange={(v) => {
                  setDestination(v);
                  if (error) setError(null);
                }}
                clearable
                required
              />
              <Input
                label="Starting from (optional)"
                placeholder="e.g. Mumbai"
                value={originCity}
                onValueChange={setOriginCity}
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
                    className="bg-white/95 text-foreground hover:bg-white"
                  >
                    Change
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    icon={<TrashIcon size={12} />}
                    onClick={() => setHeroImage(undefined)}
                    className="bg-white/95 text-destructive hover:bg-white"
                  >
                    Remove
                  </Button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => coverInputRef.current?.click()}
                className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/35 px-4 py-3 text-[12.5px] font-medium text-muted-foreground transition-colors hover:border-primary/45 hover:bg-secondary/45 hover:text-foreground cursor-pointer"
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
            placeholder="Comma-separated names, or share the 6-digit code later"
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

  React.useEffect(() => {
    if (pendingJoinCode) {
      setCodeValue(normalizeJoinCode(pendingJoinCode));
    }
  }, [pendingJoinCode]);

  const handleJoin = async (code: string): Promise<boolean> => {
    setJoinError(null);
    const ok = await joinTripByCode(code, memberName || userName || "Traveler");
    if (!ok) {
      setJoinError(`No trip found with code ${code}. Ask the organizer for their 6-digit code or invite link.`);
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
      description="Enter the 6-digit invite code shared by the trip organizer."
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

          <div className="rounded-2xl border border-border bg-muted/35 p-4">
            <CodeInput
              label="6-digit trip code"
              length={6}
              groups={[3, 3]}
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
}: {
  trip: Trip | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { regenerateJoinCode } = useTrips();

  if (!trip) return null;

  const inviteUrl = encodeInviteLink(trip);
  const formattedCode = `${trip.joinCode.slice(0, 3)} ${trip.joinCode.slice(3)}`;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Invite to ${trip.name}`}
      description="Share this randomized 6-digit code or invite link so friends can join your trip."
      size="sm"
    >
      {({ close }) => (
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between rounded-2xl border border-border bg-secondary/45 px-4 py-3.5">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                6-digit join code
              </div>
              <div className="mt-0.5 font-heading text-[28px] font-bold tracking-[0.14em] text-primary tabular-nums">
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

          <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2.5">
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
            <Button
              type="button"
              variant="ghost"
              size="sm"
              icon={<SparklesIcon size={14} />}
              onClick={() => regenerateJoinCode(trip.id)}
            >
              New code
            </Button>
            <Button type="button" variant="primary" size="sm" onClick={close}>
              Done
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

export function DeleteTripDialog({
  trip,
  open,
  onOpenChange,
}: {
  trip: Trip | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { deleteTrip } = useTrips();

  if (!trip) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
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
                deleteTrip(trip.id);
                close();
              }}
            >
              Delete trip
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
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dayNumber: number;
}) {
  const { currency, addStop } = useTrips();
  const cfg = CURRENCIES[currency];

  const [time, setTime] = React.useState("14:30");
  const [title, setTitle] = React.useState("");
  const [location, setLocation] = React.useState("");
  const [kind, setKind] = React.useState<StopKind>("explore");
  const [cost, setCost] = React.useState<number | null>(0);

  const handleSubmit = (e: React.FormEvent, close: () => void) => {
    e.preventDefault();
    if (!title.trim()) return;
    addStop({
      dayNumber,
      time: time || "12:00",
      title: title.trim(),
      location: location.trim() || "Destination",
      kind,
      durationHrs: 2,
      estimatedINR: toINR(cost ?? 0, currency),
    });
    setTitle("");
    setLocation("");
    setCost(0);
    close();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Add stop to Day ${dayNumber}`}
      description="Schedule an activity, meal, stay, or transit leg."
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
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Time (24h)"
              placeholder="14:30"
              value={time}
              onValueChange={setTime}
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
    loginWithCredentials,
    continueLocalOffline,
    isOnline,
  } = useTrips();

  const [username, setUsername] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [showPass, setShowPass] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent, close: () => void) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const res = await loginWithCredentials(username, password);
    setLoading(false);
    if (!res.ok) {
      setError(res.error ?? "Check your username and password.");
      return;
    }
    setPassword("");
    close();
  };

  return (
    <Dialog
      open={loginModalOpen}
      onOpenChange={(open) => {
        setLoginModalOpen(open);
        if (!open) {
          setError(null);
          setLoading(false);
        }
      }}
      title="Welcome to trekko"
      description={
        isOnline
          ? "Sign in with a simple username & password — new accounts are created automatically."
          : "Offline detected — sign in locally or open your offline workspace."
      }
      size="sm"
    >
      {({ close }) => (
        <form onSubmit={(e) => void handleSubmit(e, close)} className="flex flex-col gap-4">
          <Input
            label="Username"
            placeholder="e.g. dhruv"
            autoComplete="username"
            value={username}
            onValueChange={(v) => {
              setUsername(v);
              if (error) setError(null);
            }}
            clearable
            autoFocus
            required
          />

          <div className="flex flex-col gap-1.5">
            <div className="relative">
              <Input
                label="Password"
                type={showPass ? "text" : "password"}
                placeholder="At least 4 characters"
                autoComplete="current-password"
                value={password}
                onValueChange={(v) => {
                  setPassword(v);
                  if (error) setError(null);
                }}
                required
              />
              <button
                type="button"
                onClick={() => setShowPass((s) => !s)}
                className="absolute right-2.5 bottom-2 rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-secondary/60 hover:text-foreground cursor-pointer"
              >
                {showPass ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          {error && <p className="text-[12px] font-medium text-destructive">{error}</p>}

          <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                continueLocalOffline();
                close();
              }}
              className="text-[12px] font-medium text-muted-foreground underline-offset-4 hover:text-primary hover:underline cursor-pointer"
            >
              Use offline locally
            </button>

            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={loading}>
                {loading ? "Signing in…" : "Login"}
              </Button>
            </div>
          </div>
        </form>
      )}
    </Dialog>
  );
}
