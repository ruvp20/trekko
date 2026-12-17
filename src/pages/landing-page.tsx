import { useEffect, useState } from "react"
import {
  ArrowRight,
  ArrowDown,
  MapPin,
  Wallet,
  Users,
  CalendarDays,
  ReceiptText,
  Check,
} from "lucide-react"
import { AvatarGroup } from "@/components/avatar"
import { SegmentedControl } from "@/components/segmented-control"
import { Button } from "@/components/button"
import { ThemeToggle } from "@/components/theme-toggle"
import { CompassIcon } from "@/components/icons/compass"
import { Globe } from "@/components/ui/globe"
import { useTrips } from "@/context/trip-context"
import {
  calculateSplitAllocations,
  formatMinorMoney,
} from "@/lib/expense-engine"
import "./landing.css"

const crew = ["You", "Riya", "Dev", "Sam"]

const stops = [
  ["10:00", "Train to Goa"],
  ["14:00", "Check in at Panjim"],
  ["17:30", "Miramar Beach"],
  ["20:00", "Dinner by the sea"],
]
function SplitDemo() {
  const [visited, setVisited] = useState(["Train to Goa"])
  const [preview, setPreview] = useState("split")
  const [paid, setPaid] = useState<string[]>([])
  const [amount, setAmount] = useState("2400")
  const [included, setIncluded] = useState(crew)
  const total = Math.round(Number(amount) * 100)
  const valid = /^\d{1,7}(\.\d{0,2})?$/.test(amount) && total > 0
  const split = valid
    ? calculateSplitAllocations({
        totalOriginalMinor: total,
        originalCurrency: "INR",
        baseCurrency: "INR",
        exchangeRate: 1,
        splitMethod: "equal",
        payers: [{ memberId: "You", paidOriginalMinor: total }],
        participantIds: included,
      })
    : null
  const settling = preview === "settle"
  const debtors = included.filter(
    (person) =>
      person !== "You" && (split?.allocatedOriginalByMember[person] ?? 0) > 0
  )
  const remaining = debtors.reduce(
    (sum, name) =>
      sum +
      (paid.includes(name) ? 0 : (split?.allocatedOriginalByMember[name] ?? 0)),
    0
  )
  return (
    <section
      id="demo"
      tabIndex={-1}
      className="product-demo"
      aria-label="Interactive trip demo"
    >
      <div className="demo-title">
        <span>
          <MapPin size={16} /> Goa weekend
        </span>
        <small>Live demo</small>
      </div>
      <div className="demo-summary trekko-balance">
        <div>
          <small>
            {preview === "plan" ? "Today’s itinerary" : "You’re owed"}
          </small>
          <strong aria-live="polite">
            {preview === "plan"
              ? `${visited.length} of ${stops.length} stops`
              : valid
                ? formatMinorMoney(remaining)
                : "—"}
          </strong>
        </div>
        <AvatarGroup people={crew.map((name) => ({ name }))} size="sm" />
      </div>
      <SegmentedControl
        label="Demo preview"
        block
        size="md"
        value={preview}
        onValueChange={setPreview}
        options={[
          { label: "Split a bill", value: "split" },
          { label: "Settle up", value: "settle" },
          { label: "Plan", value: "plan" },
        ]}
      />
      <div
        className="demo-receipt motion-safe:animate-[ui-fade-up_250ms_ease-out]"
        key={preview}
      >
        {preview === "plan" ? (
          <>
            <h3>Day 1 · Arrival in Goa</h3>
            {stops.map(([time, name]) => (
              <button
                key={name}
                aria-pressed={visited.includes(name)}
                onClick={() =>
                  setVisited(
                    visited.includes(name)
                      ? visited.filter((stop) => stop !== name)
                      : [...visited, name]
                  )
                }
              >
                <span>{visited.includes(name) && <Check size={14} />}</span>
                {name}
                <time className="ml-auto text-muted-foreground">{time}</time>
              </button>
            ))}
            <output>
              {visited.length === stops.length
                ? "Day complete"
                : "Check off a stop to update your plan."}
            </output>
          </>
        ) : settling ? (
          <>
            <h3 className="mb-3 text-xl font-bold">
              Dinner in Goa · {valid ? formatMinorMoney(total) : "—"}
            </h3>
            {!valid ? (
              <p>Enter a valid bill in Split a bill.</p>
            ) : !debtors.length ? (
              <p>You covered your own share. No repayments are due.</p>
            ) : (
              debtors.map((name) => (
                <button
                  key={name}
                  aria-pressed={paid.includes(name)}
                  onClick={() =>
                    setPaid(
                      paid.includes(name)
                        ? paid.filter((person) => person !== name)
                        : [...paid, name]
                    )
                  }
                >
                  <span>{paid.includes(name) && <Check size={14} />}</span>
                  {name}
                  <strong className="ml-auto">
                    {paid.includes(name)
                      ? "Paid"
                      : formatMinorMoney(
                          split!.allocatedOriginalByMember[name]
                        )}
                  </strong>
                </button>
              ))
            )}
            <output aria-live="polite">
              Still owed <b>{valid ? formatMinorMoney(remaining) : "—"}</b>
            </output>
          </>
        ) : (
          <>
            <label>
              <span>
                <ReceiptText size={16} /> Dinner total
              </span>
              <span className="flex items-center gap-2 text-2xl font-semibold">
                ₹
                <input
                  inputMode="decimal"
                  aria-invalid={!valid}
                  value={amount}
                  onChange={(e) => {
                    setPaid([])
                    setAmount(e.target.value)
                  }}
                />
              </span>
            </label>
            {!valid && (
              <p role="alert">
                Enter a positive amount under ₹1 crore with up to two decimal
                places.
              </p>
            )}
            {crew.map((name) => {
              const checked = included.includes(name)
              return (
                <button
                  key={name}
                  aria-pressed={checked}
                  disabled={checked && included.length === 1}
                  onClick={() => {
                    setPaid([])
                    setIncluded(
                      crew.filter((person) =>
                        person === name ? !checked : included.includes(person)
                      )
                    )
                  }}
                >
                  <span>{checked && <Check size={14} />}</span>
                  {name}
                  <strong className="ml-auto">
                    {checked && split
                      ? formatMinorMoney(split.allocatedOriginalByMember[name])
                      : "—"}
                  </strong>
                </button>
              )
            })}
            <output aria-live="polite">
              Your share{" "}
              <b>
                {split
                  ? formatMinorMoney(split.allocatedOriginalByMember.You ?? 0)
                  : "—"}
              </b>
            </output>
          </>
        )}
      </div>
    </section>
  )
}

