import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi, afterEach } from "vitest";
import App from "../App";
import { anomalyDetail, anomalyEvent, baseRoutes, mapData, mockApi } from "./fixtures";

function renderAt(path: string) {
  return render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
}

afterEach(() => vi.unstubAllGlobals());

describe("Overview dashboard", () => {
  it("renders pollutant cards with real values and explicit unavailability", async () => {
    mockApi(baseRoutes());
    renderAt("/");
    const no2 = await screen.findByTestId("card-no2");
    expect(within(no2).getByText("9.40")).toBeInTheDocument();
    expect(within(no2).getByText("µg/m³")).toBeInTheDocument();
    expect(within(no2).getByText("Current")).toBeInTheDocument();
    const pm25 = screen.getByTestId("card-pm25");
    expect(within(pm25).getByText("No valid measurement currently available.")).toBeInTheDocument();
    expect(screen.getByText("driven by", { exact: false })).toHaveTextContent("driven by NO₂");
    // Station, source and reference details live in the card's details popover.
    await userEvent.click(within(no2).getByRole("button", { name: "Details for NO₂" }));
    const details = within(no2).getByRole("dialog", { name: "Details for NO₂" });
    expect(within(details).getByText("Debrecen Kalotaszeg tér")).toBeInTheDocument();
    expect(within(details).getByText("EEA up-to-date, unverified (E2a)")).toBeInTheDocument();
    // Source availability is reachable from the status bar on every page.
    await userEvent.click(screen.getByRole("button", { name: /System notifications/ }));
    expect(await screen.findByText("EEA up-to-date data (E2a)")).toBeInTheDocument();
  });

  it("shows an error state with a working retry", async () => {
    const spy = mockApi(baseRoutes(), { "/api/overview": 503 });
    renderAt("/");
    expect(await screen.findByText(/Could not load data/)).toBeInTheDocument();
    expect(screen.getByText(/Upstream failure/)).toBeInTheDocument();
    const before = spy.mock.calls.filter((c) => String(c[0]).includes("/api/overview")).length;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(spy.mock.calls.filter((c) => String(c[0]).includes("/api/overview")).length).toBeGreaterThan(before));
  });

  it("labels demonstration mode prominently", async () => {
    mockApi(baseRoutes(true));
    renderAt("/");
    expect(await screen.findByText(/Demonstration mode: all values shown are synthetic/)).toBeInTheDocument();
  });

  it("does not show a demo banner for real data", async () => {
    mockApi(baseRoutes(false));
    renderAt("/");
    await screen.findByTestId("card-no2");
    expect(screen.queryByText(/Demonstration mode/)).not.toBeInTheDocument();
  });
});

describe("Navigation", () => {
  it("navigates between modules from the sidebar", async () => {
    mockApi({ ...baseRoutes(), "/api/references": { pollutants: [], eaqi_note: "" }, "/api/sources": { sources: [], runs: [] } });
    renderAt("/");
    await screen.findByTestId("card-no2");
    const nav = screen.getAllByRole("navigation", { name: "Main" })[0];
    await userEvent.click(within(nav).getByRole("link", { name: "Sources" }));
    expect(await screen.findByRole("heading", { name: "Data sources and methodology" })).toBeInTheDocument();
    await userEvent.click(within(nav).getByRole("link", { name: "Overview" }));
    expect(await screen.findByRole("heading", { name: "Environmental overview" })).toBeInTheDocument();
  });

  it("shows a not-found page for unknown routes", async () => {
    mockApi(baseRoutes());
    renderAt("/does-not-exist");
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
  });
});

