import React, { useMemo, useState } from "react";
import type { KeyFrameCapture, PoseFrameSample } from "../types/bowling";

interface TelemetryChartProps {
  samples: PoseFrameSample[];
  keyFrames: KeyFrameCapture[];
  currentTimeSec: number;
  onSeekToTime: (timeSec: number) => void;
}

export function TelemetryChart({
  samples,
  keyFrames,
  currentTimeSec,
  onSeekToTime,
}: TelemetryChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const validSamples = useMemo(
    () => samples.filter((s) => s.hasPose),
    [samples],
  );

  const chartGeom = useMemo(() => {
    if (samples.length < 2) return null;
    const width = 820;
    const height = 220;
    const padL = 44;
    const padR = 44;
    const padT = 22;
    const padB = 28;
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;

    const minT = samples[0].timestampSec;
    const maxT = Math.max(minT + 0.1, samples[samples.length - 1].timestampSec);
    const maxSpeed = Math.max(
      18,
      ...samples.map((s) => s.wristSpeedMph * 1.15),
    );
    const minAngle = 80;
    const maxAngle = 185;

    const xOf = (t: number) => padL + ((t - minT) / (maxT - minT)) * innerW;
    const ySpeed = (mph: number) =>
      padT + innerH - (Math.max(0, Math.min(maxSpeed, mph)) / maxSpeed) * innerH;
    const yAngle = (deg: number) =>
      padT +
      innerH -
      ((Math.max(minAngle, Math.min(maxAngle, deg)) - minAngle) /
        (maxAngle - minAngle)) *
        innerH;

    const speedPoints = samples
      .map((s) => `${xOf(s.timestampSec).toFixed(1)},${ySpeed(s.wristSpeedMph).toFixed(1)}`)
      .join(" ");

    const angleSegments: string[] = [];
    let activePath = "";
    for (const s of samples) {
      if (s.hasPose && s.elbowAngleDeg !== null) {
        const pt = `${xOf(s.timestampSec).toFixed(1)},${yAngle(s.elbowAngleDeg).toFixed(1)}`;
        activePath = activePath ? `${activePath} L ${pt}` : `M ${pt}`;
      } else if (activePath) {
        angleSegments.push(activePath);
        activePath = "";
      }
    }
    if (activePath) angleSegments.push(activePath);

    return {
      width,
      height,
      padL,
      padR,
      padT,
      padB,
      innerW,
      innerH,
      minT,
      maxT,
      maxSpeed,
      minAngle,
      maxAngle,
      xOf,
      ySpeed,
      yAngle,
      speedPoints,
      angleSegments,
    };
  }, [samples]);

  if (!chartGeom || validSamples.length === 0) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-semibold text-slate-900">
            Wrist Speed & Elbow Angle Telemetry
          </h3>
          <span className="text-xs text-slate-500">Time-series trace</span>
        </div>
        <p className="text-sm text-slate-500">
          Run MediaPipe PoseLandmarker on your uploaded bowling video to plot frame-by-frame wrist
          velocity (mph) and elbow flexion (°).
        </p>
      </section>
    );
  }

  const activeSample =
    hoverIdx !== null && samples[hoverIdx] ? samples[hoverIdx] : null;

  const handlePointerMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * chartGeom.width;
    const ratio = (relX - chartGeom.padL) / chartGeom.innerW;
    if (ratio < 0 || ratio > 1) {
      setHoverIdx(null);
      return;
    }
    const targetT = chartGeom.minT + ratio * (chartGeom.maxT - chartGeom.minT);
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < samples.length; i++) {
      const diff = Math.abs(samples[i].timestampSec - targetT);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    setHoverIdx(bestIdx);
  };

  const handleClick = () => {
    if (activeSample) {
      onSeekToTime(activeSample.timestampSec);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Wrist Speed & Elbow Angle Telemetry
          </h3>
          <p className="text-xs text-slate-500">
            Click anywhere on the trace to scrub the video to that exact frame
          </p>
        </div>
        <div className="flex items-center gap-5 text-xs">
          <span className="inline-flex items-center gap-1.5 text-slate-700">
            <span className="w-3.5 h-0.5 bg-sky-600 inline-block" />
            <span>Wrist Speed (mph)</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-700">
            <span className="w-3.5 h-0.5 border-t-2 border-dashed border-amber-500 inline-block" />
            <span>Elbow Angle (°)</span>
          </span>
        </div>
      </div>

      <div className="relative">
        <svg
          viewBox={`0 0 ${chartGeom.width} ${chartGeom.height}`}
          className="w-full h-56 select-none cursor-crosshair"
          onMouseMove={handlePointerMove}
          onMouseLeave={() => setHoverIdx(null)}
          onClick={handleClick}
        >
          {/* Horizontal gridlines */}
          {[0.25, 0.5, 0.75, 1].map((frac) => {
            const y = chartGeom.padT + chartGeom.innerH * (1 - frac);
            const speedVal = Math.round(chartGeom.maxSpeed * frac);
            const angleVal = Math.round(
              chartGeom.minAngle + (chartGeom.maxAngle - chartGeom.minAngle) * frac,
            );
            return (
              <g key={frac}>
                <line
                  x1={chartGeom.padL}
                  y1={y}
                  x2={chartGeom.width - chartGeom.padR}
                  y2={y}
                  stroke="#E2E8F0"
                  strokeWidth="1"
                />
                <text
                  x={chartGeom.padL - 8}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px] font-mono tabular-nums"
                >
                  {speedVal}
                </text>
                <text
                  x={chartGeom.width - chartGeom.padR + 8}
                  y={y + 3}
                  textAnchor="start"
                  className="fill-amber-600 text-[10px] font-mono tabular-nums"
                >
                  {angleVal}°
                </text>
              </g>
            );
          })}

          {/* Baseline */}
          <line
            x1={chartGeom.padL}
            y1={chartGeom.padT + chartGeom.innerH}
            x2={chartGeom.width - chartGeom.padR}
            y2={chartGeom.padT + chartGeom.innerH}
            stroke="#CBD5E1"
            strokeWidth="1"
          />

          {/* Key frame vertical phase markers */}
          {keyFrames.map((kf) => {
            const x = chartGeom.xOf(kf.timestampSec);
            const shortLabel =
              kf.phase === "backswing"
                ? "BACKSWING"
                : kf.phase === "release"
                ? "RELEASE"
                : "FOLLOW";
            return (
              <g key={kf.phase}>
                <line
                  x1={x}
                  y1={chartGeom.padT}
                  x2={x}
                  y2={chartGeom.padT + chartGeom.innerH}
                  stroke={kf.phase === "release" ? "#0284C7" : "#94A3B8"}
                  strokeWidth={kf.phase === "release" ? "1.5" : "1"}
                  strokeDasharray={kf.phase === "release" ? undefined : "3 3"}
                />
                <text
                  x={x}
                  y={13}
                  textAnchor="middle"
                  className={`text-[9px] font-mono font-semibold ${
                    kf.phase === "release" ? "fill-sky-700" : "fill-slate-500"
                  }`}
                >
                  {shortLabel}
                </text>
              </g>
            );
          })}

          {/* Elbow Angle dashed curve */}
          {chartGeom.angleSegments.map((d, i) => (
            <path
              key={i}
              d={d}
              fill="none"
              stroke="#F59E0B"
              strokeWidth="1.8"
              strokeDasharray="4 3"
            />
          ))}

          {/* Wrist Speed solid curve */}
          <polyline
            fill="none"
            stroke="#0284C7"
            strokeWidth="2.2"
            strokeLinejoin="round"
            points={chartGeom.speedPoints}
          />

          {/* Current playhead marker */}
          {currentTimeSec >= chartGeom.minT && currentTimeSec <= chartGeom.maxT && (
            <line
              x1={chartGeom.xOf(currentTimeSec)}
              y1={chartGeom.padT}
              x2={chartGeom.xOf(currentTimeSec)}
              y2={chartGeom.padT + chartGeom.innerH}
              stroke="#0F172A"
              strokeWidth="1.5"
            />
          )}

          {/* Hover crosshair */}
          {activeSample && (
            <g>
              <line
                x1={chartGeom.xOf(activeSample.timestampSec)}
                y1={chartGeom.padT}
                x2={chartGeom.xOf(activeSample.timestampSec)}
                y2={chartGeom.padT + chartGeom.innerH}
                stroke="#64748B"
                strokeWidth="1"
              />
              <circle
                cx={chartGeom.xOf(activeSample.timestampSec)}
                cy={chartGeom.ySpeed(activeSample.wristSpeedMph)}
                r="4"
                fill="#0284C7"
                stroke="#FFFFFF"
                strokeWidth="1.5"
              />
              {activeSample.elbowAngleDeg !== null && (
                <circle
                  cx={chartGeom.xOf(activeSample.timestampSec)}
                  cy={chartGeom.yAngle(activeSample.elbowAngleDeg)}
                  r="4"
                  fill="#F59E0B"
                  stroke="#FFFFFF"
                  strokeWidth="1.5"
                />
              )}
            </g>
          )}

          {/* X-axis timestamps */}
          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const t = chartGeom.minT + frac * (chartGeom.maxT - chartGeom.minT);
            return (
              <text
                key={frac}
                x={chartGeom.xOf(t)}
                y={chartGeom.height - 8}
                textAnchor="middle"
                className="fill-slate-400 text-[10px] font-mono tabular-nums"
              >
                {t.toFixed(2)}s
              </text>
            );
          })}
        </svg>

        {activeSample && (
          <div className="mt-2 flex items-center justify-between text-xs font-mono tabular-nums text-slate-600 border-t border-slate-100 pt-2">
            <span>
              t = <strong className="text-slate-900">{activeSample.timestampSec.toFixed(2)}s</strong>
            </span>
            <span>
              Wrist:{" "}
              <strong className="text-sky-700">
                {activeSample.wristSpeedMph.toFixed(1)} mph ({activeSample.wristSpeedMs.toFixed(2)}{" "}
                m/s)
              </strong>
            </span>
            <span>
              Elbow:{" "}
              <strong className="text-amber-700">
                {activeSample.elbowAngleDeg !== null
                  ? `${activeSample.elbowAngleDeg.toFixed(1)}°`
                  : "—"}
              </strong>
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
