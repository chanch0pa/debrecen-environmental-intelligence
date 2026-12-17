# Data sources

Every source below was checked against the live service during development (December 2026). Coverage figures are from the database after the latest verified synchronisation on 12 December 2026. No credentials are needed for any source.

## Summary

| # | Organisation | Dataset | Used for | Status |
|---|---|---|---|---|
| 1 | European Environment Agency | Air Quality e-Reporting: E1a (verified) and E2a (up-to-date) | All concentration measurements | Integrated |
| 2 | HungaroMet, Hungarian Air Quality Network (OLM) | Station network information | Official station list and coordinates | Integrated (metadata only) |
| 3 | Open-Meteo / ECMWF ERA5 | Historical Weather API; Forecast API past hours | Hourly weather at the station | Integrated |
| 4 | Copernicus Atmosphere Monitoring Service | CAMS European air-quality ensemble (via Open-Meteo Air Quality API) | Modelled reference concentrations | Integrated, labelled as model |
| 5 | HungaroMet OLM | Measurement data download | Would add the traffic station | **Not used**: protected by reCAPTCHA |

---

## 1. EEA Air Quality Download Service

- **Organisation:** European Environment Agency (EEA)
- **Dataset:** Air Quality e-Reporting (AQ e-Reporting). E1a: verified data reported annually by member states. E2a: up-to-date (near-real-time), unverified data.
- **Original URLs:** <https://eeadmz1-downloads-webapp.azurewebsites.net/> (download service), API base <https://eeadmz1-downloads-api-appservice.azurewebsites.net>
- **Access method:** `POST /ParquetFile/urls` with JSON `{"countries":["HU"], "cities":["Debrecen"], "pollutants":[], "dataset": 1|2, "aggregationType": "hour"|"day", "source": "API", ...}` returns a CSV list of Parquet file URLs, one per sampling point and dataset. Files are downloaded and parsed with PyArrow. The dataset ids were verified live: 1 = E2a, 2 = E1a.
- **Geographic coverage used:** Debrecen. The only sampling points returned are for station **HU0023A** (Debrecen Kalotaszeg tér).
- **Time coverage:**

| Pollutant | Interval | Dataset | From | To | Records | Valid |
|---|---|---|---|---|---|---|
| NO₂ | hour | E1a | 2020-01-01 | 2025-12-31 | 52,607 | 48,206 |
| NO₂ | hour | E2a | 2026-01-01 | present (≈ 2 h delay) | 8,262 | 7,987 |
| NOₓ (as NO₂) | hour | E1a / E2a | 2020-01-01 | present | 60,869 | 56,197 |
| O₃ | hour | E1a / E2a | 2020-01-01 | present | 60,869 | 59,772 |
| SO₂ | hour | E1a / E2a | 2020-01-01 | present | 60,869 | 55,787 |
| CO | hour | E1a | 2020-01-01 | 2025-12-31 | 52,607 | 50,723 |
| CO | hour | E2a | 2026-03-03 | present | 6,787 | 6,739 |
| PM10 | hour | E2a | 2026-01-01 | present | 8,262 | 8,168 |
| PM10 | day (reference method) | E1a | 2020-01-01 | 2025-12-31 | 2,192 | 2,149 |
| PM2.5 | day (reference method) | E1a | 2020-01-01 | 2025-12-31 | 2,192 | 348 |

  Total: 315,516 observation records. Timestamps in the table are local standard time (UTC+1) dates. E1a for a year becomes available after the member state's annual reporting, typically in the second half of the following year. Until then the current year exists only as E2a.
- **Update frequency:** E2a is updated several times a day (the latest values observed were about 1–2 hours old). E1a is updated annually.
- **Variables:** concentration value, unit, `Start`/`End` (UTC+01:00), `Validity` (1 valid, 2 valid below detection limit, 3 valid but out of range, −1 invalid, −99 not valid due to station maintenance or calibration), `Verification` (1 verified, 2 preliminary verified, 3 not verified), `ResultTime`, `DataCapture`, sampling-point id.
- **Known limitations:**
  - E2a is not validated and may be corrected or removed when E1a is published. The application stores both and prefers E1a for statistics where both exist.
  - PM10 hourly values are not reported before 2026. PM2.5 is reported only as daily gravimetric values, and 84 % of those days carry an invalid flag from the provider.
  - Only the urban-background station is reported for Debrecen.
- **Licence:** EEA standard re-use policy: free re-use with attribution ("© European Environment Agency").

## 2. HungaroMet OLM station network

- **Organisation:** HungaroMet Nonprofit Zrt. (Hungarian Meteorological Service), operator of the Országos Légszennyezettségi Mérőhálózat (OLM)
- **Dataset:** Station network information page ("Állomáshálózat")
- **Original URL:** <https://legszennyezettseg.met.hu/levegominoseg/informacio/allomashalozat>
- **Access method:** HTTP GET of the public page. The station list is embedded as a JSON array in the page and parsed by `app/ingestion/stations.py`. A snapshot (`data/reference/olm_stations_debrecen.json`) is bundled as an offline fallback and can be refreshed with `python -m app.cli refresh-stations`.
- **Geographic coverage:** Hungary. The Debrecen records are filtered by name; the page has 4 records for 3 distinct sites.
- **Verified Debrecen stations:**

