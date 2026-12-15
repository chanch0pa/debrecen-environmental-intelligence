import { useEffect, useMemo, type ReactNode } from "react";
import L from "leaflet";
import { MapContainer, Marker, TileLayer, Tooltip as LTooltip, ZoomControl, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import type { MapResponse } from "../types/api";
import { NO_DATA_COLOR, markerColor } from "../utils/domain";
import { fmtNum } from "../utils/format";

export type MapStation = MapResponse["stations"][number];
export const DEBRECEN_CENTER: [number, number] = [47.5265, 21.631];

/** Dark basemap (CARTO, based on OpenStreetMap data). Labels stay legible on the dark tint. */
// Standard OpenStreetMap tiles (no key required); darkened client-side by the .map-dark CSS filter.
const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

function FlyTo({ target, zoom }: { target: [number, number] | null; zoom: number }) {
  const map = useMap();
  useEffect(() => {
    if (!target) return;
    const size = map.getSize();
    if (!size.x || !size.y) return; // container not laid out (hidden) — nothing to animate
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const z = Math.max(map.getZoom(), zoom);
    if (reduce) map.setView(target, z);
    else map.flyTo(target, z, { duration: 0.6 });
  }, [target, map, zoom]);
  return null;
}

function icon(color: string, selected: boolean, hollow: boolean, live: boolean) {
  return L.divIcon({
    className: "",
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    html: `<div class="station-marker${selected ? " selected" : ""}${hollow ? " hollow" : ""}" style="color:${color}">${live && !hollow ? '<span class="sweep"></span>' : ""}<span class="halo"></span><span class="core"></span></div>`,
  });
}

export function StationMap({ stations, unit, pollutantLabel, selected, onSelect, fly = null, zoom = 13, className = "", children, interactive = true }: {
  stations: MapStation[]; unit: string; pollutantLabel: string; selected?: string | null; onSelect?: (s: MapStation) => void;
  fly?: [number, number] | null; zoom?: number; className?: string; children?: ReactNode; interactive?: boolean;
}) {
  const icons = useMemo(() => new Map(stations.map((s) => {
    const access = s.data_access !== "none";
    const color = markerColor(s.eaqi?.index, access && s.value !== null);
    const live = access && s.freshness?.status === "current";
    return [s.id, icon(access ? color : NO_DATA_COLOR, selected === s.id, !access, live)];
  })), [stations, selected]);
  return (
    <div className={`map-dark overflow-hidden ${/\babsolute\b|\bfixed\b/.test(className) ? "" : "relative"} ${className}`}>
      <MapContainer center={DEBRECEN_CENTER} zoom={zoom} minZoom={9} maxZoom={18} className="h-full w-full" scrollWheelZoom={interactive} zoomControl={false} attributionControl>
        <TileLayer attribution={ATTRIBUTION} url={TILE_URL} />
        {interactive && <ZoomControl position="bottomright" />}
        <FlyTo target={fly} zoom={14} />
        {stations.map((s) => {
          const hasValue = s.value !== null;
          return (
            <Marker key={s.id} position={[s.latitude, s.longitude]} icon={icons.get(s.id)!} keyboard
              title={s.name} alt={s.name}
              eventHandlers={{ click: () => onSelect?.(s) }}>
              <LTooltip direction="top" offset={[0, -12]} className="hud-tip">
                <div className="text-[12px]">
                  <div className="">{s.name}</div>
                  <div className="text-[11.5px] opacity-80">
                    {hasValue ? `${pollutantLabel}: ${fmtNum(s.value)} ${unit} · ${s.eaqi?.label ?? "no index"}` : s.data_access === "none" ? "Official station · no accessible measurements" : `No valid ${pollutantLabel} value`}
                  </div>
                </div>
              </LTooltip>
            </Marker>
          );
        })}
      </MapContainer>
      {/* Subtle vignette + scan edge that frame the map without covering data. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 z-[400]" />
      {children}
    </div>
  );
}

/** Legend for marker states, always with text labels. */
export function MapLegend({ className = "" }: { className?: string }) {
  const rows = [
    { c: "#22e2a8", l: "Good / fair (EAQI 1–2)" },
    { c: "#ffb547", l: "Moderate (EAQI 3)" },
    { c: "#ff4d68", l: "Poor or worse (EAQI 4–6)" },
    { c: "#4f7fff", l: "Measured, no index" },
  ];
  return (
    <div className={`glass-float rounded-xl px-3 py-2 text-[11px] text-ink-2 ${className}`}>
      <div className="label-caps mb-1 !text-[9.5px]">Station status</div>
      {rows.map((r) => (
        <div key={r.l} className="flex items-center gap-2 py-[1px]"><span className="status-dot !h-[7px] !w-[7px]" style={{ color: r.c }} aria-hidden />{r.l}</div>
      ))}
      <div className="flex items-center gap-2 py-[1px]"><span aria-hidden className="inline-block h-[9px] w-[9px] rounded-full border-[1.5px]" style={{ borderColor: NO_DATA_COLOR }} />Official, no data access</div>
    </div>
  );
}
