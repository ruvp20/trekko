import * as React from "react"
import { ArrowDownLeftIcon } from "@/components/icons/arrow-down-left"
import { ArrowUpRightIcon } from "@/components/icons/arrow-up-right"
import { ChevronRightIcon } from "@/components/icons/chevron-right"
import { TrashIcon } from "@/components/icons/trash"
import { KeyIcon } from "@/components/icons/key"
import { Button } from "@/components/button"
import { EmptyState } from "@/components/empty-state"
import { NumberRoll } from "@/components/number-roll"
import { PageHeader } from "@/components/page-header"
import { CompassIcon } from "@/components/icons/compass"
import { ListIcon } from "@/components/icons/list"
import { PlusIcon } from "@/components/icons/plus"
import { UsersIcon } from "@/components/icons/users"
import { getWorkspaceActivity } from "@/lib/workspace-activity"
import { useTrips } from "@/context/trip-context"
import {
  computeFinancialLedger,
  convertMinorUnits,
  formatMinorMoney,
  getDefaultExchangeRate,
  getCurrencyMeta,
  fromMinorUnits,
  minorFactor,
} from "@/lib/expense-engine"
import {
  formatTripDateSpan,
  formatTripMoneyMinor,
  getActiveTripMembers,
} from "@/lib/trip-math"
import type { Trip } from "@/types/trip"

