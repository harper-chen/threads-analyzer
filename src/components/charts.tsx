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

interface MatrixProps {
  title: string;
  points: { label: string; share: number; lift: number; count: number; reliable: boolean; quadrant: string }[];
  avgShare: number;
}

const QUADRANT_COLOR: Record<string, string> = {
  grow: "var(--good)",
  core: "var(--accent)",
  review: "var(--bad)",
  low: "#94a3b8",
  steady: "#c08a2e",
};

/** Content investment matrix: x = share of posts, y = performance vs the account's usual (1.0×). */
export function MatrixChart({ title, points, avgShare }: MatrixProps) {
  const H = 340, padL = 56, padR = 24, padT = 40, padB = 46;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const xmax = Math.max(...points.map((p) => p.share), avgShare, 0.05) * 1.2;
  const ymax = Math.max(2, ...points.map((p) => p.lift)) * 1.1;
  const sx = (v: number) => padL + (plotW * v) / xmax;
  const sy = (v: number) => padT + plotH - (plotH * v) / ymax;
  const maxCount = Math.max(...points.map((p) => p.count), 1);
  const r = (c: number) => 7 + 11 * Math.sqrt(c / maxCount);
  const xa = sx(avgShare), ya = sy(1);
  const corner = (x: number, y: number, anchor: "start" | "end", text: string, color: string) => (
    <text x={x} y={y} fontSize={12} fontWeight={700} textAnchor={anchor} fill={color} opacity={0.75}>{text}</text>
  );
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} fontFamily={FONT} style={{ width: "100%", height: "auto" }}>
      <text x={padL} y={20} fontSize={14} fontWeight={600} fill="var(--ink)">{title}</text>
      <rect x={padL} y={padT} width={xa - padL} height={ya - padT} fill="var(--good-bg)" opacity={0.6} />
      <rect x={xa} y={ya} width={padL + plotW - xa} height={padT + plotH - ya} fill="var(--bad-bg)" opacity={0.6} />
      <line x1={padL} x2={padL + plotW} y1={padT + plotH} y2={padT + plotH} stroke="var(--line)" />
      <line x1={padL} x2={padL} y1={padT} y2={padT + plotH} stroke="var(--line)" />
      <line x1={padL} x2={padL + plotW} y1={ya} y2={ya} stroke="var(--muted)" strokeDasharray="4 4" />
      <line x1={xa} x2={xa} y1={padT} y2={padT + plotH} stroke="var(--muted)" strokeDasharray="4 4" />
      <text x={padL + 4} y={ya + 13} fontSize={10} fill="var(--muted)">1.0× 帳號一般水準</text>
      <text x={xa + 4} y={padT + plotH - 6} fontSize={10} fill="var(--muted)">平均占比</text>
      {corner(padL + 8, padT + 16, "start", "值得加碼", "var(--good)")}
      {corner(padL + plotW - 8, padT + 16, "end", "主力強項", "var(--accent)")}
      {corner(padL + plotW - 8, padT + plotH - 22, "end", "重新檢視", "var(--bad)")}
      {corner(padL + 8, padT + plotH - 22, "start", "低優先", "#64748b")}
      {[0, 1, 2, 3, 4].map((i) => (
        <g key={i}>
          <text x={padL - 6} y={sy((ymax * i) / 4) + 4} fontSize={10} textAnchor="end" fill="var(--muted)">
            {((ymax * i) / 4).toFixed(1)}×
          </text>
          <text x={sx((xmax * i) / 4)} y={padT + plotH + 14} fontSize={10} textAnchor="middle" fill="var(--muted)">
            {Math.round(((xmax * i) / 4) * 100)}%
          </text>
        </g>
      ))}
      {points.map((p) => {
        const cx = sx(p.share), cy = sy(p.lift), rad = r(p.count);
        const right = cx < padL + plotW * 0.7;
        return (
          <g key={p.label} opacity={p.reliable ? 1 : 0.5}>
            <circle cx={cx} cy={cy} r={rad} fill={QUADRANT_COLOR[p.quadrant] ?? "var(--accent)"} fillOpacity={0.7} stroke="#fff" strokeWidth={1.5}>
              <title>{`${p.label}：${p.count} 篇（${Math.round(p.share * 100)}%），互動 ${p.lift}×${p.reliable ? "" : "，篇數少僅供參考"}`}</title>
            </circle>
            <text x={right ? cx + rad + 4 : cx - rad - 4} y={cy + 4} fontSize={11.5} fontWeight={600} textAnchor={right ? "start" : "end"} fill="var(--ink)">
              {p.label}
            </text>
          </g>
        );
      })}
      <text x={padL + plotW / 2} y={H - 8} fontSize={11} textAnchor="middle" fill="var(--muted)">發文占比（投入了多少內容資源）</text>
      <text x={14} y={padT + plotH / 2} fontSize={11} textAnchor="middle" fill="var(--muted)" transform={`rotate(-90 14 ${padT + plotH / 2})`}>
        互動倍數（中位數 ÷ 帳號一般）
      </text>
    </svg>
  );
}
