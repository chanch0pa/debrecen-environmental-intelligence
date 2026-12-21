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

Built with Motion (`motion/react`) and CSS; the pieces live in `frontend/src/components/motion.tsx`.

- **Buttons:** on hover a fill wipes in from the left and the text inverts; on press the button sinks 2 px with a slight squash, and a few square pixels burst out from the press point.
- **Links:** the underline slides across on hover; in the menu the white underline slides to the page you open.
- **Titles:** page titles in pixel type scramble through pixel glyphs and lock in left to right, like a dot-matrix display. Section titles rise word by word, and the short bar under them grows out after.
- **Overview:**
  - the pixel field steps up column by column, then the peak pixels appear;
  - the headline words rise out of their line;
  - the stat figures scramble in;
  - dotted rules draw from the left;
  - pollutant rows arrive in a wave, with their values counting up, limit bars growing and sparklines drawing;
  - the cabin drawing sketches itself stroke by stroke;
  - the "how it works" columns rise, and the outline layers slide down underneath.
- **Other pages:** each panel fades and rises once as it scrolls into view; the description follows the title.
- **Menu:** the panel slides in from the right and its links arrive one after another.
- Everything plays once per element as it comes into view. Staggers use shrinking gaps (50, 40, 30 … ms).
- With "reduce motion" switched on there is no movement: elements fade, numbers and titles appear at their value, and the pixel burst is skipped.