const chapters = [
  { id: "welcome", label: "Overview" },
  { id: "try-trekko", label: "Live demo" },
  { id: "trip-tools", label: "Features" },
  { id: "get-started", label: "Get started" },
] as const

function ChapterRail() {
  const [active, setActive] = useState<string>(chapters[0].id)

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.find((entry) => entry.isIntersecting)
        if (visible) setActive(visible.target.id)
      },
      { rootMargin: "-45% 0px -45% 0px" }
    )
    for (const { id } of chapters) {
      const section = document.getElementById(id)
      if (section) observer.observe(section)
    }
    return () => observer.disconnect()
  }, [])

  return (
    <nav className="chapter-rail" aria-label="On this page">
      {chapters.map(({ id, label }) => (
        <a
          key={id}
          href={`#${id}`}
          aria-current={active === id ? "location" : undefined}
        >
          <span>{label}</span>
        </a>
      ))}
    </nav>
  )
}

export function LandingPage({ preview = false }: { preview?: boolean }) {
  const {
    setLoginModalOpen,
    setJoinModalOpen,
    continueLocalOffline,
    canInstallPWA,
    promptInstallPWA,
    pendingJoinCode,
  } = useTrips()
  const enterApp = preview
    ? () => window.location.assign("/")
    : continueLocalOffline
  const entryLabel = preview ? "Open app" : "Start offline"

  function showDemo() {
    const demo = document.getElementById("demo")
    demo?.focus({ preventScroll: true })
    demo?.scrollIntoView({
      block: "center",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    })
  }

  return (
    <div className="trekko-landing">
      <header className="landing-header">
        <a href="#welcome" className="trekko-brand">
          <span className="trekko-brand-mark">
            <CompassIcon />
          </span>
          trekko<span>.</span>
        </a>
        <nav aria-label="Account access">
          <ThemeToggle />
          {preview ? (
            <Button variant="outline" onClick={enterApp}>
              {entryLabel}
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => setJoinModalOpen(true)}>
                Join by code
              </Button>
              <Button variant="primary" onClick={() => setLoginModalOpen(true)}>
                Sign in
              </Button>
            </>
          )}
        </nav>
      </header>
      <ChapterRail />
      <main>
        <section id="welcome" className="landing-hero">
          <div className="travel-map" aria-hidden="true">
            <div className="globe-orbit" />
            <div className="globe-halo" />
            <Globe className="travel-globe" />
            <span className="globe-location">
              <MapPin size={13} /> Next trip: Goa
            </span>
          </div>
          <div className="landing-content travel-hero">
            <h1>
              Go somewhere.
              <br />
              <em>Go together.</em>
            </h1>
            <p>
              Plan the trip, share the costs and settle up as you go. Everything
              stays with the group, even when you’re offline.
            </p>
            <div className="hero-actions">
              <Button
                size="lg"
                trailingIcon={<ArrowRight size={17} />}
                onClick={enterApp}
              >
                {entryLabel}
              </Button>
              <Button
                size="lg"
                variant="outline"
                trailingIcon={<ArrowDown size={16} />}
                onClick={showDemo}
              >
                Try live demo
              </Button>
            </div>
            {pendingJoinCode && (
              <Button variant="link" onClick={() => setLoginModalOpen(true)}>
                Sign in to join {pendingJoinCode} →
              </Button>
            )}
          </div>
        </section>
        <section
          id="try-trekko"
          className="landing-content demo-chapter"
          aria-labelledby="demo-heading"
        >
          <div className="chapter-copy">
            <h2 id="demo-heading">
              One weekend.
              <br />
              <em>One shared tab.</em>
            </h2>
            <p>
              Try a sample trip to Goa. Change the dinner bill, mark a repayment
              or check off a stop on the itinerary.
            </p>
          </div>
          <SplitDemo />
        </section>
        <section
          id="trip-tools"
          className="landing-content tools-chapter"
          aria-labelledby="tools-heading"
        >
          <div className="chapter-copy">
            <h2 id="tools-heading">From the first plan to the last payment.</h2>
          </div>
          <div className="product-features">
            <article>
              <CalendarDays />
              <h3>Plan each day</h3>
              <p>
                Arrange stops, share packing lists and connect spending to the
                itinerary.
              </p>
            </article>
            <article>
              <Wallet />
              <h3>Split your way</h3>
              <p>
                Divide bills equally, by shares, by percentage or item by item.
              </p>
            </article>
            <article>
              <Users />
              <h3>Settle up</h3>
              <p>See who owes whom and record full or partial repayments.</p>
            </article>
          </div>
        </section>
        <section id="get-started" className="landing-content landing-invite">
          <h2>Where are you headed next?</h2>
          <div className="hero-actions">
            <Button
              size="lg"
              onClick={enterApp}
              trailingIcon={<ArrowRight size={16} />}
            >
              {entryLabel}
            </Button>
            {canInstallPWA && (
              <Button
                size="lg"
                variant="outline"
                onClick={() => void promptInstallPWA()}
              >
                Install app
              </Button>
            )}
          </div>
        </section>
      </main>
      <footer className="landing-content">
        <a href="#welcome">trekko.</a>
        <a href="#welcome">Back to top ↑</a>
      </footer>
    </div>
  )
}
