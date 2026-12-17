import { useState } from "react"
import {
  ArrowRight,
  ArrowDown,
  MapPin,
  Wallet,
  Users,
  CalendarDays,
  CheckCircle2,
  ReceiptText,
  Check,
  Coffee,
  Plane,
  TrainFront,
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

export function LandingPage({ preview = false }: { preview?: boolean }) {
  const returnToApp = () => window.location.assign("/")
  const {
    setLoginModalOpen,
    setJoinModalOpen,
    continueLocalOffline,
    canInstallPWA,
    promptInstallPWA,
    pendingJoinCode,
  } = useTrips()
  return (
    <div className="trekko-landing">
      <header>
        <span className="trekko-brand !cursor-default !self-auto">
          <span className="trekko-brand-mark">
            <CompassIcon />
          </span>
          trekko<span>.</span>
        </span>
        <nav aria-label="Get started">
          <ThemeToggle />
          {preview ? (
            <Button variant="outline" onClick={returnToApp}>
              Open app
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => setJoinModalOpen(true)}>
                Join by code
              </Button>
              <Button variant="outline" onClick={() => setLoginModalOpen(true)}>
                Sign in
              </Button>
            </>
          )}
        </nav>
      </header>
      <main>
        <div className="product-hero">
          <section className="travel-hero">
            <div className="hero-note">
              <CheckCircle2 size={16} /> Free to use · Works offline
            </div>
            {pendingJoinCode && (
              <button
                className="mb-4 cursor-pointer text-primary"
                onClick={() => setLoginModalOpen(true)}
              >
                Sign in to join {pendingJoinCode} →
              </button>
            )}
            <h1>
              One trip.
              <br />
              One shared <em>tab.</em>
            </h1>
            <p>
              Plan each day, split expenses and track who owes what. Trekko
              keeps the whole group on the same page, even offline.
            </p>
            <div className="hero-actions">
              <Button
                size="lg"
                trailingIcon={<ArrowRight size={17} />}
                onClick={preview ? returnToApp : continueLocalOffline}
              >
                {preview ? "Open app" : "Start offline"}
              </Button>
              <Button
                size="lg"
                variant="secondary"
                trailingIcon={<ArrowDown size={16} />}
                onClick={() => {
                  const demo = document.getElementById("demo")
                  const field = demo?.querySelector("input")
                  const target =
                    field ??
                    demo?.querySelector<HTMLButtonElement>(
                      "button[aria-pressed]"
                    )
                  target?.focus({ preventScroll: true })
                  field?.select()
                  demo?.scrollIntoView({
                    block: "center",
                    behavior: window.matchMedia(
                      "(prefers-reduced-motion: reduce)"
                    ).matches
                      ? "instant"
                      : "smooth",
                  })
                }}
              >
                Try live demo
              </Button>
            </div>
          </section>
          <SplitDemo />
        </div>
        <section className="product-features" aria-label="What Trekko does">
          <article>
            <Wallet />
            <h2>Split your way</h2>
            <p>
              Divide a bill equally, by shares, by percentage or item by item.
            </p>
          </article>
          <article>
            <Users />
            <h2>Settle up</h2>
            <p>
              See who owes whom and record partial payments as they come in.
            </p>
          </article>
          <article>
            <CalendarDays />
            <h2>Plan each day</h2>
            <p>
              Order your stops, share packing lists and link spending to the
              itinerary.
            </p>
          </article>
        </section>
        <div className="travel-map">
          <Globe className="travel-globe" />
          <svg className="flight-line" viewBox="0 0 960 375" aria-hidden>
            <path
              d="M110 170 C230 -30 380 280 685 87 S880 142 825 227"
              stroke="currentColor"
              strokeWidth="2"
              strokeDasharray="6 7"
              fill="none"
            />
            <Plane
              x="661"
              y="66"
              width="45"
              height="45"
              fill="currentColor"
              strokeWidth="1"
              transform="rotate(12 684 88)"
            />
          </svg>
          <div className="travel-ticket">
            <TrainFront />
            <div>
              Train to Goa<b>₹1,800</b>
            </div>
          </div>
          <div className="travel-ticket">
            <Coffee />
            <div>
              Beach café<b>₹640</b>
            </div>
          </div>
        </div>
      </main>
      <footer>
        <span>trekko.</span>
        {canInstallPWA && (
          <Button variant="outline" onClick={() => void promptInstallPWA()}>
            Install app
          </Button>
        )}
        <Button
          variant="primary"
          onClick={preview ? returnToApp : continueLocalOffline}
        >
          {preview ? "Open app" : "Start offline"}
        </Button>
      </footer>
    </div>
  )
}
