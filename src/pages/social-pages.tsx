import * as React from "react"
import { ChevronRightIcon } from "@/components/icons/chevron-right"
import { UserPlus, Wallet, Archive } from "lucide-react"
import { Avatar } from "@/components/avatar"
import { Button } from "@/components/button"
import { Dialog } from "@/components/dialog"
import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { ListIcon } from "@/components/icons/list"
import { ReceiptIcon } from "@/components/icons/receipt"
import { UsersIcon } from "@/components/icons/users"
import { ShareInviteDialog } from "@/components/planner/modals"
import { SearchInput } from "@/components/search-input"
import { Select } from "@/components/select"
import { useTrips } from "@/context/trip-context"
import { computeFinancialLedger, formatMinorMoney } from "@/lib/expense-engine"
import { formatExpenseDateTime, formatTripMoneyMinor } from "@/lib/trip-math"
import { getWorkspaceActivity } from "@/lib/workspace-activity"
import type { Trip } from "@/types/trip"

export function PeoplePage() {
  const { trips, currency, setTripModalOpen, setActiveTripId, setActiveTab } =
    useTrips()
  const [search, setSearch] = React.useState("")
  const [inviteOpen, setInviteOpen] = React.useState(false)
  const [inviteTrip, setInviteTrip] = React.useState<Trip | null>(null)
  const groups = React.useMemo(
    () =>
      trips.map((trip) => {
        const ledger = computeFinancialLedger(trip)
        const transfers =
          trip.simplifyDebts === false
            ? ledger.pairwiseTransfers
            : ledger.simplifiedTransfers
        const balances = new Map<string, number>()
        for (const transfer of transfers) {
          if (transfer.settled) continue
          if (transfer.from.id === ledger.selfId) {
            balances.set(
              transfer.to.id,
              (balances.get(transfer.to.id) ?? 0) - transfer.amountMinor
            )
          } else if (transfer.to.id === ledger.selfId) {
            balances.set(
              transfer.from.id,
              (balances.get(transfer.from.id) ?? 0) + transfer.amountMinor
            )
          }
        }
        return { trip, ledger, balances }
      }),
    [trips]
  )
  const query = search.trim().toLowerCase()
  const matches = groups.map((group) => ({
    ...group,
    people: group.trip.members.filter(
      (member) =>
        member.id !== group.ledger.selfId &&
        (member.status !== "left" || group.balances.has(member.id)) &&
        (member.name.toLowerCase().includes(query) ||
          group.trip.name.toLowerCase().includes(query))
    ),
  }))

  return (
    <div className="trekko-page social-page">
      <PageHeader
        title="People"
        condense={false}
        className="trekko-hairline-heading"
      />
      {trips.length > 0 && (
        <SearchInput
          shortcut={null}
          aria-label="Search people"
          placeholder="Find a person or group"
          value={search}
          onValueChange={setSearch}
        />
      )}
      {trips.length === 0 && (
        <EmptyState
          title="No trip members yet"
          description="Create a group to get an invite code for your travel crew."
          action={{
            label: "New group",
            onAction: () => setTripModalOpen(true),
          }}
          illustration={
            <span className="trekko-tile-icon">
              <UsersIcon />
            </span>
          }
          className="trekko-list-surface trekko-empty-compact"
        />
      )}
      {query && !matches.some(({ people }) => people.length > 0) && (
        <EmptyState
          scene="search"
          title="No people match your search"
          secondaryAction={{
            label: "Clear search",
            onAction: () => setSearch(""),
          }}
          className="trekko-list-surface"
        />
      )}
      <div className="people-grid">
        {matches
          .filter(({ people }) => !query || people.length > 0)
          .map(({ trip, ledger, balances, people }) => (
            <section
              key={trip.id}
              aria-label={trip.name}
              className="desk-card directory"
            >
              <div className="trekko-section-heading">
                <h2>
                  {trip.name}{" "}
                  <span className="group-count">{people.length}</span>
                </h2>
                <Button
                  variant="outline"
                  size="sm"
                  icon={<UserPlus size={14} />}
                  onClick={() => {
                    setInviteTrip(trip)
                    setInviteOpen(true)
                  }}
                >
                  Invite
                </Button>
              </div>
              <div className="trekko-list-surface">
                {people.length === 0 && (
                  <p className="trekko-empty-activity">
                    You’re the only member so far.
                  </p>
                )}
                {people.map((person) => {
                  const balance = balances.get(person.id) ?? 0
                  return (
                    <Button
                      variant="ghost"
                      key={person.id}
                      type="button"
                      className="trekko-list-row"
                      onClick={() => {
                        setActiveTripId(trip.id)
                        setActiveTab("expenses")
                      }}
                    >
                      <Avatar
                        name={person.name}
                        src={person.avatar}
                        size="md"
                      />
                      <span className="trekko-row-copy">
                        <strong>{person.name}</strong>
                        {person.status === "left" && (
                          <small>Former member</small>
                        )}
                      </span>
                      <span
                        className={`trekko-row-amount ${balance > 0 ? "money-positive" : balance < 0 ? "money-negative" : ""}`}
                      >
                        {balance ? (
                          <>
                            <small>
                              {balance > 0 ? "Owes you" : "You owe"}
                            </small>
                            {formatTripMoneyMinor(
                              Math.abs(balance),
                              ledger.baseCurrency,
                              currency
                            )}
                          </>
                        ) : (
                          <small className="text-settled">Settled up</small>
                        )}
                      </span>
                      <ChevronRightIcon
                        size={16}
                        className="trekko-row-chevron"
                      />
                    </Button>
                  )
                })}
              </div>
            </section>
          ))}
      </div>
      <ShareInviteDialog
        trip={inviteTrip}
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        onAfterClose={() => setInviteTrip(null)}
      />
    </div>
  )
}

