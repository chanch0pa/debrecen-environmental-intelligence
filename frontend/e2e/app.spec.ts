import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SHOTS = process.env.E2E_SCREENSHOTS === "1";
const shotDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "screenshots");

/** Collect console errors and failed same-origin requests for the whole test. */
function watch(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text()}`); });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("response", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/api/") && r.status() >= 400) problems.push(`HTTP ${r.status()} ${u.pathname}${u.search}`);
  });
  page.on("requestfailed", (r) => {
    const u = new URL(r.url());
    // Map tiles come from openstreetmap.org and may be blocked offline; they are not part of the app.
    if (!u.hostname.endsWith("openstreetmap.org")) problems.push(`failed: ${r.url()} ${r.failure()?.errorText}`);
  });
  return problems;
}

async function shot(page: Page, name: string, fullPage = false) {
  if (!SHOTS) return;
  await page.waitForTimeout(600); // let charts finish layout
  await page.screenshot({ path: path.join(shotDir, `${name}.png`), fullPage });
}

test.beforeEach(async ({ page }) => {
  const st = await (await page.request.get("/api/system/status")).json();
  test.skip(st.observations === 0, "instance has no data yet");
});

test("overview shows measured pollutants with freshness and sources", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Environmental overview" })).toBeVisible();
  for (const p of ["pm25", "pm10", "no2", "o3", "so2", "co"]) await expect(page.getByTestId(`card-${p}`)).toBeVisible();
  await expect(page.getByTestId("card-no2").getByText(/Current|Recent|Historical|No data/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Key findings" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Station map" }).locator(".leaflet-marker-icon").first()).toBeVisible();
  await page.getByTestId("card-no2").getByRole("button", { name: "Details for NO₂" }).click();
  await expect(page.getByRole("dialog", { name: "Details for NO₂" }).getByText("Station")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /System notifications/ }).click();
  await expect(page.getByText("Data sources", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  if (SHOTS) {
    await page.waitForLoadState("networkidle").catch(() => undefined); // map tiles (external)
    await page.locator(":focus").evaluate((el) => (el as HTMLElement).blur()).catch(() => undefined);
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  await shot(page, "overview");
  expect(problems).toEqual([]);
});

test("map lists official stations and opens station details", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/map");
  const kalotaszeg = page.getByRole("button", { name: "Select Debrecen Kalotaszeg tér" });
  await expect(kalotaszeg).toBeVisible();
  await expect(page.locator(".leaflet-marker-icon").first()).toBeVisible();
  const panelData = page.waitForResponse((r) => r.url().includes("/api/history/timeseries"));
  await kalotaszeg.click();
  await expect(page.getByText("47.51338, 21.62462")).toBeVisible();
  await panelData; // let the panel's 7-day series load before changing the pollutant
  const o3Series = page.waitForResponse((r) => r.url().includes("/api/history/timeseries") && r.url().includes("pollutant=o3"));
  await page.getByLabel("Pollutant").selectOption("o3");
  await o3Series;
  await expect(page.getByText(/O₃ · latest valid value/)).toBeVisible();
  if (SHOTS) {
    await page.waitForTimeout(1200); // fly-to animation
    await page.waitForLoadState("networkidle").catch(() => undefined); // map tiles (external)
  }
  await shot(page, "map");
  expect(problems).toEqual([]);
});

test("historical analysis renders series, statistics and profiles", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/history?station=HU0023A&pollutant=no2&interval=hour");
  await expect(page.getByRole("img", { name: /time series/ })).toBeVisible();
  await expect(page.getByText("Statistical summary")).toBeVisible();
  await page.getByRole("button", { name: "Temporal patterns" }).click(); // secondary analyses start collapsed
  await expect(page.getByRole("img", { name: "Diurnal profile", exact: true })).toBeVisible();
  await page.getByRole("radio", { name: "1 y" }).click();
  await page.getByRole("radio", { name: "Daily" }).click();
  await expect(page.locator(".recharts-line-curve").first()).toBeVisible();
  await shot(page, "history");
  expect(problems).toEqual([]);
});

test("weather relationships compute correlations and filters", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/weather?station=HU0023A&pollutant=no2");
  await expect(page.getByText("Spearman ρ").first()).toBeVisible();
  await expect(page.getByRole("table", { name: "Correlation matrix" })).toBeVisible(); // changing a filter cancels requests still in flight
  await page.getByLabel("Season").selectOption("winter");
  await expect(page.getByText(/matched hours/).first()).toBeVisible();
  await expect(page.getByRole("table", { name: "Correlation matrix" })).toBeVisible();
  await shot(page, "weather");
  expect(problems).toEqual([]);
});

test("data quality lists scores and individual issues", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/quality");
  await expect(page.getByText("Quality by series")).toBeVisible();
  await expect(page.getByText("Individual quality issues")).toBeVisible();
  await expect(page.getByRole("img", { name: "Monthly quality score history" })).toBeVisible();
  await shot(page, "quality");
  expect(problems).toEqual([]);
});

test("anomaly explorer explains a detected event", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/anomalies");
  const first = page.locator("ul li button").filter({ hasText: /Peak/ }).first();
  await expect(first).toBeVisible();
  await first.click();
  await expect(page.getByText("Confidence criteria")).toBeVisible();
  await expect(page.getByRole("img", { name: "Event context time series" })).toBeVisible();
  await shot(page, "anomalies");
  expect(problems).toEqual([]);
});

test("station comparison shows observation and model series", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/compare?stations=HU0023A&pollutant=no2");
  await expect(page.getByRole("img", { name: "Station comparison time series" })).toBeVisible();
  await expect(page.getByText("Paired comparison")).toBeVisible();
  await shot(page, "compare");
  expect(problems).toEqual([]);
});

test("reports preview and export endpoints work", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/reports");
  await expect(page.getByText("Pollutant summary")).toBeVisible();
  const pdfHref = await page.getByRole("link", { name: /PDF report/ }).getAttribute("href");
  const pdf = await page.request.get(pdfHref!);
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");
  const csvHref = await page.getByRole("link", { name: /Summary statistics/ }).getAttribute("href");
  const csv = await page.request.get(csvHref!);
  expect(await csv.text()).toContain("quality_score");
  await shot(page, "reports");
  expect(problems).toEqual([]);
});

test("sources page shows availability and methodology", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/sources");
  await expect(page.getByRole("heading", { name: "Source availability" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Reference values" })).toBeVisible();
  await shot(page, "sources");
  expect(problems).toEqual([]);
});

test("stations page lists stations and shows a profile", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/stations");
  await expect(page.getByRole("heading", { name: "Monitoring stations" })).toBeVisible();
  await page.getByLabel("Search stations").fill("hajnal");
  await expect(page.getByRole("button", { name: "Open profile of Debrecen Hajnal u." })).toBeVisible();
  await expect(page.getByRole("button", { name: /Open profile of Debrecen Kalotaszeg/ })).toHaveCount(0);
  await page.getByLabel("Search stations").fill("");
  await page.getByRole("button", { name: "Open profile of Debrecen Kalotaszeg tér" }).click();
  await expect(page.getByRole("heading", { name: "Debrecen Kalotaszeg tér", level: 2 })).toBeVisible();
  await expect(page.locator(".recharts-line-curve").first()).toBeVisible();
  await shot(page, "stations");
  expect(problems).toEqual([]);
});

test("layout is usable on a phone-sized screen", async ({ page }) => {
  const problems = watch(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.waitForLoadState("networkidle"); // let the overview's map request finish before leaving the page
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("dialog").or(page.getByLabel("Navigation menu")).getByRole("link", { name: "Anomalies" }).click();
  await expect(page.getByRole("heading", { name: "Anomaly detection" })).toBeVisible();
  await shot(page, "mobile");
  expect(problems).toEqual([]);
});

test("the animations switch overrides the system setting and is remembered", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/sources");
  const html = page.locator("html");
  const toggle = page.getByRole("switch", { name: /Animations/ });
  await expect(html).toHaveAttribute("data-motion", "reduce");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(html).toHaveAttribute("data-motion", "full");
  await page.reload();
  await expect(html).toHaveAttribute("data-motion", "full");
  await toggle.click();
  await expect(html).toHaveAttribute("data-motion", "reduce");
});
