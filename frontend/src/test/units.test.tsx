import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { buildUrl } from "../services/api";
import { addDays, fmtAge, fmtDateTime, fmtNum, fmtPct } from "../utils/format";
import { eaqiColor, EAQI_COLORS, NO_DATA_COLOR } from "../utils/domain";
import { CorrelationMatrix, Legend, WindRose } from "../components/charts";
import { Segmented } from "../components/ui";
import { rangeToApi } from "../components/RangePicker";

describe("formatting", () => {
  it("formats numbers with magnitude-dependent precision and placeholders", () => {
    expect(fmtNum(9.4)).toBe("9.40");
    expect(fmtNum(43.8)).toBe("43.8");
    expect(fmtNum(1234.5)).toBe("1,235");
    expect(fmtNum(null)).toBe("—");
    expect(fmtNum(Number.NaN)).toBe("—");
    expect(fmtPct(99.123)).toBe("99.1 %");
  });

  it("renders timestamps in Budapest local time", () => {
    expect(fmtDateTime("2026-07-01T10:00:00Z")).toBe("01 Jul 2026, 12:00"); // CEST = UTC+2
    expect(fmtDateTime("2026-12-01T10:00:00Z")).toBe("01 Dec 2026, 11:00"); // CET = UTC+1
    expect(fmtDateTime(null)).toBe("—");
  });

  it("describes data age", () => {
    expect(fmtAge(0.25)).toBe("15 min ago");
    expect(fmtAge(5)).toBe("5 h ago");
    expect(fmtAge(72)).toBe("3 days ago");
  });

  it("converts inclusive day ranges to half-open API ranges", () => {
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(rangeToApi({ start: "2026-01-01", end: "2026-01-31" })).toEqual({ start: "2026-01-01T00:00:00", end: "2026-02-01T00:00:00" });
  });
});

describe("api client", () => {
  it("drops empty parameters and encodes values", () => {
    expect(buildUrl("/api/x", { a: "1", b: undefined, c: null, d: "", e: "A,B" })).toBe("/api/x?a=1&e=A%2CB");
    expect(buildUrl("/api/x")).toBe("/api/x");
  });
});

describe("domain colours", () => {
  it("maps EAQI index to band colours and missing data to grey", () => {
    expect(eaqiColor(1)).toBe(EAQI_COLORS[0]);
    expect(eaqiColor(6)).toBe(EAQI_COLORS[5]);
    expect(eaqiColor(null)).toBe(NO_DATA_COLOR);
  });
});

describe("chart components", () => {
  it("shows a legend only for two or more series", () => {
    const { rerender, container } = render(<Legend items={[{ name: "A", color: "#000" }]} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<Legend items={[{ name: "Station", color: "#000" }, { name: "Model", color: "#999", dashed: true }]} />);
    expect(screen.getByText("Station")).toBeInTheDocument();
    expect(screen.getByText("Model")).toBeInTheDocument();
  });

  it("renders every correlation cell with its value and a null placeholder", () => {
    render(<CorrelationMatrix labels={["NO₂", "Wind"]} matrix={[[1, -0.48], [-0.48, null]]} />);
    expect(screen.getAllByText("-0.48")).toHaveLength(2);
    expect(screen.getByText("1.00")).toBeInTheDocument();
    expect(screen.getByText("–")).toBeInTheDocument();
    expect(screen.getByTitle("NO₂ × Wind: ρ = -0.48")).toBeInTheDocument();
  });

  it("wind rose reveals sector values on hover", async () => {
    const data = ["N", "E", "S", "W"].map((s, i) => ({ sector: s, mean: 10 + i, n: 100, frequency_pct: 25 }));
    const { container } = render(<WindRose data={data} unit="µg/m³" />);
    const wedges = container.querySelectorAll("path");
    expect(wedges).toHaveLength(4);
    await userEvent.hover(wedges[2]);
    expect(screen.getByText("Wind from S")).toBeInTheDocument();
    expect(screen.getByText("Mean: 12.0 µg/m³")).toBeInTheDocument();
  });

  it("segmented control reports selection and respects disabled options", async () => {
    let value = "day";
    render(<Segmented ariaLabel="Resolution" value={value} onChange={(v) => { value = v; }} options={[{ value: "hour", label: "Hourly", disabled: true }, { value: "day", label: "Daily" }, { value: "week", label: "Weekly" }]} />);
    await userEvent.click(screen.getByRole("radio", { name: "Weekly" }));
    expect(value).toBe("week");
    await userEvent.click(screen.getByRole("radio", { name: "Hourly" }));
    expect(value).toBe("week");
    expect(screen.getByRole("radio", { name: "Daily" })).toHaveAttribute("aria-checked", "true");
  });
});
