import { useState } from "react"
import {
  ArrowRight,
  ArrowDown,
  Check,
  Coffee,
  Plane,
  TrainFront,
} from "lucide-react"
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

function SplitDemo() {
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
  return (
    <section id="demo" className="split-demo" aria-labelledby="demo-title">
      <div>
        <span className="text-sm font-semibold text-primary">Live demo</span>
        <h2 id="demo-title">Who’s in for dinner?</h2>
        <p>
          You paid for dinner in Goa. Change the bill or tap a name to see how
          much each friend owes you.
        </p>
      </div>
      <div className="demo-receipt">
        <label>
          Dinner total
          <span className="flex items-center gap-2 text-2xl font-semibold">
            ₹
            <input
              inputMode="decimal"
              aria-invalid={!valid}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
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
              onClick={() =>
                setIncluded(
                  crew.filter((person) =>
                    person === name ? !checked : included.includes(person)
                  )
                )
              }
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
          You get back{" "}
          <b>
            {split
              ? formatMinorMoney(
                  total - (split.allocatedOriginalByMember.You ?? 0)
                )
              : "—"}
          </b>
        </output>
      </div>
    </section>
  )
}

export function LandingPage() {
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
          <Button variant="ghost" onClick={() => setJoinModalOpen(true)}>
            Join by code
          </Button>
          <Button variant="outline" onClick={() => setLoginModalOpen(true)}>
            Sign in
          </Button>
        </nav>
      </header>
      <main>
        <section className="travel-hero">
          {pendingJoinCode && (
            <button
              className="mb-4 cursor-pointer text-primary"
              onClick={() => setLoginModalOpen(true)}
            >
              Sign in to join {pendingJoinCode} →
            </button>
          )}
          <h1>
            Travel together.
            <br />
            <em>
              Split the bill.
              <svg viewBox="0 0 360 18" aria-hidden>
                <path
                  d="M3 15 Q157 -4 353 10 Q287 9 228 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="4"
                  strokeLinecap="round"
                />
              </svg>
            </em>
          </h1>
          <p>
            Plan your trip, track shared expenses, and see who owes what. Even
            when you’re offline.
          </p>
          <div className="flex justify-center gap-3">
            <Button
              size="lg"
              trailingIcon={<ArrowRight size={17} />}
              onClick={continueLocalOffline}
            >
              Start offline
            </Button>
            <Button
              size="lg"
              variant="secondary"
              trailingIcon={<ArrowDown size={16} />}
              onClick={() =>
                document
                  .getElementById("demo")
                  ?.scrollIntoView({ block: "center" })
              }
            >
              Try the demo
            </Button>
          </div>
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
        <SplitDemo />
      </main>
      <footer>
        <span>trekko.</span>
        {canInstallPWA && (
          <Button variant="outline" onClick={() => void promptInstallPWA()}>
            Install app
          </Button>
        )}
        <Button variant="primary" onClick={continueLocalOffline}>
          Start offline
        </Button>
      </footer>
    </div>
  )
}