export function ActivityPage() {
  const { trips, setActiveTripId, setActiveTab } = useTrips()
  const [search, setSearch] = React.useState("")
  const [groupId, setGroupId] = React.useState("all")
  const [limit, setLimit] = React.useState(30)
  const [eventOpen, setEventOpen] = React.useState(false)
  const [selectedEvent, setSelectedEvent] = React.useState<
    ReturnType<typeof getWorkspaceActivity>[number] | null
  >(null)
  const activity = React.useMemo(() => getWorkspaceActivity(trips), [trips])
  const query = search.trim().toLowerCase()
  const effectiveGroup = trips.some((trip) => trip.id === groupId)
    ? groupId
    : "all"
  const filtered = activity.filter(
    ({ trip, log }) =>
      (effectiveGroup === "all" || effectiveGroup === trip.id) &&
      `${log.summary} ${log.actorName} ${trip.name}`
        .toLowerCase()
        .includes(query)
  )

  const byDay = new Map<string, typeof activity>()
  for (const entry of filtered.slice(0, limit)) {
    const key = formatExpenseDateTime(entry.log.createdAt).dateGroupKey
    const entries = byDay.get(key)
    if (entries) entries.push(entry)
    else byDay.set(key, [entry])
  }
  return (
    <div className="trekko-page social-page">
      <PageHeader
        title="Activity"
        condense={false}
        className="trekko-hairline-heading"
      />
      {activity.length > 0 && (
        <div className="trekko-filter-row">
          <SearchInput
            shortcut={null}
            aria-label="Search activity"
            placeholder="Search activity"
            value={search}
            onValueChange={(value) => {
              setSearch(value)
              setLimit(30)
            }}
          />
          {trips.length > 1 && (
            <Select
              label="Filter by group"
              hideLabel
              value={effectiveGroup}
              onValueChange={(value) => {
                setGroupId(value)
                setLimit(30)
              }}
              options={[
                { value: "all", label: "All groups" },
                ...trips.map((trip) => ({ value: trip.id, label: trip.name })),
              ]}
            />
          )}
        </div>
      )}
      <div className="grid min-w-0 gap-4">
        {filtered.length === 0 ? (
          <EmptyState
            scene={activity.length ? "search" : "inbox"}
            title={activity.length ? "No matching activity" : "No activity yet"}
            description={
              activity.length
                ? "Try a different search or group."
                : "New expenses, repayments, and group changes will appear here."
            }
            illustration={
              <span className="trekko-tile-icon">
                <ListIcon />
              </span>
            }
            className="trekko-empty-compact trekko-list-surface"
          />
        ) : (
          Array.from(byDay, ([key, entries]) => (
            <section key={key} className="desk-card directory">
              <div className="trekko-section-heading">
                <h2>
                  {
                    formatExpenseDateTime(entries[0].log.createdAt)
                      .dateGroupLabel
                  }
                </h2>
                <span className="group-count">{entries.length}</span>
              </div>
              {entries.map(({ trip, log }) => {
                const date = formatExpenseDateTime(log.createdAt)
                return (
                  <Button
                    variant="ghost"
                    key={`${trip.id}:${log.id}`}
                    type="button"
                    className="trekko-list-row"
                    onClick={() => {
                      setSelectedEvent({ trip, log })
                      setEventOpen(true)
                    }}
                  >
                    <span className="trekko-tile-icon">
                      {log.action.includes("settle") ? (
                        <Wallet size={17} />
                      ) : log.action.includes("archive") ? (
                        <Archive size={17} />
                      ) : (
                        <ReceiptIcon />
                      )}
                    </span>
                    <span className="trekko-row-copy">
                      <strong>{log.summary}</strong>
                      <small>
                        {log.actorName} · {trip.name}
                        {date.timeShort ? ` · ${date.timeShort}` : ""}
                      </small>
                    </span>
                    {log.amountDeltaMinor !== undefined && (
                      <span className="trekko-row-amount">
                        {formatMinorMoney(
                          log.amountDeltaMinor,
                          log.currency ?? trip.baseCurrency ?? "INR"
                        )}
                      </span>
                    )}
                    <ChevronRightIcon
                      size={16}
                      className="trekko-row-chevron"
                    />
                  </Button>
                )
              })}
            </section>
          ))
        )}
      </div>
      <Dialog
        open={eventOpen}
        onOpenChange={setEventOpen}
        onAfterClose={() => setSelectedEvent(null)}
        title={selectedEvent?.log.summary ?? "Activity details"}
        description={selectedEvent?.trip.name}
        size="sm"
      >
        {({ close }) =>
          selectedEvent && (
            <div className="flex flex-col gap-4">
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">By</dt>
                <dd>{selectedEvent.log.actorName}</dd>
                <dt className="text-muted-foreground">When</dt>
                <dd>
                  {new Date(selectedEvent.log.createdAt).toLocaleString()}
                </dd>
                {selectedEvent.log.amountDeltaMinor !== undefined && (
                  <>
                    <dt className="text-muted-foreground">Amount</dt>
                    <dd>
                      {formatMinorMoney(
                        selectedEvent.log.amountDeltaMinor,
                        selectedEvent.log.currency ??
                          selectedEvent.trip.baseCurrency ??
                          "INR"
                      )}
                    </dd>
                  </>
                )}
              </dl>
              <div className="flex justify-end">
                <Button
                  variant="primary"
                  onClick={() => {
                    setActiveTripId(selectedEvent.trip.id)
                    setActiveTab("expenses")
                    close()
                  }}
                >
                  Open group
                </Button>
              </div>
            </div>
          )
        }
      </Dialog>
      {filtered.length > limit && (
        <div>
          <Button
            variant="outline"
            onClick={() => setLimit((value) => value + 30)}
          >
            Show more activity
          </Button>
        </div>
      )}
    </div>
  )
}
