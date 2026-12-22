import { useEffect, useState } from "react";
import { useApi } from "../hooks/useApi";
import { useApp } from "../hooks/AppContext";
import { useSelection } from "../hooks/useSelection";
import type { MatrixResponse, WeatherResponse } from "../types/api";
import { SeriesPicker, seriesRange } from "../components/SeriesPicker";
import { RangePicker, defaultRange, rangeToApi, type DayRange } from "../components/RangePicker";
import { CorrelationMatrix, ProfileChart, ScatterPlot, TimeChart, WindRose } from "../components/charts";
import { Card, EmptyState, NoSeriesState, ErrorState, InfoTip, Loading, Notice, PageHeader, Select } from "../components/ui";
import { fmtNum } from "../utils/format";
import { SERIES_COLORS } from "../utils/domain";

const SECTORS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];

export default function WeatherPage() {
  const { series, catalogLoading } = useApp();
  const [sel, setSel] = useSelection({ pollutant: "pm10" });
  const info = seriesRange(series, sel);
  const [range, setRange] = useState<DayRange | null>(null);
  const [season, setSeason] = useState("");
  const [wind, setWind] = useState("");
  const [precip, setPrecip] = useState("");
  const [sector, setSector] = useState("");
  const [variable, setVariable] = useState("wind_speed_ms");
  const [rkey, setRkey] = useState("");
  const skey = `${sel.station}|${sel.pollutant}|${info?.end ?? ""}`;
  useEffect(() => {
    if (!info || rkey === skey) return;
    setRkey(skey);
    setRange(defaultRange(info.end, 365));
  }, [info, rkey, skey]);

  const r = range ?? defaultRange(info?.end, 365);
  const api = rangeToApi(r);
  const [wmin, wmax] = wind ? wind.split("-") : ["", ""];
  const filters = { season: season || undefined, wind_min: wmin || undefined, wind_max: wmax || undefined, precipitation: precip || undefined, sector: sector || undefined };
  const rel = useApi<WeatherResponse>(info && range ? "/api/weather/relationships" : null, { station: sel.station, pollutant: sel.pollutant, start: api.start, end: api.end, ...filters });
  const matrix = useApi<MatrixResponse>(info && range ? "/api/weather/matrix" : null, { station: sel.station, start: api.start, end: api.end, season: season || undefined });
  const v = rel.data?.variables.find((x) => x.variable === variable) ?? rel.data?.variables[0];

  return (
    <div className="space-y-4">
      <PageHeader title="Weather relationships" highlight="Weather"
        description="How do wind, temperature, rain and humidity relate to pollutant levels? These are associations, not causes." />
      <Card bodyClass="flex flex-wrap items-end gap-3">
        <SeriesPicker value={sel} onChange={setSel} hourlyOnly />
        <RangePicker value={r} onChange={setRange} dataStart={info?.start} dataEnd={info?.end} />
      </Card>
      <Card title="Weather condition filters" subtitle="Restrict the analysis to hours matching these conditions" bodyClass="flex flex-wrap items-end gap-3">
        <Select label="Season" value={season} onChange={setSeason} options={[{ value: "", label: "All seasons" }, { value: "winter", label: "Winter (DJF)" }, { value: "spring", label: "Spring (MAM)" }, { value: "summer", label: "Summer (JJA)" }, { value: "autumn", label: "Autumn (SON)" }]} />
        <Select label="Wind speed" value={wind} onChange={setWind} options={[{ value: "", label: "Any" }, { value: "0-1.5", label: "Calm / light (< 1.5 m/s)" }, { value: "1.5-4", label: "Moderate (1.5–4 m/s)" }, { value: "4-60", label: "Strong (≥ 4 m/s)" }]} />
        <Select label="Precipitation" value={precip} onChange={setPrecip} options={[{ value: "", label: "Any" }, { value: "dry", label: "Dry hours" }, { value: "wet", label: "Wet hours (≥ 0.1 mm)" }]} />
        <Select label="Wind from" value={sector} onChange={setSector} options={[{ value: "", label: "Any direction" }, ...SECTORS.map((s) => ({ value: s, label: s }))]} />
        {rel.data && <span className="pb-2 text-[12px] text-sub">{rel.data.n_after_filters.toLocaleString("en-GB")} of {rel.data.n_pairs_total.toLocaleString("en-GB")} matched hours</span>}
      </Card>

      {!info ? (series.length === 0 ? <NoSeriesState loading={catalogLoading} /> : <EmptyState title="Select a station and pollutant with hourly data" />) : rel.error ? <ErrorState message={rel.error} onRetry={rel.reload} /> : !rel.data ? <Loading height={300} /> : rel.data.n_after_filters < 30 ? (
        <EmptyState title="Too few matched hours for analysis">Fewer than 30 hours have both a valid concentration and weather data under these filters. Relax the filters or extend the period.</EmptyState>
      ) : (
        <>
          <Card title={`${rel.data.display} vs. weather variables`} subtitle="Rank (Spearman) and linear (Pearson) correlation over matched hours">
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead><tr><th className="py-1.5">Variable</th><th className="">Spearman <span className="normal-case">ρ</span><InfoTip text="Rank correlation: robust to outliers and non-linear monotonic relationships. −1 to +1." /></th><th className="">Pearson <span className="normal-case">r</span></th><th className="">Matched hours</th><th className="">Interpretation</th></tr></thead>
                <tbody>
                  {rel.data.variables.map((x) => (
                    <tr key={x.variable} className={`cursor-pointer ${x.variable === v?.variable ? "is-active" : ""}`} onClick={() => setVariable(x.variable)}>
                      <td className="py-2 text-ink"><button type="button" className="cursor-pointer text-left" onClick={() => setVariable(x.variable)}>{x.label}</button> <span className="text-[12px] text-muted">{x.unit}</span></td>
                      <td className="num">{fmtNum(x.spearman_rho, 2)}</td>
                      <td className="num">{fmtNum(x.pearson_r, 2)}</td>
                      <td className="num">{x.n.toLocaleString("en-GB")}</td>
                      <td className="text-[12px] text-sub">{x.strength ?? x.note ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11px] text-sub">Click a row to show its scatter plot and binned means. p-values are not adjusted for autocorrelation of hourly data and overstate significance.</p>
          </Card>

          {v && (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <Card title={`${rel.data.display} vs. ${v.label}`} subtitle={`Random sample of up to 1,500 matched hours · ρ = ${fmtNum(v.spearman_rho, 2)}`}>
                {v.scatter.length === 0 ? <EmptyState title="No data for this variable" /> : (
                  <ScatterPlot ariaLabel={`Scatter plot of ${rel.data.display} against ${v.label}`} points={v.scatter} xLabel={`${v.label} (${v.unit})`} yLabel={`${rel.data.display} (${rel.data.unit})`} />
                )}
              </Card>
              <Card title={`Mean ${rel.data.display} by ${v.label.toLowerCase()} class`} subtitle="Quantile bins of the weather variable">
                {v.binned.length === 0 ? <EmptyState title="Not enough variation to bin" /> : (
                  <ProfileChart ariaLabel="Binned means" kind="bar" unit={rel.data.unit} height={260}
                    data={v.binned.map((b, i) => ({ key: i, mean: b.mean, n: b.n }))}
                    xLabels={v.binned.map((b) => `${fmtNum(b.bin_low, 1)}–${b.bin_high === null ? "" : fmtNum(b.bin_high, 1)}`)} />
                )}
              </Card>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_auto]">
            <Card title="Concentration by wind direction" subtitle="Wind direction at 10 m">
              <WindRose data={rel.data.wind_rose} unit={rel.data.unit} />
            </Card>
            <Card title="Correlation matrix" subtitle={matrix.data?.method ?? "Spearman rank correlation of pollutants and weather"}>
              {matrix.error ? <ErrorState message={matrix.error} /> : !matrix.data ? <Loading /> : (
                <CorrelationMatrix labels={matrix.data.labels} matrix={matrix.data.matrix} />
              )}
            </Card>
          </div>

          <Card collapsible defaultOpen={false} title="Daily means: concentration and weather" subtitle="Separate panels per variable — each keeps its own unit and scale (no dual axes)">
            <div className="space-y-3">
              <TimeChart ariaLabel="Daily mean concentration" height={170} resolution="day" unit={rel.data.unit}
                series={[{ key: "v", name: rel.data.display, color: SERIES_COLORS[0], points: rel.data.daily.map((d) => ({ t: d.t, v: d.value })) }]} />
              <TimeChart ariaLabel="Daily mean temperature" height={130} resolution="day" unit="°C"
                series={[{ key: "v", name: "Temperature", color: SERIES_COLORS[1], points: rel.data.daily.map((d) => ({ t: d.t, v: d.temperature_c })) }]} />
              <TimeChart ariaLabel="Daily mean wind speed" height={130} resolution="day" unit="m/s"
                series={[{ key: "v", name: "Wind speed", color: SERIES_COLORS[2], points: rel.data.daily.map((d) => ({ t: d.t, v: d.wind_speed_ms })) }]} />
            </div>
          </Card>

          <Notice tone="neutral">
            <p><b>Alignment.</b> {rel.data.alignment}</p>
            <p className="mt-1"><b>Interpretation.</b> {rel.data.causation_note}</p>
          </Notice>
        </>
      )}
    </div>
  );
}
