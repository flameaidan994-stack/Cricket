import { ArrowUpRight } from "lucide-react";
import type { KeyFrameCapture } from "../types/bowling";

interface KeyFramesStripProps {
  keyFrames: KeyFrameCapture[];
  onJumpToFrame: (timestampSec: number) => void;
}

export function KeyFramesStrip({ keyFrames, onJumpToFrame }: KeyFramesStripProps) {
  return (
    <section id="keyframes" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            3 Extracted Key Delivery Frames
          </h2>
          <p className="text-sm text-slate-500">
            Automatically captured from your video and forwarded with biomechanical stats to Gemini
            2.5 Flash.
          </p>
        </div>
        {keyFrames.length === 3 && (
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {keyFrames[0].timestampSec.toFixed(2)}s → {keyFrames[1].timestampSec.toFixed(2)}s →{" "}
            {keyFrames[2].timestampSec.toFixed(2)}s
          </span>
        )}
      </div>

      {keyFrames.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
          <p className="text-sm text-slate-500">
            Key frames for Backswing Peak, Ball Release, and Follow-Through Peak will appear here
            once MediaPipe completes frame extraction.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {keyFrames.map((frame, index) => (
            <article
              key={frame.phase}
              className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
            >
              <button
                type="button"
                onClick={() => onJumpToFrame(frame.timestampSec)}
                className="relative aspect-video bg-slate-950 overflow-hidden group cursor-pointer text-left"
              >
                <img
                  src={frame.imageDataUrl}
                  alt={`${frame.label} at ${frame.timestampSec.toFixed(2)} seconds`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                />
                <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-slate-950/85 via-slate-950/40 to-transparent flex items-end justify-between px-3 pb-2">
                  <span className="text-xs font-mono tabular-nums font-semibold text-white">
                    t = {frame.timestampSec.toFixed(2)}s
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-300">
                    <span>Inspect</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </span>
                </div>
              </button>

              <div className="p-4 space-y-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  0{index + 1}. {frame.label}
                </h3>
                <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-slate-600">
                  <span>
                    Elbow:{" "}
                    <strong className="text-slate-900">
                      {frame.elbowAngleDeg !== null ? `${frame.elbowAngleDeg.toFixed(1)}°` : "N/A"}
                    </strong>
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span>
                    Wrist:{" "}
                    <strong className="text-slate-900">{frame.wristSpeedMph.toFixed(1)} mph</strong>
                  </span>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
