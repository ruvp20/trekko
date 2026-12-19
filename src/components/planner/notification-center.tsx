import * as React from "react";
import { CheckCircle2, BellOff } from "lucide-react";
import { Popover } from "@/components/popover";
import { BellIcon } from "@/components/icons/bell";
import { useInteractionReducedMotion } from "@/components/ui-interaction-motion";
import type { Trip, TripNotification } from "@/types/trip";

type NotificationEntry = TripNotification & { tripId: string; tripName: string };

const EXIT_MS = 320;
const STAGGER_MS = 22;

export function NotificationCenter({
  trips,
  onMarkRead,
  onOpen,
}: {
  trips: Trip[];
  onMarkRead: (tripId?: string, notificationId?: string) => void;
  onOpen: (tripId: string) => void;
}) {
  const unread = trips.flatMap((trip) => {
    const self = trip.members.find((member) => member.isSelf && member.status !== "left");
    if (!self) return [];
    return (trip.notifications ?? [])
      .filter((entry) =>
        (!entry.recipientIds?.length || entry.recipientIds.includes(self.id)) &&
        !entry.read && !entry.readByIds?.includes(self.id)
      )
      .map((entry) => ({ ...entry, tripId: trip.id, tripName: trip.name }));
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const hasHistory = trips.some((trip) => {
    const self = trip.members.find((member) => member.isSelf && member.status !== "left");
    return self && trip.notifications?.some((entry) =>
      !entry.recipientIds?.length || entry.recipientIds.includes(self.id)
    );
  });

  return (
    <Popover label="Notifications" align="end" width={340}
      trigger={
        <button type="button" aria-label="Notifications"
          className="trekko-header-notifications relative grid size-9 cursor-pointer place-items-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-secondary/50">
          <BellIcon size={16} />
          {unread.length > 0 && (
            <span className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[9.5px] font-bold text-primary-foreground tabular-nums">
              {unread.length > 9 ? "9+" : unread.length}
            </span>
          )}
        </button>
      }
    >
      {({ close }) => (
        <NotificationList entries={unread} hasHistory={hasHistory} onMarkRead={onMarkRead}
          onOpen={(tripId) => { onOpen(tripId); close(); }} />
      )}
    </Popover>
  );
}

function NotificationList({
  entries,
  hasHistory,
  onMarkRead,
  onOpen,
}: {
  entries: NotificationEntry[];
  hasHistory: boolean;
  onMarkRead: (tripId?: string, notificationId?: string) => void;
  onOpen: (tripId: string) => void;
}) {
  const reduced = useInteractionReducedMotion();
  const [clearing, setClearing] = React.useState<NotificationEntry[] | null>(null);
  const [didClear, setDidClear] = React.useState(false);
  const heading = React.useRef<HTMLHeadingElement>(null);
  const timer = React.useRef<number | undefined>(undefined);
  const lock = React.useRef(false);

  React.useEffect(() => () => window.clearTimeout(timer.current), []);

  const clear = () => {
    if (lock.current || !entries.length) return;
    lock.current = true;
    const snapshot = entries.slice(0, 12);
    heading.current?.focus({ preventScroll: true });
    setClearing(snapshot);
    setDidClear(true);
    onMarkRead();
    timer.current = window.setTimeout(() => {
      setClearing(null);
      lock.current = false;
    }, reduced ? 120 : EXIT_MS + Math.min(snapshot.length - 1, 5) * STAGGER_MS);
  };

  const outgoing = new Set(clearing?.map((entry) => `${entry.tripId}:${entry.id}`));
  const incoming = entries.filter((entry) => !outgoing.has(`${entry.tripId}:${entry.id}`)).slice(0, 12);

  const renderEntry = (entry: NotificationEntry, index: number, leaving = false) => (
    <div key={`${entry.tripId}:${entry.id}`} data-clearing={leaving || undefined}
      className="trekko-notification-row"
      style={{ "--notification-delay": `${Math.min(index, 5) * STAGGER_MS}ms` } as React.CSSProperties}>
      <div className="min-h-0 overflow-hidden">
        <button type="button" disabled={leaving}
          onClick={() => { onMarkRead(entry.tripId, entry.id); onOpen(entry.tripId); }}
          className="trekko-notification-item w-full cursor-pointer rounded-xl border border-border bg-background p-3 text-left transition-colors hover:bg-secondary/50">
          <div className="flex items-start gap-2">
            <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />
            <div className="min-w-0">
              <p className="break-words text-[12.5px] font-semibold text-foreground">{entry.title}</p>
              <p className="mt-1 break-words text-[11.5px] leading-relaxed text-muted-foreground">{entry.body}</p>
              <p className="mt-1 truncate text-[10.5px] text-muted-foreground">{entry.tripName}</p>
            </div>
          </div>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 ref={heading} tabIndex={-1} className="font-heading text-[17px] font-bold outline-none">Notifications</h2>
        {(entries.length > 0 || clearing) && (
          <button type="button" disabled={Boolean(clearing)} onClick={clear}
            className="cursor-pointer rounded-full px-2 py-1 text-[11.5px] font-semibold text-primary hover:bg-secondary disabled:cursor-default disabled:opacity-60">
            Mark all read
          </button>
        )}
      </div>
      {clearing || incoming.length > 0 ? (
        <div className="max-h-80 overflow-y-auto overscroll-none">
          {clearing?.map((entry, index) => renderEntry(entry, index, true))}
          {incoming.map((entry, index) => renderEntry(entry, index))}
        </div>
      ) : (
        <div className="trekko-notification-empty flex flex-col items-center gap-2 px-3 py-6 text-center" role="status">
          <span className="grid size-11 place-items-center rounded-full bg-secondary text-primary">
            {hasHistory || didClear ? <CheckCircle2 size={22} /> : <BellOff size={20} />}
          </span>
          <p className="font-semibold text-foreground">{hasHistory || didClear ? "All notifications cleared" : "No notifications yet"}</p>
          <p className="text-xs text-muted-foreground">{hasHistory || didClear ? "You're all caught up." : "New group updates will appear here."}</p>
        </div>
      )}
    </div>
  );
}
