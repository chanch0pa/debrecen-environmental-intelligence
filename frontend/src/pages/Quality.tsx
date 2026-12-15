import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useApi } from "../hooks/useApi";
import { useApp } from "../hooks/AppContext";
import type { Paged, PollutantCode, QualityHistory, QualityIssue, QualitySummary } from "../types/api";
import { GRADE_META, POLLUTANT_LABEL } from "../utils/domain";
import { fmtDateTime, fmtMonth, fmtNum, fmtPct } from "../utils/format";
import { Card, EmptyState, ErrorState, InfoTip, Loading, Meter, PageHeader, Pagination, Select, Tag } from "../components/ui";
import { HBar, TooltipBox } from "../components/charts";

const COMPONENT_LABEL: Record<string, string> = {
  completeness: "Completeness", validity: "Validity", flatline_free: "No flat-lines", spike_free: "No spikes", consistency: "Consistency",
};
const SEVERITY_COLOR = { high: "#ff4d68", medium: "#ffb547", low: "#7d93a8" };
/** The transparent rule behind each issue type (see docs/DATA_METHODOLOGY.md). */
const DETECTION_RULE: Record<string, string> = {
  missing_data: "Expected time grid vs. received records",
  provider_invalid: "Provider validity flag (−1)",
  maintenance: "Provider flag (−99, maintenance/calibration)",
  invalid_value: "Negative or non-numeric value with a valid flag",
  out_of_range: "Above plausible ambient maximum",
  spike: "Reverting jump vs. both neighbours (robust scale)",
  discontinuity: "Non-reverting step change (robust scale)",
  flatline: "Identical value over a long run",
  low_variability: "≤ 2 distinct values in a full day",
  irregular_interval: "Timestamp off the reporting grid",
  duplicate: "Repeated key at ingestion",
  cross_pollutant_inconsistency: "NO₂ > NOₓ or PM2.5 > PM10",
  station_inconsistency: "Disagreement with another station",
};

function GradeBadge({ grade, score }: { grade: string; score: number | null }) {
  return <Tag color={GRADE_META[grade]?.color ?? GRADE_META["n/a"].color}>{`${score === null ? "n/a" : fmtNum(score, 0)} · ${grade}`}</Tag>;
}

