import * as React from "react";
import { Toaster } from "@/components/toast-stack";
import { AppShell } from "@/components/planner/app-shell";
import {
  AddExpenseDialog,
  CreateTripDialog,
  JoinTripDialog,
  LoginDialog,
} from "@/components/planner/modals";
import { TripProvider, useTrips } from "@/context/trip-context";
import { ExpensesPage } from "@/pages/expenses-page";
import { HomePage } from "@/pages/home-page";
import { LandingPage } from "@/pages/landing-page";
import { PlanPage } from "@/pages/plan-page";
import { TripsPage } from "@/pages/trips-page";
import { YouPage } from "@/pages/you-page";

class RenderErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="p-8 font-mono text-sm text-destructive">
          <h1>Something went wrong</h1>
          <pre>{this.state.error.message}</pre>
        </div>
      );
    }
    return this.props.children;
  }
}

const TAB_ORDER = ["home", "trips", "plan", "expenses", "you"] as const;

function ActiveScreen() {
  const { activeTab } = useTrips();
  const [prevTab, setPrevTab] = React.useState(activeTab);
  const [dir, setDir] = React.useState<"fwd" | "back">("fwd");

  if (activeTab !== prevTab) {
    const prevIdx = TAB_ORDER.indexOf(prevTab);
    const nextIdx = TAB_ORDER.indexOf(activeTab);
    setPrevTab(activeTab);
    setDir(nextIdx >= prevIdx ? "fwd" : "back");
  }

  let screen: React.ReactNode;
  switch (activeTab) {
    case "home":
      screen = <HomePage />;
      break;
    case "trips":
      screen = <TripsPage />;
      break;
    case "plan":
      screen = <PlanPage />;
      break;
    case "expenses":
      screen = <ExpensesPage />;
      break;
    case "you":
      screen = <YouPage />;
      break;
  }

  return (
    <div
      key={activeTab}
      className={dir === "fwd" ? "trekko-page-enter" : "trekko-page-enter-back"}
    >
      {screen}
    </div>
  );
}

function AppContent() {
  const { isAuthenticated } = useTrips();
  const [transitionPhase, setTransitionPhase] = React.useState<"idle" | "opening" | "closing">("idle");
  const [seenAuth, setSeenAuth] = React.useState(isAuthenticated);
  const [resuming, setResuming] = React.useState(false);

  if (isAuthenticated !== seenAuth) {
    setSeenAuth(isAuthenticated);
    setTransitionPhase(isAuthenticated ? "opening" : "closing");
  }

  React.useEffect(() => {
    if (transitionPhase === "idle") return;
    const timer = window.setTimeout(() => setTransitionPhase("idle"), 520);
    return () => window.clearTimeout(timer);
  }, [transitionPhase]);

  React.useEffect(() => {
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = performance.now();
      } else if (hiddenAt > 0 && performance.now() - hiddenAt > 1500) {
        hiddenAt = 0;
        setResuming(true);
      }
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) setResuming(true);
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  React.useEffect(() => {
    const bgColor = isAuthenticated ? "#f6f7f4" : "#06402B";
    const statusStyle = isAuthenticated ? "default" : "black-translucent";

    let themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!themeMeta) {
      themeMeta = document.createElement("meta");
      themeMeta.name = "theme-color";
      document.head.appendChild(themeMeta);
    }
    themeMeta.content = bgColor;

    let appleMeta = document.querySelector<HTMLMetaElement>(
      'meta[name="apple-mobile-web-app-status-bar-style"]'
    );
    if (!appleMeta) {
      appleMeta = document.createElement("meta");
      appleMeta.name = "apple-mobile-web-app-status-bar-style";
      document.head.appendChild(appleMeta);
    }
    appleMeta.content = statusStyle;

    document.documentElement.style.backgroundColor = bgColor;
    document.body.style.backgroundColor = bgColor;
  }, [isAuthenticated]);

  const resumeClass = resuming ? "trekko-app-resume" : "";

  return (
    <>
      {isAuthenticated ? (
        <>
          {transitionPhase === "opening" && (
            <div
              inert
              aria-hidden="true"
              className="trekko-landing-exit pointer-events-none fixed inset-0 z-0 overflow-hidden"
            >
              <LandingPage />
            </div>
          )}
          <div
            className={`relative z-10 trekko-app-enter ${resumeClass}`}
            onAnimationEnd={() => {
              if (resuming) setResuming(false);
            }}
          >
            <AppShell>
              <ActiveScreen />
            </AppShell>
          </div>
        </>
      ) : (
        <>
          <div
            className={`relative z-0 trekko-landing-enter ${resumeClass}`}
            onAnimationEnd={() => {
              if (resuming) setResuming(false);
            }}
          >
            <LandingPage />
          </div>
          {transitionPhase === "closing" && (
            <div
              inert
              aria-hidden="true"
              className="trekko-app-exit pointer-events-none fixed inset-0 z-30 overflow-hidden"
            >
              <AppShell>
                <ActiveScreen />
              </AppShell>
            </div>
          )}
        </>
      )}
      <AddExpenseDialog />
      <CreateTripDialog />
      <JoinTripDialog />
      <LoginDialog />
      <Toaster position="bottom-right" className="max-md:!bottom-[84px]" />
    </>
  );
}

export function App() {
  return (
    <RenderErrorBoundary>
      <TripProvider>
        <AppContent />
      </TripProvider>
    </RenderErrorBoundary>
  );
}

export default App;
