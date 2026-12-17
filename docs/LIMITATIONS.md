# Known limitations

This list is maintained so that users do not over-interpret what the platform shows.

## Data coverage

1. **One station with accessible measurements.** Of the three official monitoring sites in Debrecen, only Kalotaszeg tér (urban background, EEA HU0023A) publishes data through an open interface. The urban-traffic station Hajnal u. is missing from the EEA dataset, and its OLM download is protected by a reCAPTCHA, which this software does not circumvent. Consequences:
   - Conditions at one background site do not represent the whole city, and particularly not traffic-exposed streets.
   - The station-comparison page compares the station with the CAMS model, not with a second station.
   - The station-inconsistency check is implemented and tested but cannot run on real data.
   - **No spatial interpolation** is displayed: one point cannot support a pollution surface, and the map says so.
2. **PM2.5** is available only as daily reference-method (gravimetric) values for 2020–2025, and the provider flags about 84 % of those days invalid. There is no hourly PM2.5 and no 2026 PM2.5, so the overview card shows the latest valid daily value labelled *Historical*.
3. **PM10** is hourly only from 2026 (E2a). Earlier years have daily reference-method values only.
4. **CO** has a gap from 1 January to 3 March 2026 in the up-to-date dataset.
5. **Current-year data are unverified (E2a).** They can be corrected or invalidated when the provider publishes the verified dataset (E1a), normally in the second half of the following year. The application replaces them automatically when E1a appears, and the confidence criteria mark unverified events.
6. **Latency:** E2a data arrive with about a 1–2 hour delay, and ERA5 weather with about a 5-day delay. Recent hours use forecast-model analysis weather, labelled as such.

## Representativeness of auxiliary data

7. **Weather** is ERA5 reanalysis for the grid cell (about 25–30 km), not a measurement at the monitoring site. Local effects (urban heat island, street-level wind) are not represented. Wind-direction analyses exclude calm hours.
8. **CAMS** concentrations come from a regional model (about 10 km). They are shown only as a model reference and never as measurements. CAMS forecast hours are labelled.

## Analytical limits

9. **Correlation is not causation.** Weather associations are confounded by shared seasonal and diurnal cycles. Hourly autocorrelation makes p-values overstate significance, so they are not presented as evidence.
10. **Unsupervised detection has no ground truth.** No accuracy, precision or recall can be stated. The categories are rule-based interpretations of statistical evidence, and the confidence level counts satisfied criteria; it is not a probability.
11. **Baseline sensitivity:**
    - The rolling 7-day baseline adapts to the season and to prolonged episodes. An episode that lasts more than several days gradually becomes "normal" and stops being flagged.
    - O₃ rarely produces events because of its wide diurnal range.
    - Very low concentrations near the detection limit (SO₂, CO) are protected by an absolute minimum scale, but small absolute changes can still yield moderate z-scores.
12. **Only elevated concentrations** are treated as environmental anomalies. Suspiciously low or constant values are handled by the data-quality checks.
13. **Reference-value comparisons are indicative.** Legal compliance assessment uses specific aggregation rules, data-capture requirements and allowed exceedance counts over a calendar year. The platform never states a regulatory violation.
14. **The overall overview band** is the worst EAQI band among *current* measurements at one station. It is not an official index for Debrecen.

## Engineering

15. **Database:** SQLite (WAL mode) is the default and the only tested backend. The SQLAlchemy models and the upsert logic avoid SQLite-specific SQL, but PostgreSQL/PostGIS was not tested, and no migration tooling (Alembic) is included. Schema changes currently require rebuilding the database, which the application can re-import automatically.
16. **Docker:** the `Dockerfile` and `docker-compose.yml` were written for this project, and the runtime layout they produce (code under `/app/backend`, frontend under `/app/frontend/dist`, empty data volume) was reproduced and tested locally: a clean start imported all sources and completed the analysis. Building the image itself could not be run in the development environment, which had no Docker engine.
17. **Single process:** synchronisation and analysis run in a background thread of the API process. This is adequate for one city. A multi-city deployment would need a separate worker and job queue.
18. **Rate limiting** is per process and in memory, which suits a single instance. Multiple replicas would need a shared store (e.g. Redis).
19. **Initial import** needs outbound internet access; the resulting database is about 190 MB (2020 → present). Without it, the application starts, shows the official station metadata from the bundled snapshot, and reports the sources as unavailable.
20. **Map tiles** are loaded from OpenStreetMap's public tile servers, which need internet access. The OSM tile usage policy applies to heavy use. The dark map style is a client-side CSS filter over the standard OSM tiles (no key-based dark basemap is used), so colours of map features are approximations.
