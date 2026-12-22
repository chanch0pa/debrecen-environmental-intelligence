# Design system: "Pixel"

The interface follows two references: a light-grey agency page with a black pixel landscape and a plain grotesque headline, and the EX8 software site with a black canvas, pixel display type, dotted dividers and square outlined buttons. The code is in `frontend/src/index.css`.

## Direction

- **Product:** shows what is in the air in Debrecen and separates real pollution episodes from sensor faults.
- **Character:** dry, exact, a little playful.
- **World:** a measuring instrument and a grid of hours, where every hour is one cell, like a pixel.
- **Moment:** the overview hero. A light-grey field where each black column is a real 3-hour mean of the last 7 days, the loose pixel above it is the hourly peak, and small grey numbers mark the start of each day.
- **Signature:** pixel type for titles and large figures.

## Tokens

| Role | Value |
|---|---|
| Canvas | `#000000` |
| Pixel field | `#e4e4e4` with `#1c1c1c` cells |
| Text | `#ededed` primary, `#8c8c8c` secondary, `#5f5f5f` muted |
| Lines | white at 12 % for hairlines; dotted rules of 1 px dots every 4 px |
| Status | good `#56c98b`, moderate `#e6b04a`, poor `#e2834c`, critical `#e5534b`, always with a text label |
| Chart series | `#ededed`, `#8c8c8c`, `#5f5f5f`; one series leads in off-white |
| Type | Geist for text, Silkscreen for page titles and large figures |
| Corners | square everywhere |

There is no accent hue. The primary button is filled off-white with black text; every other action is outlined with a trailing ↗ or an underlined uppercase link.

## Components

- **Header:** pixel mark and the two-line product name on the left, uppercase links on the right; below 1280 px they fold into "Menu ≡", which opens a full-height list in pixel type.
- **Sections on the overview:** separated by dotted rules, each with a vertical uppercase label on the left and an uppercase title with a short white bar under it.
- **Stat strip:** four pixel figures with dotted vertical separators.
- **Reporting station:** a square map, specs with line icons, a filled and an underlined action, and an outline drawing of a monitoring cabin, built in SVG.
- **How it works:** a pixel time series with one outlying column, drawn with stacked outlines.
- **Footer:** underlined links, the data credit and the project links.

## Motion

Built with Motion (`motion/react`) and CSS; the pieces live in `frontend/src/components/motion.tsx` and `frontend/src/index.css`. The patterns follow the public [Motion examples](https://motion.dev/examples?platform=react) and are written from scratch for this app.

- **Buttons:** on hover a fill wipes in from the left and the label rolls over to a second copy of itself. On press the button sinks at once and springs back on release, and a few square pixels burst out from the press point.
- **Tiles and rows:** clickable tiles light up four corner pixels on hover and keep them while selected. They shrink slightly on press.
- **Links and switches:** the menu underline and the white block in segmented controls slide to the new choice.
- **Titles:** page titles scramble through pixel glyphs and lock in left to right. Section titles rise word by word.
- **Scroll:** a thin line under the header shows how far down the page you are. Panels rise once as they come into view.
- **Charts:** lines draw from left to right and bars grow from the axis, again when the data changes. The correlation matrix fills in diagonally and the wind rose opens.
- **Numbers:** figures count from the old value to the new one.
- **Overview:** the pixel field steps up column by column, and a label with the values follows the pointer over it. The headline sinks away on scroll, the cabin drawing sketches itself and drifts a little, and the "how it works" text lights up word by word.
- **Map:** the panels slide in from their edges and the station markers drop into place.
- **Stations and anomalies:** filtered stations slide to their new places. In the anomaly list a white bar travels to the selected event and its explanation slides in.

Rules:

- Entrances play once per element. Nothing loops except loading indicators.
- Motion never holds back data: a chart is shown in full if its animation cannot run.
- The "Animations" switch in the footer turns motion on or off. Until it is used, the app follows the system's "reduce motion" setting; after that, the choice is kept in the browser (`utils/motionPref.ts`).
- With animations off, elements fade, numbers and titles appear at their value, and the pixel burst is skipped.