export function HomePage() {
  const {
    trips,
    isOwner,
    setDeleteGroupId,
    currency,
    setActiveTripId,
    setActiveTab,
    setTripModalOpen,
    setJoinModalOpen,
  } = useTrips()
  const groups = React.useMemo(
    () =>
      trips.map((trip) => ({
        trip,
        ledger: computeFinancialLedger(trip),
        memberCount: getActiveTripMembers(trip).length,
      })),
    [trips]
  )
  const activity = React.useMemo(
    () => getWorkspaceActivity(trips).slice(0, 3),
    [trips]
  )
  const { receivable, payable } = groups.reduce(
    (totals, { ledger }) => {
      const rate = getDefaultExchangeRate(ledger.baseCurrency, currency)
      totals.receivable += convertMinorUnits(
        ledger.selfOwedBaseMinor,
        ledger.baseCurrency,
        currency,
        rate
      )
      totals.payable += convertMinorUnits(
        ledger.selfOwesBaseMinor,
        ledger.baseCurrency,
        currency,
        rate
      )
      return totals
    },
    { receivable: 0, payable: 0 }
  )
  const balance = receivable - payable
  const balanceCurrency = getCurrencyMeta(currency)
  const fractionDigits =
    balance % minorFactor(currency) ? balanceCurrency.minorDigits : 0
  const openGroup = (trip: Trip) => {
    setActiveTripId(trip.id)
    setActiveTab("expenses")
  }

  return (
    <div className="trekko-page">
      <PageHeader
        title="Groups"
        condense={false}
        className="trekko-hairline-heading"
        actions={[
          {
            id: "join",
            label: "Join by code",
            primary: true,
            icon: <KeyIcon size={16} />,
            onAction: () => setJoinModalOpen(true),
          },
        ]}
      />

      <section className="trekko-balance" aria-labelledby="overall-balance">
        <div className="trekko-balance-content">
          <h2 id="overall-balance">Overall balance</h2>
          <p
            className={`trekko-balance-value ${balance > 0 ? "money-positive" : balance < 0 ? "money-negative" : ""}`}
          >
            <NumberRoll
              value={fromMinorUnits(balance, currency)}
              locales={balanceCurrency.locale}
              format={{
                style: "currency",
                currency,
                signDisplay: "exceptZero",
                minimumFractionDigits: fractionDigits,
                maximumFractionDigits: fractionDigits,
              }}
              duration={360}
            />
          </p>
          <div className="trekko-balance-breakdown">
            <span>
              <ArrowDownLeftIcon size={16} className="money-positive" /> You’re
              owed <strong>{formatMinorMoney(receivable, currency)}</strong>
            </span>
            <span>
              <ArrowUpRightIcon size={16} className="money-negative" /> You owe{" "}
              <strong>{formatMinorMoney(payable, currency)}</strong>
            </span>
          </div>
        </div>
      </section>

      <div className="trekko-home-columns">
        <section aria-labelledby="trip-groups">
          <div className="trekko-section-heading">
            <h2 id="trip-groups">
              Trip groups <span className="group-count">{groups.length}</span>
            </h2>
            {groups.length > 0 && (
              <Button
                variant="ghost"
                className="trekko-text-action"
                type="button"
                onClick={() => setActiveTab("trips")}
              >
                Manage trips <ChevronRightIcon size={15} />
              </Button>
            )}
          </div>
          <div className="trekko-list-surface">
            {groups.length === 0 ? (
              <EmptyState
                scene="inbox"
                title="Start your first group"
                description="Bring your travel crew together to plan a trip and split expenses."
                illustration={
                  <span className="trekko-tile-icon">
                    <CompassIcon />
                  </span>
                }
                action={{
                  label: "New group",
                  icon: <PlusIcon size={16} />,
                  onAction: () => setTripModalOpen(true),
                }}
                className="trekko-empty-compact"
              />
            ) : (
              <>
                {groups.map(({ trip, ledger, memberCount }) => (
                  <div className="group-row" key={trip.id}>
                    <Button
                      variant="ghost"
                      type="button"
                      className="trekko-list-row"
                      onClick={() => openGroup(trip)}
                    >
                      <span className="trekko-tile-icon">
                        {trip.heroImage ? (
                          <img src={trip.heroImage} alt="" loading="lazy" />
                        ) : (
                          <CompassIcon />
                        )}
                      </span>
                      <span className="trekko-row-copy">
                        <strong>{trip.name}</strong>
                        <small>
                          {formatTripDateSpan(trip.startDate, trip.endDate)}
                          <span className="group-members">
                            {memberCount}{" "}
                            {memberCount === 1 ? "member" : "members"}
                          </span>
                          {trip.archived ? " · Archived" : ""}
                        </small>
                      </span>
                      <span
                        className={`trekko-row-amount ${ledger.selfNetBaseMinor > 0 ? "money-positive" : ledger.selfNetBaseMinor < 0 ? "money-negative" : ""}`}
                      >
                        {ledger.selfNetBaseMinor ? (
                          formatTripMoneyMinor(
                            ledger.selfNetBaseMinor,
                            ledger.baseCurrency,
                            currency,
                            { signed: true }
                          )
                        ) : (
                          <small className="text-settled">Settled up</small>
                        )}
                      </span>
                      {!isOwner(trip) && (
                        <ChevronRightIcon
                          size={17}
                          className="trekko-row-chevron"
                        />
                      )}
                    </Button>
                    {isOwner(trip) && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="group-delete"
                        aria-label={`Delete group ${trip.name}`}
                        title="Delete group"
                        icon={<TrashIcon size={16} />}
                        onClick={() => setDeleteGroupId(trip.id)}
                      />
                    )}
                  </div>
                ))}
                <Button
                  variant="ghost"
                  className="trekko-list-row trekko-list-action"
                  type="button"
                  onClick={() => setTripModalOpen(true)}
                >
                  <PlusIcon size={16} /> New group
                </Button>
              </>
            )}
          </div>
        </section>
        <section aria-labelledby="recent-activity">
          <div className="trekko-section-heading">
            <h2 id="recent-activity">Recent activity</h2>
            {activity.length > 0 && (
              <Button
                variant="ghost"
                className="trekko-text-action"
                type="button"
                onClick={() => setActiveTab("activity")}
              >
                View all <ChevronRightIcon size={15} />
              </Button>
            )}
          </div>
          <div className="trekko-list-surface">
            {activity.length === 0 ? (
              <EmptyState
                scene="inbox"
                title="No activity yet"
                description="Expenses and payments will show up here."
                illustration={
                  <span className="trekko-tile-icon">
                    <ListIcon />
                  </span>
                }
                className="trekko-empty-compact"
              />
            ) : (
              activity.map(({ trip, log }) => (
                <Button
                  variant="ghost"
                  key={`${trip.id}:${log.id}`}
                  type="button"
                  className="trekko-list-row"
                  onClick={() => openGroup(trip)}
                >
                  <span className="trekko-tile-icon">
                    <ListIcon />
                  </span>
                  <span className="trekko-row-copy">
                    <strong>{log.summary}</strong>
                    <small>{trip.name}</small>
                  </span>
                  <ChevronRightIcon size={17} className="trekko-row-chevron" />
                </Button>
              ))
            )}
          </div>
          <Button
            variant="ghost"
            type="button"
            className="trekko-related-link"
            onClick={() => setActiveTab("people")}
          >
            <UsersIcon size={16} /> See people and balances{" "}
            <ChevronRightIcon size={15} />
          </Button>
        </section>
      </div>
    </div>
  )
}
