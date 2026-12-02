// Dependency-free SVG charts (server-renderable). Hover titles show exact values.

interface BarProps {
  title: string;
  labels: string[];
  values: number[];
  format?: (v: number) => string;
  highlightMax?: boolean;
  colors?: string[];
}

const W = 640;
const FONT = "system-ui, -apple-system, 'Noto Sans TC', sans-serif";

export function BarChart({ title, labels, values, format = (v) => String(v), highlightMax = true, colors }: BarProps) {
  const H = 260, padL = 52, padR = 12, padT = 36, padB = 40;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const vmax = Math.max(...values, 0) || 1;
  const bw = plotW / Math.max(values.length, 1);
  const best = highlightMax ? values.indexOf(Math.max(...values)) : -1;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} fontFamily={FONT} style={{ width: "100%", height: "auto" }}>
      <defs>
        <linearGradient id="barGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2d7a63" />
          <stop offset="100%" stopColor="#1f5c4a" />
        </linearGradient>
      </defs>
      <text x={padL} y={20} fontSize={14} fontWeight={600} fill="var(--ink)">{title}</text>
      {[0, 1, 2, 3, 4].map((i) => {
        const y = padT + plotH - (plotH * i) / 4;
        return (
          <g key={i}>
            <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--line)" strokeDasharray={i === 0 ? undefined : "3 4"} />
            <text x={padL - 6} y={y + 4} fontSize={10} textAnchor="end" fill="var(--muted)">{format((vmax * i) / 4)}</text>
          </g>
        );
      })}
      {values.map((v, i) => {
        const h = (plotH * v) / vmax;
        const x = padL + i * bw + bw * 0.15;
        const fill = colors?.[i] ?? (i === best ? "url(#barGrad)" : "var(--accent-soft)");
        return (
          <g key={labels[i]}>
            <rect x={x} y={padT + plotH - h} width={bw * 0.7} height={h} rx={4} fill={fill}>
              <title>{`${labels[i]}: ${format(v)}`}</title>
            </rect>
            {(labels.length <= 12 || i % 2 === 0) && (
              <text x={x + bw * 0.35} y={H - padB + 16} fontSize={10} textAnchor="middle" fill="var(--muted)">{labels[i]}</text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

interface ScatterProps {
  title: string;
  points: { x: number; y: number; outlier?: boolean; label?: string }[];
  xLabel: string;
  yLabel: string;
}

export function ScatterChart({ title, points, xLabel, yLabel }: ScatterProps) {
  const H = 280, padL = 56, padR = 16, padT = 36, padB = 44;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const xmax = Math.max(...points.map((p) => p.x), 1);
  const ymax = Math.max(...points.map((p) => p.y), 1);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} fontFamily={FONT} style={{ width: "100%", height: "auto" }}>
      <text x={padL} y={20} fontSize={14} fontWeight={600} fill="var(--ink)">{title}</text>
      <line x1={padL} x2={W - padR} y1={padT + plotH} y2={padT + plotH} stroke="var(--line)" />
      <line x1={padL} x2={padL} y1={padT} y2={padT + plotH} stroke="var(--line)" />
      {[0, 1, 2, 3, 4].map((i) => (
        <g key={i}>
          <text x={padL - 6} y={padT + plotH - (plotH * i) / 4 + 4} fontSize={10} textAnchor="end" fill="var(--muted)">
            {Math.round((ymax * i) / 4)}
          </text>
          <text x={padL + (plotW * i) / 4} y={padT + plotH + 14} fontSize={10} textAnchor="middle" fill="var(--muted)">
            {Math.round((xmax * i) / 4)}
          </text>
        </g>
      ))}
      {points.map((p, i) => (
        <circle
          key={i}
          cx={padL + (plotW * p.x) / xmax}
          cy={padT + plotH - (plotH * p.y) / ymax}
          r={p.outlier ? 5 : 4}
          fill={p.outlier ? "var(--bad)" : "var(--accent)"}
          fillOpacity={0.65}
          stroke="#fff"
          strokeWidth={1}
        >
          <title>{p.label ?? `${p.x}, ${p.y}`}</title>
        </circle>
      ))}
      <text x={padL + plotW / 2} y={H - 6} fontSize={11} textAnchor="middle" fill="var(--muted)">{xLabel}</text>
      <text x={14} y={padT + plotH / 2} fontSize={11} textAnchor="middle" fill="var(--muted)" transform={`rotate(-90 14 ${padT + plotH / 2})`}>
        {yLabel}
      </text>
    </svg>
  );
}
