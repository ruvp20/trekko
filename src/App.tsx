import * as React from "react";
import { Toaster } from "@/components/toast-stack";
import { AppShell } from "@/components/planner/app-shell";
import {
  AddExpenseDialog,
  CreateTripDialog,
  JoinTripDialog,
} from "@/components/planner/modals";
import { TripProvider, useTrips } from "@/context/trip-context";
import { ExpensesPage } from "@/pages/expenses-page";
import { HomePage } from "@/pages/home-page";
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

  switch (activeTab) {
    case "home":
      return <HomePage />;
    case "trips":
      return <TripsPage />;
    case "plan":
      return <PlanPage />;
    case "expenses":
      return <ExpensesPage />;
    case "you":
      return <YouPage />;
  }
}

export function App() {
  return (
    <RenderErrorBoundary>
      <TripProvider>
        <AppShell>
          <ActiveScreen />
        </AppShell>
        <AddExpenseDialog />
        <CreateTripDialog />
        <JoinTripDialog />
        <Toaster position="bottom-right" />
      </TripProvider>
    </RenderErrorBoundary>
  );
}

export default App;
