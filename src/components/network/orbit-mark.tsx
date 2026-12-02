/**
 * The Network page's orbit (Dec 2, 2026): you as the coral dot, and your
 * people as dots on three rings, drawn from the real counts. Connections
 * (you follow each other) are the nearest ring, then who you follow, then
 * who follows you. The open tab's ring is drawn in full ink. It is the
 * brand's "find your system", and only a picture: hidden from screen
 * readers, since the tabs say the same numbers in words.
 *
 * Each ring shows at most a handful of dots (6, 10, 14), so a big number
 * never turns into a smudge; the count itself is in the tab.
 */

export type OrbitCounts = { connections: number; following: number; followers: number };
export type OrbitRing = keyof OrbitCounts;

const RINGS: ReadonlyArray<{ key: OrbitRing; r: number; cap: number; turn: number }> = [
  { key: "connections", r: 22, cap: 6, turn: -70 },
  { key: "following", r: 40, cap: 10, turn: -40 },
  { key: "followers", r: 58, cap: 14, turn: -85 },
];

const C = 66;

function dotsOn(r: number, n: number, turn: number): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < n; i++) {
    const a = ((turn + (360 / n) * i) * Math.PI) / 180;
    out.push({ x: +(C + r * Math.cos(a)).toFixed(2), y: +(C + r * Math.sin(a)).toFixed(2) });
  }
  return out;
}

export function OrbitMark({ counts, active }: { counts: OrbitCounts | null; active: OrbitRing | null }) {
  return (
    <svg className="vnet-mark" viewBox="0 0 132 132" aria-hidden="true" focusable="false">
      {RINGS.map((ring) => {
        const on = active === ring.key ? "" : undefined;
        const n = counts ? Math.min(Math.max(0, counts[ring.key]), ring.cap) : 0;
        return (
          <g key={ring.key} data-on={on}>
            <circle className="ring" cx={C} cy={C} r={ring.r} data-on={on} />
            {dotsOn(ring.r, n, ring.turn).map((p, i) => (
              <circle key={i} className="person" cx={p.x} cy={p.y} r={2.6} />
            ))}
          </g>
        );
      })}
      <circle className="you" cx={C} cy={C} r={5} />
    </svg>
  );
}

/** The empty states' mark: your dot and one ring with no one on it yet. */
export function EmptyOrbit() {
  return (
    <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true" focusable="false">
      <circle cx="28" cy="28" r="21" fill="none" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1" />
      <circle cx="28" cy="28" r="4.5" fill="var(--coral)" />
    </svg>
  );
}