describe("Anomaly explorer", () => {
  it("filters by category and shows the explanation of a selected event", async () => {
    const spy = mockApi({
      ...baseRoutes(),
      "/api/anomalies/summary": { categories: {}, by_pollutant: [{ pollutant: "no2", display: "NO₂", category: "A", count: 1 }], by_year: [], last_run: null, models: [], method: { statistical: "s", machine_learning: "m", fallback: "f", confidence: "c", disclaimer: "Detections are unverified statistical findings." } },
      "/api/anomalies": (u: URL) => (u.pathname === "/api/anomalies/7" ? anomalyDetail : { total: 1, limit: 20, offset: 0, items: [anomalyEvent] }),
    });
    renderAt("/anomalies");
    expect(await screen.findByText("Detections are unverified statistical findings.")).toBeInTheDocument();
    const item = await screen.findByRole("button", { name: /NO₂.*Environmental/ });
    await userEvent.click(item);
    expect(await screen.findByText(/cause cannot be established/)).toBeInTheDocument();
    expect(screen.getByText("Multiple detection methods agree")).toBeInTheDocument();
    expect(screen.getByText(/High confidence · 6\/7 criteria/)).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText("Category"), "B");
    await waitFor(() => expect(spy.mock.calls.some((c) => String(c[0]).includes("category=B"))).toBe(true));
  });

  it("shows an empty state when no events match", async () => {
    mockApi({
      ...baseRoutes(),
      "/api/anomalies/summary": { categories: {}, by_pollutant: [], by_year: [], last_run: null, models: [], method: { disclaimer: "x" } },
      "/api/anomalies": { total: 0, limit: 20, offset: 0, items: [] },
    });
    renderAt("/anomalies");
    expect(await screen.findByText("No events match these filters")).toBeInTheDocument();
  });
});

describe("Map", () => {
  it("lists real stations, distinguishes stations without data and builds a comparison link", async () => {
    mockApi({ ...baseRoutes(), "/api/map": mapData });
    renderAt("/map");
    expect(await screen.findByRole("button", { name: "Select Debrecen Kalotaszeg tér" })).toBeInTheDocument();
    expect(screen.getByText("No accessible measurements")).toBeInTheDocument();
    expect(screen.getByText(/Spatial interpolation is not shown/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Select Debrecen Kalotaszeg tér" }));
    expect(await screen.findByText("47.51338, 21.62462")).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText("Add Debrecen Kalotaszeg tér to comparison"));
    expect(screen.getByRole("link", { name: "Compare" })).toHaveAttribute("href", "/compare?stations=HU0023A&pollutant=no2");
  });

  it("requests the selected pollutant", async () => {
    const spy = mockApi({ ...baseRoutes(), "/api/map": mapData });
    renderAt("/map");
    await screen.findByRole("button", { name: "Select Debrecen Kalotaszeg tér" });
    await userEvent.selectOptions(screen.getByLabelText("Pollutant"), "o3");
    await waitFor(() => expect(spy.mock.calls.some((c) => String(c[0]).includes("/api/map?pollutant=o3"))).toBe(true));
  });
});

describe("Data quality", () => {
  it("renders the score table and an empty issue list", async () => {
    mockApi({
      ...baseRoutes(),
      "/api/quality/summary": {
        series: [{ station_id: "HU0023A", pollutant: "no2", display: "NO₂", scope: "overall:hour", period_start: "2020-01-01T00:00:00Z", period_end: "2026-12-12T00:00:00Z", score: 97.6, grade: "good", metrics: { interval: "hour", completeness_pct: 99, valid_pct: 98, missing: 10, invalid: 3, suspected_sensor_problems: 2, components: { completeness: 0.99 } } }],
        issue_counts: [], ingestion_duplicates: { exact: 0, conflicting: 0, note: "" },
        score_method: { weights: { completeness: 40 }, description: "Score = 40·completeness …", grades: { good: "≥ 90" } }, separation_note: "A missing value is not an environmental anomaly.",
      },
      "/api/quality/issues": { total: 0, limit: 25, offset: 0, items: [] },
      "/api/quality/history": { months: [] },
    });
    renderAt("/quality");
    expect(await screen.findByText("A missing value is not an environmental anomaly.")).toBeInTheDocument();
    expect(screen.getByText("98 · good")).toBeInTheDocument();
    expect(await screen.findByText("No issues match these filters")).toBeInTheDocument();
  });
});

describe("First start (empty database)", () => {
  it("history explains that no series exist instead of loading forever", async () => {
    mockApi({ ...baseRoutes(), "/api/series": [] });
    renderAt("/history");
    expect(await screen.findByText("No measurement series available yet")).toBeInTheDocument();
  });

  it("shows the initial import banner while the first synchronisation runs", async () => {
    const st = { ...baseRoutes()["/api/system/status"], observations: 0, sync: { running: true, phase: "Importing EEA verified historical observations (E1a)", started_at: null, finished_at: null, last_error: null, initial_import_done: false, log: [] } };
    mockApi({ ...baseRoutes(), "/api/system/status": st });
    renderAt("/");
    expect(await screen.findByText(/Initial data import in progress/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Syncing…" })).toBeDisabled();
  });
});
