'use client';

// A simple equirectangular map of the continental US (no map tiles or CDN): city markers for
// reference, bubbles sized by fraud count per H3 cell, and optional case points joined in time order.
import type { City, HexCell } from '@/lib/types';

const W = 640, H = 340, LON0 = -125, LON1 = -66, LAT0 = 24, LAT1 = 50;
const x = (lon: number) => ((lon - LON0) / (LON1 - LON0)) * W;
const y = (lat: number) => H - ((lat - LAT0) / (LAT1 - LAT0)) * H;

type Label = { key: string; x: number; y: number; text: string; anchor: 'start' | 'end'; stop?: boolean; bad?: boolean };
// Places labels at one font size (viewBox units): case stops first, then cities, right of the point or
// else left of it, skipping any city label that would overlap one already placed or leave the map.
function placeLabels(stops: { lat: number; lon: number; text: string; bad?: boolean }[], cities: City[], fs: number): Label[] {
  const boxes: [number, number, number, number][] = stops.map((p) => [x(p.lon) - 8, y(p.lat) - 8, x(p.lon) + 8, y(p.lat) + 8]);
  const free = (b: [number, number, number, number]) => b[0] >= 0 && b[2] <= W && b[1] >= 0 && b[3] <= H
    && boxes.every((o) => b[2] < o[0] || b[0] > o[2] || b[3] < o[1] || b[1] > o[3]);
  const out: Label[] = [];
  const add = (key: string, px: number, py: number, text: string, gap: number, extra: Partial<Label>, force: boolean) => {
    const w = text.length * fs * 0.6;
    for (const anchor of ['start', 'end'] as const) {
      const lx = anchor === 'start' ? px + gap : px - gap;
      const b: [number, number, number, number] = anchor === 'start' ? [lx, py - fs, lx + w, py + 2] : [lx - w, py - fs, lx, py + 2];
      if (free(b) || (force && anchor === 'end')) { boxes.push(b); out.push({ key, x: lx, y: py, text, anchor, ...extra }); return; }
    }
  };
  stops.forEach((p, i) => add(`s${i}`, x(p.lon), Math.min(H - 3, y(p.lat) + fs + 2), p.text, 8, { stop: true, bad: p.bad }, true));
  cities.forEach((c) => add(c.CITY, x(c.LON), y(c.LAT) - 3, c.CITY, 4, {}, false));
  return out;
}

export function FraudMap({ cities, hex = [], path = [], label }: {
  cities: City[]; hex?: HexCell[]; path?: { lat: number; lon: number; text: string; bad?: boolean }[]; label: string;
}) {
  const max = Math.max(1, ...hex.map((h) => h.FRAUD_TXNS));
  // Swipes in the same city share one marker: times are joined and a flagged swipe wins the color.
  const stops: { lat: number; lon: number; text: string; bad?: boolean }[] = [];
  for (const pt of path) {
    const last = stops[stops.length - 1];
    if (last && Math.abs(last.lat - pt.lat) < 0.05 && Math.abs(last.lon - pt.lon) < 0.05) { last.text += ` · ${pt.text}`; last.bad ||= pt.bad; }
    else stops.push({ ...pt });
  }
  // Two label sets so text stays about 11 px on screen: a larger one for the narrow phone-width map.
  const sets = [{ cls: 'hidden md:inline', labels: placeLabels(stops, cities, 11) }, { cls: 'md:hidden', labels: placeLabels(stops, cities, 22) }];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto rounded" style={{ background: 'var(--surface-2)' }} role="img" aria-label={label}>
      {[30, 40].map((lat) => <line key={lat} x1={0} x2={W} y1={y(lat)} y2={y(lat)} stroke="var(--line)" strokeDasharray="3 4" />)}
      {[-115, -100, -85, -75].map((lon) => <line key={lon} y1={0} y2={H} x1={x(lon)} x2={x(lon)} stroke="var(--line)" strokeDasharray="3 4" />)}
      {hex.map((h) => (
        <circle key={h.H3_CELL} cx={x(h.LON)} cy={y(h.LAT)} r={4 + 22 * Math.sqrt(h.FRAUD_TXNS / max)}
          fill="var(--fraud)" fillOpacity={0.28} stroke="var(--fraud)" strokeOpacity={0.7}>
          <title>{`H3 cell ${h.H3_CELL}: ${h.FRAUD_TXNS} fraud transactions, $${Math.round(h.FRAUD_LOSS).toLocaleString()}`}</title>
        </circle>
      ))}
      {cities.map((c) => <circle key={c.CITY} cx={x(c.LON)} cy={y(c.LAT)} r={2.2} fill="var(--muted)"><title>{c.CITY}</title></circle>)}
      {stops.length > 1 && <polyline points={stops.map((p) => `${x(p.lon)},${y(p.lat)}`).join(' ')} fill="none" stroke="var(--signal)" strokeWidth={1.5} strokeDasharray="5 3" />}
      {stops.map((p, i) => (
        <circle key={i} cx={x(p.lon)} cy={y(p.lat)} r={p.bad ? 7 : 6} fill={p.bad ? 'var(--fraud)' : 'var(--signal)'} stroke="var(--surface)" strokeWidth={2} style={p.bad ? { filter: 'drop-shadow(0 0 6px var(--fraud))' } : undefined} />
      ))}
      {sets.map(({ cls, labels }, si) => (
        <g key={si} className={cls} fontSize={si ? 22 : 11}>
          {labels.map((l) => <text key={l.key} x={l.x} y={l.y} textAnchor={l.anchor} fontWeight={l.stop ? 600 : undefined} fill={l.stop ? 'var(--ink)' : 'var(--muted)'}>{l.text}</text>)}
        </g>
      ))}
    </svg>
  );
}
