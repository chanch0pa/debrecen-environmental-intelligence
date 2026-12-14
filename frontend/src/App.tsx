import { Component, Suspense, lazy, type ReactNode } from "react";
import { Link, Route, Routes } from "react-router-dom";
import { AppProvider } from "./hooks/AppContext";
import { Layout } from "./components/Layout";
import { Loading, PageHeader } from "./components/ui";
import OverviewPage from "./pages/Overview";

const MapPage = lazy(() => import("./pages/MapPage"));
const HistoryPage = lazy(() => import("./pages/History"));
const WeatherPage = lazy(() => import("./pages/Weather"));
const QualityPage = lazy(() => import("./pages/Quality"));
const AnomaliesPage = lazy(() => import("./pages/Anomalies"));
const ComparePage = lazy(() => import("./pages/Compare"));
const StationsPage = lazy(() => import("./pages/Stations"));
const ReportsPage = lazy(() => import("./pages/Reports"));
const SourcesPage = lazy(() => import("./pages/Sources"));

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div role="alert" className="rounded-xl border border-crit/30 bg-crit/10 p-5 text-[13px] text-crit">
          <p className="">This page failed to render.</p>
          <p className="mt-1">{this.state.error.message}</p>
          <button type="button" className="pressable mt-3 rounded-lg bg-panel px-3 py-1.5 ring-1 ring-crit/40" onClick={() => this.setState({ error: null })}>Try again</button>
        </div>
      );
    }
    return this.props.children;
  }
}

function NotFound() {
  return (
    <div>
      <PageHeader title="Page not found" description="The requested page does not exist." />
      <Link to="/" className="text-[13px] text-accent-ink hover:underline">Go to the overview</Link>
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <Layout>
        <ErrorBoundary>
          <Suspense fallback={<Loading height={320} />}>
            <Routes>
              <Route path="/" element={<OverviewPage />} />
              <Route path="/map" element={<MapPage />} />
              <Route path="/history" element={<HistoryPage />} />
              <Route path="/weather" element={<WeatherPage />} />
              <Route path="/quality" element={<QualityPage />} />
              <Route path="/anomalies" element={<AnomaliesPage />} />
              <Route path="/compare" element={<ComparePage />} />
              <Route path="/stations" element={<StationsPage />} />
              <Route path="/reports" element={<ReportsPage />} />
              <Route path="/sources" element={<SourcesPage />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </Layout>
    </AppProvider>
  );
}