| OLM id | Name | Type | Latitude | Longitude | Components (official list) |
|---|---|---|---|---|---|
| 25 | Debrecen Kalotaszeg tér (EEA HU0023A) | Automatic, urban background | 47.513384 | 21.624621 | NO, NO₂, NOₓ, SO₂, CO, O₃, PM10, PM2.5, BTEX |
| 91 | Debrecen Hajnal u. | Automatic, urban traffic | 47.530964 | 21.639411 | per OLM page |
| 27 (manual network) | Debrecen (Rózsahegy u. 4.) | Manual sampling site | 47.542031 | 21.633675 | NO₂ (manual) |

  The page lists the Kalotaszeg tér site twice, once as the automatic station and once as a manual sampling point with identical coordinates. These records are merged.
- **Update frequency:** irregular (when the network changes).
- **Known limitations:** the page gives metadata only. Measurements for OLM stations are served by an internal endpoint that requires a Google reCAPTCHA token per request. That endpoint is deliberately not used, because automating CAPTCHA solving would circumvent an access control. Hajnal u. and Rózsahegy u. are therefore shown on the map as official stations without accessible measurements.
- **Licence:** public information of HungaroMet; attributed as "HungaroMet – Országos Légszennyezettségi Mérőhálózat".

## 3. Open-Meteo weather (ERA5)

- **Organisation:** Open-Meteo (open-source weather API), based on ECMWF ERA5 / ERA5-Land reanalysis (Copernicus Climate Change Service)
- **Dataset:** Historical Weather API (archive); Forecast API `past_days` for the last days not yet in ERA5
- **Original URLs:** <https://open-meteo.com/en/docs/historical-weather-api>, endpoint `https://archive-api.open-meteo.com/v1/archive`; `https://api.open-meteo.com/v1/forecast`
- **Access method:** HTTP GET with the station coordinates (47.5134, 21.6246), `timezone=UTC` and `wind_speed_unit=ms`, in yearly chunks.
- **Variables:** `temperature_2m`, `relative_humidity_2m`, `wind_speed_10m`, `wind_direction_10m`, `surface_pressure`, `precipitation`, `boundary_layer_height`
- **Time coverage:** 2020-01-01 00:00 UTC → present. 60,888 hours are archive data. The most recent hours, flagged with source `open-meteo:recent-analysis`, come from the forecast model's analysis and are replaced by ERA5 once that becomes available, about 5 days later.
- **Update frequency:** ERA5 daily (about 5-day delay); recent analysis hourly.
- **Known limitations:** reanalysis at about 25–30 km (ERA5) and 9–11 km (ERA5-Land) resolution. This is a gridded estimate, not a measurement at the monitoring site. The boundary-layer height comes from ERA5 only.
- **Licence:** CC BY 4.0. Attribution: "Weather data by Open-Meteo.com", which contains modified Copernicus Climate Change Service information.

## 4. Copernicus CAMS European air-quality ensemble

- **Organisation:** Copernicus Atmosphere Monitoring Service (CAMS), ECMWF, accessed through the Open-Meteo Air Quality API
- **Dataset:** CAMS European air-quality forecasts and analyses (ensemble median, about 0.1° resolution)
- **Original URLs:** <https://atmosphere.copernicus.eu/>, <https://open-meteo.com/en/docs/air-quality-api>; endpoint `https://air-quality-api.open-meteo.com/v1/air-quality?domains=cams_europe`
- **Access method:** HTTP GET, hourly variables `pm2_5`, `pm10`, `nitrogen_dioxide`, `ozone`, `sulphur_dioxide`, `carbon_monoxide`. CO is converted from µg/m³ to mg/m³.
- **Time coverage:** 2020-01-01 → present + 2 days. 365,760 values; 354 future hours are stored with `is_forecast = true`.
- **Use in the application:** a model reference line on the station comparison page only. It is never shown as a measurement and never used in quality scores or anomaly detection. Forecast hours are labelled.
- **Known limitations:** a regional chemistry-transport model. It does not resolve local sources and street canyons, and its historical part is a reanalysis/analysis whose configuration changed over time. Direct access to the Copernicus Atmosphere Data Store requires an account and API key, so the keyless Open-Meteo distribution is used.
- **Licence:** Copernicus licence (free, attribution "Contains modified Copernicus Atmosphere Monitoring Service information"); Open-Meteo CC BY 4.0.

## 5. Sources investigated and not integrated

| Source | Finding |
|---|---|
| OLM measurement download (legszennyezettseg.met.hu data query) | Requires a reCAPTCHA token for each request; no documented API. Not used. |
| EEA Discomap legacy download service | Superseded by the Azure download service used above. |
| CAMS Atmosphere Data Store (ADS) | Requires a user account and API key; the same ensemble is available keyless through Open-Meteo. |
| Low-cost sensor networks (e.g. Sensor.Community) | Not official measurements, with uncalibrated sensors. Excluded so that the map shows official stations only. |

## Provenance in the application

- Every observation stores its source (`eea_e1a`, `eea_e2a`), sampling point, provider validity and verification flag, and result time. The UI shows source and verification state on cards, tooltips, tables and exports.
- `/api/sources` and the **Sources** page and the status-bar notifications show each source's availability, last success, last error and the latest sync runs with their counts.
- Reports include source references and the generation timestamp.
