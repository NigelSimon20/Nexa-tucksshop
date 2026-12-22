"use client";

import { useState } from "react";
import { money } from "@/lib/format";

/** Simple daily sales bar chart (USD). Values are in minor units. */
export function BarChart({ data }: { data: { day: string; total: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.total));
  const step = max <= 5000 ? 1000 : max <= 10000 ? 2500 : max <= 20000 ? 5000 : 10000;
  const top = Math.ceil(max / step) * step;
  const ticks = [0, top / 2, top];
  const W = 1000;
  const H = 260;
  const left = 70;
  const bottom = 28;
  const plotW = W - left - 10;
  const plotH = H - bottom - 10;
  const bw = plotW / data.length;
  const labelEvery = Math.max(1, Math.ceil(data.length / 8));

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-64 w-full" role="img" aria-label="Sales per day">
        {ticks.map((t) => {
          const y = 10 + plotH - (t / top) * plotH;
          return (
            <g key={t}>
              <line x1={left} x2={W - 10} y1={y} y2={y} stroke="var(--line)" />
              <text x={left - 8} y={y + 4} textAnchor="end" fontSize="13" fill="var(--subtle)">
                {money(t).replace(".00", "")}
              </text>
            </g>
          );
        })}
        {data.map((d, i) => {
          const h = (d.total / top) * plotH;
          const x = left + i * bw + bw * 0.12;
          return (
            <g key={d.day} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={left + i * bw} y={10} width={bw} height={plotH} fill="transparent" />
              <rect x={x} y={10 + plotH - h} width={bw * 0.76} height={Math.max(0, h)} rx={3} fill={hover === i ? "var(--chart-1-hover)" : "var(--chart-1)"} />
              {i % labelEvery === 0 && (
                <text x={x + bw * 0.38} y={H - 8} textAnchor="middle" fontSize="13" fill="var(--subtle)">
                  {d.day.slice(5)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {hover !== null && data[hover] && (
        <div className="pointer-events-none absolute top-0 rounded-md bg-navy-900 px-2 py-1 text-xs text-white shadow" style={{ left: `${((left + hover * bw) / W) * 100}%` }}>
          {data[hover].day}: {money(data[hover].total)}
        </div>
      )}
    </div>
  );
}
