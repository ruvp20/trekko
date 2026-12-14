import * as React from "react";
import { Button } from "@/components/button";
import type { GlobeMarker } from "@/components/ui/3d-globe";
import { ArrowUpRightIcon } from "@/components/icons/arrow-up-right";

const Globe3D = React.lazy(() => import("@/components/ui/3d-globe"));
import { SparklesIcon } from "@/components/icons/sparkles";
import { UsersIcon } from "@/components/icons/users";
import { toast } from "@/components/toast-stack";
import { useTrips } from "@/context/trip-context";

const BRAND_LETTERS = ["t", "r", "e", "k", "k", "o", "."];

const LANDING_TRIP_MARKERS: GlobeMarker[] = [
  {
    lat: 15.2993,
    lng: 74.124,
    src: "https://images.unsplash.com/photo-1614082242765-7c98ca0f3df3?auto=format&fit=crop&w=160&q=80",
    label: "Goa Escape",
  },
  {
    lat: 35.0116,
    lng: 135.7681,
    src: "https://images.unsplash.com/photo-1545569341-9eb8b30979d9?auto=format&fit=crop&w=160&q=80",
    label: "Kyoto Autumn",
  },
  {
    lat: 46.0207,
    lng: 7.7491,
    src: "https://images.unsplash.com/photo-1531743579253-fa8d52993ba5?auto=format&fit=crop&w=160&q=80",
    label: "Zermatt Snow",
  },
];

export function LandingPage() {
  const {
    setLoginModalOpen,
    setJoinModalOpen,
    continueLocalOffline,
    canInstallPWA,
    promptInstallPWA,
    pendingJoinCode,
  } = useTrips();

  return (
    <div
      className="relative flex min-h-dvh flex-col overflow-x-clip text-[#F6F7F4]"
      style={{
        backgroundImage:
          "radial-gradient(circle at 76% 32%, rgba(47, 166, 119, 0.22), transparent 46%), radial-gradient(circle at 18% 82%, rgba(233, 180, 92, 0.14), transparent 48%), linear-gradient(155deg, #06402B 0%, #074C33 52%, #032619 100%)",
      }}
    >
      <header className="relative z-20 mx-auto flex min-h-16 w-full max-w-6xl items-center justify-between px-4 pt-[env(safe-area-inset-top)] sm:px-6">
        <span className="font-heading text-[26px] font-bold tracking-[-0.04em] text-[#F6F7F4]">
          trekko<span className="text-[#E9B45C]">.</span>
        </span>

        <div className="flex items-center gap-2">
          {canInstallPWA && (
            <Button
              variant="ghost"
              size="sm"
              icon={<SparklesIcon size={14} />}
              onClick={() => void promptInstallPWA()}
              className="!text-[#F6F7F4]/90 hover:!bg-white/12 hover:!text-white"
            >
              Install app
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setLoginModalOpen(true)}
            className="!bg-[#F6F7F4] !text-[#06402B] font-semibold hover:!bg-white"
          >
            Login
          </Button>
        </div>
      </header>

      <main className="relative z-10 mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 items-center gap-6 px-4 py-8 sm:px-6 lg:grid-cols-12 lg:gap-10">
        <div className="flex flex-col items-start gap-6 lg:col-span-6">
          {pendingJoinCode && (
            <div
              className="trekko-stagger inline-flex items-center gap-2 rounded-full border border-[#E9B45C]/45 bg-[#E9B45C]/15 px-3.5 py-1.5 text-[12px] font-medium text-[#FCE7B8] backdrop-blur-md"
              style={{ "--stagger": 1 } as React.CSSProperties}
            >
              Invite code <strong>{pendingJoinCode}</strong> ready after login
            </div>
          )}

          <div>
            <h1
              aria-label="trekko."
              className="font-heading text-[66px] sm:text-[84px] lg:text-[96px] font-bold leading-[0.95] tracking-[-0.05em] select-none"
            >
              {BRAND_LETTERS.map((ch, idx) => (
                <span
                  key={`${ch}-${idx}`}
                  className={`trekko-letter ${ch === "." ? "text-[#E9B45C]" : "text-[#F6F7F4]"}`}
                  style={{ animationDelay: `${idx * 60}ms` }}
                >
                  {ch}
                </span>
              ))}
            </h1>
            <p
              className="trekko-stagger mt-4 max-w-md text-[15px] sm:text-[16px] leading-relaxed text-[#F6F7F4]/80"
              style={{ "--stagger": 3 } as React.CSSProperties}
            >
              Your calm trip companion for routes, 6-character crew invites, and effortless
              expense splits — built to sync to the cloud and work offline as a PWA.
            </p>
          </div>

          <div
            className="trekko-stagger flex flex-wrap items-center gap-3 pt-1"
            style={{ "--stagger": 5 } as React.CSSProperties}
          >
            <Button
              variant="secondary"
              size="lg"
              icon={<ArrowUpRightIcon size={16} />}
              onClick={() => setLoginModalOpen(true)}
              className="!bg-[#F6F7F4] !text-[#06402B] font-semibold shadow-[0_12px_30px_rgba(0,0,0,0.2)] hover:!bg-white"
            >
              Login
            </Button>

            <Button
              variant="outline"
              size="lg"
              icon={<UsersIcon size={15} />}
              onClick={() => setJoinModalOpen(true)}
              className="!border-white/30 !bg-white/10 !text-[#F6F7F4] hover:!bg-white/18 hover:!text-white"
            >
              Join by 6-character code
            </Button>

            <button
              type="button"
              onClick={continueLocalOffline}
              className="ml-1 text-[13px] font-medium text-[#F6F7F4]/75 underline-offset-4 transition-colors hover:text-[#F6F7F4] hover:underline cursor-pointer"
            >
              Use offline locally
            </button>
          </div>
        </div>

        <div
          className="trekko-stagger flex flex-col items-center justify-center lg:col-span-6"
          style={{ "--stagger": 2 } as React.CSSProperties}
        >
          <React.Suspense
            fallback={
              <div className="grid h-[380px] sm:h-[460px] lg:h-[520px] w-full place-items-center text-[13px] text-[#F6F7F4]/70">
                Loading globe…
              </div>
            }
          >
            <Globe3D
              className="h-[380px] sm:h-[460px] lg:h-[520px] w-full"
              markers={LANDING_TRIP_MARKERS}
              config={{
                atmosphereColor: "#6CD1A5",
                atmosphereIntensity: 0.35,
                atmosphereBlur: 2.6,
                bumpScale: 4,
                autoRotateSpeed: 0.55,
                pauseOnHover: true,
                showParticles: true,
                particleGlow: 0.75,
              }}
              onMarkerClick={(marker) => {
                if (marker.label) {
                  toast(`${marker.label} — Log in or use offline to start planning`);
                }
              }}
            />
          </React.Suspense>
        </div>
      </main>
    </div>
  );
}
