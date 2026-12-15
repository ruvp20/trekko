import { Button } from "@/components/button"
import { ThemeToggle } from "@/components/theme-toggle"
import { ArrowUpRightIcon } from "@/components/icons/arrow-up-right"
import { CompassIcon } from "@/components/icons/compass"
import { useTrips } from "@/context/trip-context"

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
      <header className="trekko-landing-header">
        <span className="trekko-brand !cursor-default !self-auto">
          <span className="trekko-brand-mark">
            <CompassIcon />
          </span>
          trekko<span>.</span>
        </span>
        <div className="flex items-center gap-2">
          {canInstallPWA && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void promptInstallPWA()}
            >
              Install app
            </Button>
          )}
          <ThemeToggle variant="outline" />
          <Button
            variant="outline"
            size="md"
            onClick={() => setLoginModalOpen(true)}
          >
            Sign in
          </Button>
        </div>
      </header>

      <main className="trekko-landing-main">
        <div className="trekko-landing-copy">
          {pendingJoinCode && (
            <div className="mb-4 w-fit rounded-lg bg-secondary px-3 py-2 text-sm text-primary">
              Invite <strong>{pendingJoinCode}</strong> is ready after sign-in.
            </div>
          )}
          <h1>trekko.</h1>
          <p>
            Your calm trip companion for routes, 6-character crew invites, and
            effortless expense splits — built to sync to the cloud and work
            offline as a PWA.
          </p>
          <div className="trekko-landing-actions">
            <Button
              variant="primary"
              size="lg"
              trailingIcon={<ArrowUpRightIcon size={16} />}
              onClick={continueLocalOffline}
            >
              Use offline locally
            </Button>
            <Button
              variant="outline"
              size="lg"
              onClick={() => setJoinModalOpen(true)}
            >
              Join by code
            </Button>
          </div>
        </div>
        <div className="trekko-landing-photo" aria-hidden="true" />
      </main>
    </div>
  )
}