export default function QualityPage() {
  const { dataStations } = useApp();
  const [params] = useSearchParams();
  const [station, setStation] = useState(params.get("station") ?? "");
  const st = station || dataStations[0]?.id || "";
  const summary = useApi<QualitySummary>(st ? "/api/quality/summary" : null, { station: st });
  const [focus, setFocus] = useState<{ pollutant: PollutantCode; interval: string } | null>(null);
  const [issueType, setIssueType] = useState("");
  const [pollutant, setPollutant] = useState("");
  const [severity, setSeverity] = useState("");
  const [offset, setOffset] = useState(0);
  const issues = useApi<Paged<QualityIssue>>(st ? "/api/quality/issues" : null, { station: st, issue_type: issueType || undefined, pollutant: pollutant || undefined, severity: severity || undefined, limit: 25, offset });

  const last30 = useMemo(() => (summary.data?.series ?? []).filter((s) => s.scope === "last30d"), [summary.data]);
  const overall = useMemo(() => (summary.data?.series ?? []).filter((s) => s.scope.startsWith("overall")), [summary.data]);
  const f = focus ?? (overall[0] ? { pollutant: overall[0].pollutant, interval: String(overall[0].metrics.interval ?? "hour") } : null);
  const stationName = dataStations.find((d) => d.id === st)?.name ?? st;
  const history = useApi<QualityHistory>(f && st ? "/api/quality/history" : null, { station: st, pollutant: f?.pollutant, interval: f?.interval });

  return (
    <div className="space-y-4">
      <PageHeader title="Data quality diagnostics" highlight="quality"
        description="Can these measurements be trusted? Rule-based checks find gaps and sensor problems, kept separate from environmental anomalies.">
        <Select label="Station" value={st} onChange={(v) => { setStation(v); setOffset(0); }} options={dataStations.map((s) => ({ value: s.id, label: s.name }))} />
      </PageHeader>
      {summary.error && <ErrorState message={summary.error} onRetry={summary.reload} />}
      {!summary.data ? (!summary.error && <Loading height={240} />) : (
        <>
          <Diagnostics overall={overall} last30={last30} duplicates={summary.data.ingestion_duplicates.exact + summary.data.ingestion_duplicates.conflicting} note={summary.data.separation_note} />
          <Card title="Quality by series" subtitle="Full record and last 30 days. Select a row for its monthly history.">
            {overall.length === 0 ? <EmptyState title="No quality assessment yet">Quality checks run after each data synchronisation.</EmptyState> : (
              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead><tr>
                    <th>Series</th><th>Score (full record)</th><th>Score (30 d)</th>
                    <th>Records received<InfoTip text="Records received (valid or flagged) as a share of the expected number of hourly or daily values in the period." /></th>
                    <th className="min-w-36">Valid data capture<InfoTip text="Valid values as a share of the expected number of values. This is the completeness component of the score." /></th><th>Missing</th><th>Invalid</th><th>Sensor suspicions</th><th>Period</th>
                  </tr></thead>
                  <tbody>
                    {overall.map((s) => {
                      const m = s.metrics;
                      const iv = String(m.interval ?? "hour");
                      const recent = last30.find((x) => x.pollutant === s.pollutant && String(x.metrics.interval) === iv);
                      const active = f?.pollutant === s.pollutant && f.interval === iv;
                      return (
                        <tr key={s.scope + s.pollutant} onClick={() => setFocus({ pollutant: s.pollutant, interval: iv })}
                          className={`cursor-pointer ${active ? "!bg-accent/8" : ""}`}>
                          <td className=" text-ink"><button type="button" className="text-left hover:text-accent-ink" onClick={() => setFocus({ pollutant: s.pollutant, interval: iv })}>{s.display}</button> <span className="text-[12px] font-normal text-sub">{iv === "day" ? "daily" : "hourly"}</span></td>
                          <td><GradeBadge grade={s.grade} score={s.score} /></td>
                          <td>{recent ? <GradeBadge grade={recent.grade} score={recent.score} /> : <span className="text-[12px] text-muted">no recent data</span>}</td>
                          <td className="num">{fmtPct(m.completeness_pct as number)}</td>
                          <td><Meter value={m.valid_pct as number} color={GRADE_META[s.grade]?.color} valueLabel={fmtPct(m.valid_pct as number)} /></td>
                          <td className="num">{(m.missing as number)?.toLocaleString("en-GB")}</td>
                          <td className="num">{(m.invalid as number)?.toLocaleString("en-GB")}</td>
                          <td className="num">{(m.suspected_sensor_problems as number)?.toLocaleString("en-GB")}</td>
                          <td className="whitespace-nowrap text-[12px] text-sub">{fmtMonth(s.period_start)} – {fmtMonth(s.period_end)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <Card title={f ? `Monthly quality history: ${POLLUTANT_LABEL[f.pollutant]}` : "Monthly quality history"} subtitle="Quality score per calendar month" className="xl:col-span-2">
              {history.error ? <ErrorState message={history.error} /> : !history.data ? <Loading /> : history.data.months.length === 0 ? <EmptyState title="No monthly assessments" /> : (
                <div role="img" aria-label="Monthly quality score history">
                  <ResponsiveContainer width="100%" height={240}>
                    <BarChart data={history.data.months} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                      <CartesianGrid stroke="rgba(216,234,255,0.07)" vertical={false} />
                      <XAxis dataKey="period_start" tickFormatter={(v: string) => fmtMonth(v)} tick={{ fontSize: 11, fill: "#999999" }} stroke="rgba(216,234,255,0.2)" minTickGap={30} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: "#999999" }} stroke="rgba(216,234,255,0.2)" width={36} />
                      <Tooltip cursor={{ fill: "rgba(122,160,255,0.06)" }} content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const m = payload[0].payload as QualityHistory["months"][number];
                        return (
                          <TooltipBox title={fmtMonth(m.period_start)} rows={[
                            { name: "Score", color: GRADE_META[m.grade]?.color ?? "#7d93a8", value: `${fmtNum(m.score, 1)} (${m.grade})` },
                            { name: "Completeness", color: "transparent", value: fmtPct(m.completeness_pct) },
                            { name: "Missing / invalid", color: "transparent", value: `${m.missing} / ${m.invalid}` },
                            { name: "Sensor suspicions", color: "transparent", value: String(m.suspected_sensor_problems) },
                          ]} />
                        );
                      }} />
                      <Bar dataKey="score" radius={[3, 3, 0, 0]} isAnimationActive={false}
                        shape={(props: unknown) => {
                          const p = props as { x: number; y: number; width: number; height: number; payload: { grade: string } };
                          return <rect x={p.x + 1} y={p.y} width={Math.max(p.width - 2, 1)} height={p.height} rx={2} fill={GRADE_META[p.payload.grade]?.color ?? "#6c757f"} fillOpacity={0.8} />;
                        }} />
                    </BarChart>
                  </ResponsiveContainer>
                  <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-sub">
                    {Object.entries(summary.data.score_method.grades).map(([g, r]) => <span key={g} className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm" style={{ background: GRADE_META[g].color }} />{g} {r}</span>)}
                  </div>
                </div>
              )}
            </Card>
            <Card title="Score method" subtitle="Weights of measurable components">
              <ul className="space-y-2">
                {Object.entries(summary.data.score_method.weights).map(([k, w]) => {
                  const comp = overall.find((s) => s.pollutant === f?.pollutant && String(s.metrics.interval) === f?.interval)?.metrics.components?.[k];
                  return (
                    <li key={k} className="text-[12px]">
                      <div className="mb-0.5 flex justify-between"><span>{COMPONENT_LABEL[k] ?? k} <span className="text-muted">× {w}</span></span><span className="num">{comp === undefined ? "" : `${fmtNum(comp * 100, 1)} %`}</span></div>
                      <HBar value={comp ?? 0} max={1} color="#00d9ff" />
                    </li>
                  );
                })}
              </ul>
              <p className="mt-3 text-[11px] leading-relaxed text-sub">{summary.data.score_method.description}</p>
              <p className="mt-2 text-[11px] text-sub">Ingestion duplicates removed: {summary.data.ingestion_duplicates.exact} exact, {summary.data.ingestion_duplicates.conflicting} conflicting. {summary.data.ingestion_duplicates.note}</p>
            </Card>
          </div>

          <Card title="Issue types" subtitle="Detected occurrences across all series of this station">
            {summary.data.issue_counts.length === 0 ? <EmptyState title="No issues detected" /> : (
              <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {summary.data.issue_counts.map((c) => (
                  <li key={c.issue_type}>
                    <button type="button" onClick={() => { setIssueType(issueType === c.issue_type ? "" : c.issue_type); setOffset(0); }}
                      className={`pressable w-full rounded-xl border px-3 py-2 text-left ${issueType === c.issue_type ? "border-accent/60 bg-accent/8" : "border-line bg-bg-2/50 hover:border-accent/40"}`}>
                      <div className="text-[13px] text-ink">{c.label}</div>
                      <div className="num text-[11px] text-muted">{c.issues.toLocaleString("en-GB")} occurrences · {c.points.toLocaleString("en-GB")} values</div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Individual quality issues" actions={<>
            <Select ariaLabel="Filter by issue type" value={issueType} onChange={(v) => { setIssueType(v); setOffset(0); }} options={[{ value: "", label: "All issue types" }, ...summary.data.issue_counts.map((c) => ({ value: c.issue_type, label: c.label }))]} />
            <Select ariaLabel="Filter by pollutant" value={pollutant} onChange={(v) => { setPollutant(v); setOffset(0); }} options={[{ value: "", label: "All pollutants" }, ...[...new Set(overall.map((s) => s.pollutant))].map((p) => ({ value: p, label: POLLUTANT_LABEL[p] }))]} />
            <Select ariaLabel="Filter by severity" value={severity} onChange={(v) => { setSeverity(v); setOffset(0); }} options={[{ value: "", label: "Any severity" }, { value: "high", label: "High" }, { value: "medium", label: "Medium" }, { value: "low", label: "Low" }]} />
          </>}>
            {issues.error ? <ErrorState message={issues.error} onRetry={issues.reload} /> : !issues.data ? <Loading /> : issues.data.items.length === 0 ? <EmptyState title="No issues match these filters" /> : (
              <>
                <div className="overflow-x-auto">
                  <table className="data-table">
                    <thead><tr><th>Issue</th><th>Station · series</th><th>Start</th><th>End</th><th>Values</th><th>Severity</th><th>Detection rule</th><th>Detail</th></tr></thead>
                    <tbody>
                      {issues.data.items.map((i) => (
                        <tr key={i.id} className="align-top">
                          <td className=" text-ink">{i.label}</td>
                          <td className="whitespace-nowrap">{stationName} · {i.display} <span className="text-muted">{i.interval === "day" ? "daily" : "hourly"}</span></td>
                          <td className="num whitespace-nowrap">{fmtDateTime(i.ts_start)}</td>
                          <td className="num whitespace-nowrap">{fmtDateTime(i.ts_end)}</td>
                          <td className="num">{i.n_points}</td>
                          <td><Tag color={SEVERITY_COLOR[i.severity]}>{i.severity}</Tag></td>
                          <td className="text-[11.5px] text-sub">{DETECTION_RULE[i.issue_type] ?? "Rule-based check"}</td>
                          <td className="max-w-md text-sub">{i.detail}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="mt-3"><Pagination total={issues.data.total} limit={issues.data.limit} offset={issues.data.offset} onChange={setOffset} /></div>
              </>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

/** System-diagnostics strip: totals over every series of the station (full record). */
function Diagnostics({ overall, last30, duplicates, note }: { overall: QualitySummary["series"]; last30: QualitySummary["series"]; duplicates: number; note: string }) {
  const sum = (k: string) => overall.reduce((a, s) => a + (Number(s.metrics[k]) || 0), 0);
  const expected = sum("expected"), received = sum("present"), valid = sum("valid");
  const avg = (rows: QualitySummary["series"]) => rows.length ? rows.reduce((a, s) => a + (s.score ?? 0), 0) / rows.length : null;
  const tiles = [
    { l: "Records received", v: expected ? fmtPct((received / expected) * 100) : "—", m: expected ? (received / expected) * 100 : null, c: "#00d9ff" },
    { l: "Valid observations", v: expected ? fmtPct((valid / expected) * 100) : "—", m: expected ? (valid / expected) * 100 : null, c: "#22e2a8" },
    { l: "Missing observations", v: sum("missing").toLocaleString("en-GB"), m: null, c: "#7d93a8" },
    { l: "Invalid measurements", v: sum("invalid").toLocaleString("en-GB"), m: null, c: "#ffb547" },
    { l: "Duplicate records", v: duplicates.toLocaleString("en-GB"), m: null, c: "#7d93a8" },
    { l: "Sensor suspicions", v: sum("suspected_sensor_problems").toLocaleString("en-GB"), m: null, c: "#a78bfa" },
  ];
  const s30 = avg(last30);
  return (
    <section aria-label="Quality diagnostics" className="panel hud p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="label-caps !text-accent-ink">System diagnostics · full record, all series</div>
        <div className="text-[11.5px] text-sub">Mean score (30 d): <span className="num text-ink">{s30 === null ? "—" : fmtNum(s30, 0)}</span></div>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        {tiles.map((t) => (
          <div key={t.l} className="rounded-xl border border-line bg-bg-2/50 px-3 py-2.5">
            <div className="label-caps !text-[9.5px]">{t.l}</div>
            <div className="num mt-1 text-[20px] text-ink">{t.v}</div>
            {t.m !== null ? <div className="mt-1.5"><Meter value={t.m} color={t.c} /></div> : <div className="mt-1.5 h-1.5 rounded-full" style={{ background: `${t.c}33` }} aria-hidden />}
          </div>
        ))}
      </div>
      <p className="mt-2 px-1 text-[11.5px] text-sub">{note}</p>
    </section>
  );
}
