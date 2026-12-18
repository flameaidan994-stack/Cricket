import React, { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Pause,
  Play,
  Upload,
} from "lucide-react";
import { drawPoseOverlay } from "../lib/poseAnalyzer";
import type {
  Handedness,
  KeyFrameCapture,
  KeyFramePhase,
  PoseFrameSample,
} from "../types/bowling";

interface VideoStageProps {
  videoUrl: string | null;
  fileName: string | null;
  handedness: Handedness;
  samples: PoseFrameSample[];
  keyFrames: KeyFrameCapture[];
  currentTimeSec: number;
  durationSec: number;
  showOverlay: boolean;
  isAnalyzing: boolean;
  analysisProgress: number;
  analysisStatus: string;
  onToggleOverlay: () => void;
  onTimeUpdate: (timeSec: number) => void;
  onLoadedDuration: (durationSec: number) => void;
  onSelectFile: (file: File) => void;
  onPinKeyFrame: (phase: KeyFramePhase) => void;
  videoRef: React.RefObject<HTMLVideoElement | null>;
}

const SPEED_OPTIONS = [0.25, 0.5, 1] as const;

export function VideoStage({
  videoUrl,
  fileName,
  handedness,
  samples,
  keyFrames,
  currentTimeSec,
  durationSec,
  showOverlay,
  isAnalyzing,
  analysisProgress,
  analysisStatus,
  onToggleOverlay,
  onTimeUpdate,
  onLoadedDuration,
  onSelectFile,
  onPinKeyFrame,
  videoRef,
}: VideoStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(0.5);
  const [isDragging, setIsDragging] = useState(false);

  // Find closest tracked sample for current video timestamp
  const currentSample = React.useMemo(() => {
    if (samples.length === 0) return null;
    let best = samples[0];
    let bestDiff = Math.abs(samples[0].timestampSec - currentTimeSec);
    for (let i = 1; i < samples.length; i++) {
      const diff = Math.abs(samples[i].timestampSec - currentTimeSec);
      if (diff < bestDiff) {
        best = samples[i];
        bestDiff = diff;
      }
    }
    return best;
  }, [samples, currentTimeSec]);

  // Synchronize canvas overlay whenever sample, time, or overlay visibility changes
  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;

    const w = video.videoWidth || 640;
    const h = video.videoHeight || 360;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (!showOverlay || !currentSample?.hasPose || !currentSample.landmarks) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    drawPoseOverlay(
      ctx,
      canvas.width,
      canvas.height,
      currentSample.landmarks,
      handedness,
      currentSample.elbowAngleDeg,
      currentSample.wristSpeedMph,
    );
  }, [currentSample, handedness, showOverlay, videoRef]);

  // Animation loop during playback for smooth time updates
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const tick = () => {
      const v = videoRef.current;
      if (v && !v.paused && !v.ended) {
        onTimeUpdate(v.currentTime);
        rafId = requestAnimationFrame(tick);
      } else {
        setIsPlaying(false);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, onTimeUpdate, videoRef]);

  const handleTogglePlay = async () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused || v.ended) {
      v.playbackRate = playbackRate;
      await v.play();
      setIsPlaying(true);
    } else {
      v.pause();
      setIsPlaying(false);
    }
  };

  const handleStepFrame = (direction: -1 | 1) => {
    const v = videoRef.current;
    if (!v) return;
    v.pause();
    setIsPlaying(false);
    const step = 1 / 24;
    const next = Math.max(0, Math.min(v.duration || 0, v.currentTime + direction * step));
    v.currentTime = next;
    onTimeUpdate(next);
  };

  const handleSpeedChange = (rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
    }
  };

  const handleScrub = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    const v = videoRef.current;
    if (v) {
      v.pause();
      setIsPlaying(false);
      v.currentTime = val;
    }
    onTimeUpdate(val);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith("video/")) {
      onSelectFile(file);
    }
  };

  return (
    <section
      id="stage"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
    >
      {/* Top stage metadata bar */}
      <div className="flex items-center justify-between gap-4 px-5 py-3 border-b border-slate-200 bg-white">
        <div className="flex items-center gap-2 text-xs text-slate-500 min-w-0">
          <span className="font-semibold text-slate-900 whitespace-nowrap">
            Video Analysis Stage
          </span>
          <span aria-hidden="true">·</span>
          <span className="truncate font-mono">
            {fileName || "No video loaded"}
          </span>
        </div>
        {videoUrl && (
          <div className="flex items-center gap-4 text-xs font-mono tabular-nums text-slate-600 shrink-0">
            <span>
              Elbow:{" "}
              <strong className="text-slate-900">
                {currentSample?.elbowAngleDeg !== null && currentSample?.elbowAngleDeg !== undefined
                  ? `${currentSample.elbowAngleDeg.toFixed(1)}°`
                  : "—"}
              </strong>
            </span>
            <span aria-hidden="true" className="text-slate-300">
              /
            </span>
            <span>
              Wrist:{" "}
              <strong className="text-slate-900">
                {currentSample ? `${currentSample.wristSpeedMph.toFixed(1)} mph` : "—"}
              </strong>
            </span>
          </div>
        )}
      </div>

      {/* Main viewport */}
      {!videoUrl ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`relative min-h-[420px] flex flex-col items-center justify-center p-8 text-center transition-colors ${
            isDragging ? "bg-sky-50/70" : "bg-slate-950"
          }`}
        >
          {/* Subtle calibration crosshair diagram */}
          <svg
            aria-hidden="true"
            viewBox="0 0 180 120"
            className="w-40 h-28 mb-5 text-slate-700"
            fill="none"
          >
            <rect
              x="10"
              y="10"
              width="160"
              height="100"
              rx="6"
              stroke="currentColor"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <circle cx="90" cy="40" r="8" stroke="#38BDF8" strokeWidth="1.5" />
            <path
              d="M90 48 L90 74 M90 54 L66 66 L52 84 M90 54 L112 62 M90 74 L76 100 M90 74 L106 100"
              stroke="#64748B"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <path
              d="M90 54 L66 66 L52 84"
              stroke="#0EA5E9"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <circle cx="66" cy="66" r="3" fill="#0EA5E9" />
            <circle cx="52" cy="84" r="3.5" fill="#FBBF24" />
          </svg>

          <h2
            className={`text-lg font-semibold mb-1.5 ${
              isDragging ? "text-slate-900" : "text-white"
            }`}
          >
            Drop a bowling delivery video to begin pose tracking
          </h2>
          <p
            className={`text-sm max-w-md mb-6 ${
              isDragging ? "text-slate-600" : "text-slate-400"
            }`}
          >
            MediaPipe PoseLandmarker runs directly in your browser. Side or rear-three-quarter
            camera angles provide the sharpest elbow angle and wrist speed tracking.
          </p>

          <label className="inline-flex items-center gap-2 px-4 py-2.5 bg-sky-600 hover:bg-sky-500 text-white text-sm font-medium rounded-lg cursor-pointer transition-colors">
            <Upload className="w-4 h-4" />
            <span>Select Video File</span>
            <input
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onSelectFile(file);
                e.currentTarget.value = "";
              }}
            />
          </label>
          <p className="mt-3 text-xs text-slate-500 font-mono">
            MP4 · MOV · WebM · Processed locally in browser
          </p>
        </div>
      ) : (
        <div className="relative bg-slate-950 flex items-center justify-center min-h-[420px] max-h-[540px] overflow-hidden">
          <video
            ref={videoRef}
            src={videoUrl}
            playsInline
            muted
            onLoadedMetadata={(e) => {
              onLoadedDuration(e.currentTarget.duration || 0);
            }}
            onEnded={() => setIsPlaying(false)}
            className="w-full h-full max-h-[540px] object-contain"
          />
          <canvas
            ref={canvasRef}
            className="pointer-events-none absolute inset-0 w-full h-full object-contain"
          />

          {/* Analysis Progress Overlay */}
          {isAnalyzing && (
            <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-[2px] flex flex-col items-center justify-center p-6 text-center">
              <div className="w-full max-w-sm bg-slate-900 border border-slate-700 rounded-xl p-5">
                <div className="flex items-center justify-between text-xs font-mono text-slate-300 mb-2">
                  <span>MediaPipe PoseLandmarker</span>
                  <span className="tabular-nums text-sky-400">{analysisProgress}%</span>
                </div>
                <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden mb-3">
                  <div
                    className="h-full bg-sky-500 transition-[width] duration-150"
                    style={{ width: `${analysisProgress}%` }}
                  />
                </div>
                <p className="text-xs text-slate-400">{analysisStatus}</p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Playback & Scrubber Bar */}
      {videoUrl && (
        <div className="p-4 border-t border-slate-200 bg-white space-y-3">
          {/* Timeline scrubber with keyframe tick markers */}
          <div className="relative pt-1">
            <input
              type="range"
              min={0}
              max={durationSec || 1}
              step={0.01}
              value={Math.min(currentTimeSec, durationSec || 1)}
              onChange={handleScrub}
              aria-label="Video timeline scrubber"
              className="w-full accent-sky-600 cursor-pointer h-1.5 bg-slate-200 rounded-lg"
            />
            {durationSec > 0 && keyFrames.length > 0 && (
              <div className="relative h-4 mt-1">
                {keyFrames.map((kf) => {
                  const pct = Math.max(0, Math.min(100, (kf.timestampSec / durationSec) * 100));
                  return (
                    <button
                      key={kf.phase}
                      type="button"
                      onClick={() => {
                        if (videoRef.current) {
                          videoRef.current.pause();
                          setIsPlaying(false);
                          videoRef.current.currentTime = kf.timestampSec;
                        }
                        onTimeUpdate(kf.timestampSec);
                      }}
                      style={{ left: `${pct}%` }}
                      title={`Jump to ${kf.label} (${kf.timestampSec.toFixed(2)}s)`}
                      className="absolute -translate-x-1/2 text-[10px] font-mono font-semibold text-sky-700 hover:text-sky-900 whitespace-nowrap cursor-pointer"
                    >
                      ▲ {kf.phase === "backswing" ? "BS" : kf.phase === "release" ? "REL" : "FT"}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleTogglePlay}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{isPlaying ? "Pause" : "Play"}</span>
              </button>

              <button
                type="button"
                onClick={() => handleStepFrame(-1)}
                title="Step back 1 frame"
                className="p-1.5 text-slate-700 hover:text-slate-900 border border-slate-200 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => handleStepFrame(1)}
                title="Step forward 1 frame"
                className="p-1.5 text-slate-700 hover:text-slate-900 border border-slate-200 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              <span className="ml-2 text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap">
                {currentTimeSec.toFixed(2)}s / {durationSec.toFixed(2)}s
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {/* Playback speed selector */}
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                {SPEED_OPTIONS.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => handleSpeedChange(rate)}
                    className={`px-2 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      playbackRate === rate
                        ? "bg-white text-slate-900 font-semibold shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {rate}x
                  </button>
                ))}
              </div>

              {/* Skeleton Overlay Toggle */}
              <button
                type="button"
                onClick={onToggleOverlay}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showOverlay
                    ? "border-sky-200 bg-sky-50 text-sky-800"
                    : "border-slate-200 bg-white text-slate-600 hover:text-slate-900"
                }`}
              >
                {showOverlay ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span>Skeleton</span>
              </button>

              {/* Manual frame pinning controls once pose samples exist */}
              {samples.length > 0 && (
                <div className="flex items-center gap-1 border-l border-slate-200 pl-2">
                  <span className="text-[11px] text-slate-500 mr-1 whitespace-nowrap">
                    Pin frame:
                  </span>
                  <button
                    type="button"
                    onClick={() => onPinKeyFrame("backswing")}
                    className="px-2 py-1 text-[11px] font-medium text-slate-700 hover:text-sky-700 border border-slate-200 hover:border-sky-300 rounded transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Backswing
                  </button>
                  <button
                    type="button"
                    onClick={() => onPinKeyFrame("release")}
                    className="px-2 py-1 text-[11px] font-medium text-slate-700 hover:text-sky-700 border border-slate-200 hover:border-sky-300 rounded transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Release
                  </button>
                  <button
                    type="button"
                    onClick={() => onPinKeyFrame("follow_through")}
                    className="px-2 py-1 text-[11px] font-medium text-slate-700 hover:text-sky-700 border border-slate-200 hover:border-sky-300 rounded transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Follow-Through
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
