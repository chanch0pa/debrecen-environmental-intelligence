# Design system: "Observatory"

The interface merges two dark style references:

- **Cosmos Network**: a quiet, institutional, near-black canvas. It uses one weight of type, ghost pill buttons, flat surfaces, stat strips and concentric diagrams.
- **Atlantic.vc**: a midnight observatory traced in light. It uses ice-white text and hairlines, one electric cobalt that highlights single words, monospaced instrument labels and one warm accent for action.

From each reference we kept what serves a data product that people must read quickly and trust. The tables below record what was chosen and why.

## What we kept from each

| Topic | Taken from | Decision | Why |
|---|---|---|---|
| Canvas | Both | `#000000` void canvas, strictly flat, no gradients, glows, shadows or blur | Both references insist on it. Flat surfaces keep numbers and charts the loudest thing on screen. |
| Surfaces | Atlantic | Panels are `#0d0d0f` drawn with a 1 px ice-white hairline (wireframe in light) | Outlines separate many dense panels better than filled cards, and they read as instruments. |
| Insets | Cosmos | Nested blocks inside panels use graphite `#1e1f20`; hover and selected use Atlantic slate `#2b2f33` | Tone stepping gives hierarchy without shadows. |
| Text | Atlantic | Primary text is ice white `#d8eaff`; headlines are pure white `#ffffff` (Cosmos) | The cool white matches an environmental, scientific product; pure white keeps headlines on top. |
| Secondary text | Cosmos plus Atlantic | `#999999` (Cosmos Fog) for secondary text, `#6c757f` (Atlantic Fog) only for metadata | Atlantic's muted greys are too dim for body copy on black; Cosmos Fog passes AA. |
| Weight | Both | Weight 400 only. Hierarchy comes from size, tracking and colour. `<b>` is shown as brighter colour, never bold. | Both references agree. |
| Typeface | Both (substitutes) | **Inter** for everything readable. The proprietary faces (The Future, Monument) are replaced by the substitute both references name. | One family, self-hosted, no licensing. |
| Tracking | Cosmos small, Atlantic large | +0.02 em at 12–14 px (Cosmos), −0.02 to −0.03 em at 32 px and above (Atlantic) | Small text stays legible and large numerals stay compact. |
| Labels | Atlantic | **JetBrains Mono** (Atlantic's named substitute), uppercase, 10–11 px, 0.16 em tracking, for labels, navigation and units; also used for all numbers | Gives instrument-like labels and tabular figures. |
| Accent | Atlantic | Electric cobalt `#1f58f2` for marks, selection and the primary data series. On text it lightens to `#7aa0ff` so it meets AA. It highlights **one word** in a headline. | Gives a single cool tracer through the interface. |
| Action | Atlantic | Signal orange `#ff4105` only for the active navigation marker and the one primary action (Sync now), always outlined | One warm thing on screen means "you are here / do this". |
| Live | Cosmos | Signal mint `#22e2a8` only for live or healthy status | Cosmos reserves mint for live state. Here it also means a good air-quality band. |
| Buttons | Cosmos | Ghost pills: transparent, 1 px border, 999 px radius, trailing arrow on navigational actions | The pill shape tells actions apart from 8 px data controls (Atlantic radius). |
| Radii | Atlantic | Panels 16 px, large panels 24 px, controls and tags 8 px, buttons are pills | Keeps radii subtle and consistent. |
| Navigation | Both | A single horizontal top bar instead of a sidebar: wordmark on the left, mono links, status and action on the right | Both references use top navigation. It frees the full width for maps and charts. |
| Hero | Cosmos | Two columns: a plain-language headline on the left, a concentric diagram on the right, and a stat strip underneath | The answer to "how is the air?" comes first, in a sentence. |
| Diagram | Cosmos | Concentric rings in concentric teal `#085556` with white annotations | Shows the EAQI scale as a diagram rather than a gauge. |
| Section mark | Atlantic | A small cobalt asterisk before page titles | Editorial wayfinding. |
| Frames | Atlantic | Focal panels get cobalt corner dots (a bordered container frame) | Replaces the previous HUD glow. |

## Left out on purpose

- Cosmos' inverted light "Chalk" surface: switching between light and dark inside a dashboard is jarring.
- Atlantic's 96 px display type and particle canvas: the dashboard is used daily, so page titles cap at 32–40 px.
- Carousels: all data stays visible, with no hidden slides.

## Data colours

These colours are exceptions to the monochrome rule, because they carry meaning.

- **Status:** good `#22e2a8`, warning `#ffb547`, serious `#ff8a4c`, critical `#ff4d68`. They always appear together with a text label.
- **Chart series:** `#4F7FFF`, `#E57A3C`, `#9B7BEA`. Checked with the data-visualisation palette validator against `#1e1f20`: lightness band, chroma, CVD separation, normal-vision floor and 3:1 contrast all pass.

## Writing

- Page titles name the task in a few words. Each page opens with the question it answers.
- Chart titles are questions ("How close is each pollutant to its limit?").
- Findings are written as sentences, never as code-like labels.

## Motion

Motion follows two references: Emil Kowalski's animation skills (`emilkowalski/skills`) for UI timing, and HyperFrames' motion doctrine (`heygen-com/hyperframes`) for choreography. The code is in `frontend/src/components/motion.tsx`.

Rules:

- Every animation has a reason: feedback, showing where something came from, making a state change readable, or, on a first visit only, delight. Data you are reading never moves for style.
- Curves: strong ease-out `cubic-bezier(0.23, 1, 0.32, 1)` for entrances and strong ease-in-out `cubic-bezier(0.77, 0, 0.175, 1)` for wipes. UI responses stay under 300 ms.
- Only `transform`, `opacity` and `clip-path` are animated (plus height for opening sections).
- Staggers use shrinking gaps (50, 40, 30, 25, 20 ms), so a group arrives as a wave.
- Entrances play once per session. Coming back to a page shows it at rest.
- Nothing loops for decoration. Motion that keeps going carries information: numbers count to new values, "15 min ago" stays current, the next sync counts down, and the Live badge pings once when fresh data arrives.
- With "reduce motion" switched on, nothing moves: elements fade in, numbers appear at their value, and charts show at once.

What moves:

| Where | What happens | Purpose |
|---|---|---|
| Overview headline | Words rise from below in a waterfall; the band word ("good") lands last, after a short pause | First-visit moment, puts the answer last |
| EAQI diagram | Reached rings draw outward from the centre, then the node travels to its band, then the leader line and label arrive | Explains the scale: each step causes the next |
| Stat strip and pollutant values | Numbers count up when they come into view, and from the old value when data refreshes | Shows the numbers as live |
| Pollutant rows | Rows rise in a short wave; limit bars grow from the left; sparklines draw | Reading order, then detail |
| Time-series charts | Plotted data wipes in from left to right, the way time runs, each time the data changes | Shows new data arriving instead of a flash |
| Bar charts | Bars rise from the baseline | Same, for counts |
| Navigation | The orange dot slides to the page you open | Shows where you moved from and to |
| Segmented controls | The selection slides between options | Same |
| Popovers | Grow from their trigger corner in 160 ms | Shows where they came from |
| Collapsible sections | Open and close in 240 ms; the "+" turns into "×" | Makes the state change readable |
| Live badge | Pings once when a new sync lands | Fresh data arrived |
| Pills | The arrow leans toward its target on hover (mouse only) | Feedback |
