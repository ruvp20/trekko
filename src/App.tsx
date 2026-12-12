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

function ActiveScreen() {
  const { activeTab } = useTrips();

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
    <div key={activeTab} className="trekko-page-enter">
      {screen}
    </div>
  );
}

function AppContent() {
  const { isAuthenticated } = useTrips();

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

  return (
    <>
      {isAuthenticated ? (
        <AppShell>
          <ActiveScreen />
        </AppShell>
      ) : (
        <LandingPage />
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
