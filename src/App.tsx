import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Loader2, PlayCircle, RotateCcw, Upload } from "lucide-react";
import { CoachingReport } from "./components/CoachingReport";
import { KeyFramesStrip } from "./components/KeyFramesStrip";
import { TelemetryChart } from "./components/TelemetryChart";
import { VideoStage } from "./components/VideoStage";
import { computeBowlingStats } from "./lib/biomechanics";
import { getActiveEndpointLabel, requestBowlingCoaching } from "./lib/coachingClient";
import { analyzeBowlingVideoInBrowser, captureFrameDataUrl } from "./lib/poseAnalyzer";
import type {
  CoachingReportData,
  ExtractedBowlingStats,
  Handedness,
  KeyFrameCapture,
  KeyFramePhase,
  PoseFrameSample,
} from "./types/bowling";

function formatFeetInches(cm: number): string {
  const totalInches = Math.round(cm / 2.54);
  const feet = Math.floor(totalInches / 12);
  const inches = totalInches % 12;
  return `${feet}'${inches}"`;
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [durationSec, setDurationSec] = useState<number>(0);
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);

  const [handedness, setHandedness] = useState<Handedness>("right");
  const [bowlerHeightCm, setBowlerHeightCm] = useState<number>(175);
  const [showOverlay, setShowOverlay] = useState<boolean>(true);
  const [autoCoach, setAutoCoach] = useState<boolean>(true);

  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [analysisProgress, setAnalysisProgress] = useState<number>(0);
  const [analysisStatus, setAnalysisStatus] = useState<string>("");
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const [samples, setSamples] = useState<PoseFrameSample[]>([]);
  const [keyIndices, setKeyIndices] = useState<Record<KeyFramePhase, number>>({
    backswing: 0,
    release: 0,
    follow_through: 0,
  });
  const [keyFrames, setKeyFrames] = useState<KeyFrameCapture[]>([]);
  const [stats, setStats] = useState<ExtractedBowlingStats | null>(null);

  const [coachingReport, setCoachingReport] = useState<CoachingReportData | null>(null);
  const [isCoachingLoading, setIsCoachingLoading] = useState<boolean>(false);
  const [coachingError, setCoachingError] = useState<string | null>(null);

  const endpointLabel = getActiveEndpointLabel();

  useEffect(() => {
    return () => {
      if (videoUrl) {
        URL.revokeObjectURL(videoUrl);
      }
      abortControllerRef.current?.abort();
    };
  }, [videoUrl]);

  const handleSelectFile = useCallback(
    (file: File) => {
      abortControllerRef.current?.abort();
      if (videoUrl) {
        URL.revokeObjectURL(videoUrl);
      }
      const nextUrl = URL.createObjectURL(file);
      setVideoUrl(nextUrl);
      setFileName(file.name);
      setCurrentTimeSec(0);
      setDurationSec(0);
      setSamples([]);
      setKeyFrames([]);
      setStats(null);
      setAnalysisError(null);
      setCoachingReport(null);
      setCoachingError(null);
    },
    [videoUrl],
  );

  const triggerCoaching = useCallback(
    async (targetStats: ExtractedBowlingStats, targetFrames: KeyFrameCapture[]) => {
      setIsCoachingLoading(true);
      setCoachingError(null);
      try {
        const result = await requestBowlingCoaching(targetStats, targetFrames);
        setCoachingReport(result);
      } catch (err) {
        setCoachingError(
          err instanceof Error ? err.message : "Failed to generate coaching improvements.",
        );
      } finally {
        setIsCoachingLoading(false);
      }
    },
    [],
  );

  const handleRunAnalysis = async () => {
    if (!videoUrl) return;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsAnalyzing(true);
    setAnalysisProgress(2);
    setAnalysisStatus("Preparing video frames...");
    setAnalysisError(null);
    setCoachingReport(null);
    setCoachingError(null);

    try {
      const output = await analyzeBowlingVideoInBrowser({
        videoUrl,
        handedness,
        bowlerHeightCm,
        abortSignal: controller.signal,
        onProgress: (pct, msg) => {
          setAnalysisProgress(pct);
          setAnalysisStatus(msg);
        },
      });

      setSamples(output.samples);
      setKeyIndices(output.keyIndices);
      setKeyFrames(output.keyFrames);
      setStats(output.stats);

      if (output.stats.validPoseFramesCount < 3) {
        setAnalysisError(
          "PoseLandmarker detected fewer than 3 valid frames. Ensure the bowler's full arm and torso are visible in the clip.",
        );
        return;
      }

      if (videoRef.current) {
        videoRef.current.currentTime = output.stats.releaseTimestampSec;
        setCurrentTimeSec(output.stats.releaseTimestampSec);
      }

      if (autoCoach) {
        await triggerCoaching(output.stats, output.keyFrames);
      }
    } catch (err) {
      if ((err as Error)?.message !== "Analysis cancelled.") {
        setAnalysisError(
          err instanceof Error ? err.message : "MediaPipe PoseLandmarker failed on this video.",
        );
      }
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleJumpToTime = useCallback((timeSec: number) => {
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.currentTime = timeSec;
    }
    setCurrentTimeSec(timeSec);
  }, []);

  const handlePinKeyFrame = useCallback(
    async (phase: KeyFramePhase) => {
      if (!videoUrl || samples.length === 0) return;

      let closestIdx = 0;
      let bestDiff = Infinity;
      for (let i = 0; i < samples.length; i++) {
        const diff = Math.abs(samples[i].timestampSec - currentTimeSec);
        if (diff < bestDiff) {
          bestDiff = diff;
          closestIdx = i;
        }
      }

      const nextIndices = { ...keyIndices, [phase]: closestIdx };
      const sample = samples[closestIdx];
      const nextStats = computeBowlingStats(
        samples,
        nextIndices,
        handedness,
        bowlerHeightCm,
        durationSec,
      );

      try {
        const imageDataUrl = await captureFrameDataUrl(videoUrl, sample.timestampSec);
        const phaseLabels: Record<KeyFramePhase, string> = {
          backswing: "Backswing Peak",
          release: "Ball Release",
          follow_through: "Follow-Through Peak",
        };
        const nextFrames = keyFrames.map((kf) =>
          kf.phase === phase
            ? {
                phase,
                label: phaseLabels[phase],
                frameIndex: sample.frameIndex,
                timestampSec: sample.timestampSec,
                elbowAngleDeg: sample.elbowAngleDeg,
                wristSpeedMph: sample.wristSpeedMph,
                wristSpeedMs: sample.wristSpeedMs,
                imageDataUrl,
              }
            : kf,
        );
        setKeyIndices(nextIndices);
        setKeyFrames(nextFrames);
        setStats(nextStats);
      } catch (err) {
        setAnalysisError(
          err instanceof Error ? err.message : "Could not capture pinned video frame.",
        );
      }
    },
    [bowlerHeightCm, currentTimeSec, durationSec, handedness, keyFrames, keyIndices, samples, videoUrl],
  );

  const handleReset = () => {
    abortControllerRef.current?.abort();
    if (videoUrl) {
      URL.revokeObjectURL(videoUrl);
    }
    setVideoUrl(null);
    setFileName(null);
    setDurationSec(0);
    setCurrentTimeSec(0);
    setSamples([]);
    setKeyFrames([]);
    setStats(null);
    setAnalysisError(null);
    setCoachingReport(null);
    setCoachingError(null);
  };

  const timingStatusTone =
    stats?.releaseTimingStatus === "On-Time"
      ? "text-emerald-700"
      : stats?.releaseTimingStatus === "Early" || stats?.releaseTimingStatus === "Late"
      ? "text-amber-700"
      : "text-slate-600";

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Hidden shared file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleSelectFile(file);
          e.currentTarget.value = "";
        }}
      />

      {/* Top Bar (Strict 3-zone contract) */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200">
        <div className="max-w-[1400px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#stage"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            LaneMetrics
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a
              href="#stage"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Video Stage
            </a>
            <a
              href="#kinematics"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Kinematics
            </a>
            <a
              href="#keyframes"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Key Frames
            </a>
            <a
              href="#coaching"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Coaching Plan
            </a>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload Video</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 max-w-[1400px] w-full mx-auto px-6 py-6 space-y-6">
        {/* Page Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
              Bowling Delivery Biomechanics Analyzer
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              In-browser MediaPipe PoseLandmarker tracking for wrist velocity, elbow extension, and
              ball release timing paired with Gemini 2.5 Flash coaching.
            </p>
          </div>
          {videoUrl && (
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 bg-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear Video</span>
            </button>
          )}
        </div>

        {/* Asymmetric Split Console: Left Calibration Rail + Main Video Stage */}
        <div className="flex flex-col lg:flex-row items-stretch gap-6">
          <aside className="w-full lg:w-[330px] shrink-0 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-6">
            <div className="space-y-5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Bowler Calibration
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Scales 3D world and planar landmarks to physical speed units.
                </p>
              </div>

              {/* Handedness Segmented Selector */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700">
                  Bowling Hand
                </label>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setHandedness("right")}
                    className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      handedness === "right"
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Right-Handed
                  </button>
                  <button
                    type="button"
                    onClick={() => setHandedness("left")}
                    className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      handedness === "left"
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Left-Handed
                  </button>
                </div>
              </div>

              {/* Bowler Height Calibration */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="height-slider" className="font-medium text-slate-700">
                    Bowler Height
                  </label>
                  <span className="font-mono tabular-nums text-slate-900 font-semibold">
                    {bowlerHeightCm} cm · {formatFeetInches(bowlerHeightCm)}
                  </span>
                </div>
                <input
                  id="height-slider"
                  type="range"
                  min={145}
                  max={210}
                  step={1}
                  value={bowlerHeightCm}
                  onChange={(e) => setBowlerHeightCm(Number(e.target.value))}
                  className="w-full accent-sky-600 cursor-pointer"
                />
                <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-400">
                  <span>145 cm</span>
                  <span>175 cm</span>
                  <span>210 cm</span>
                </div>
              </div>

              {/* Auto-coach option */}
              <label className="flex items-start gap-2.5 pt-2 border-t border-slate-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoCoach}
                  onChange={(e) => setAutoCoach(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 accent-sky-600"
                />
                <span className="text-xs text-slate-600 leading-relaxed">
                  Automatically send extracted stats &amp; 3 key frames to{" "}
                  <span className="font-medium text-slate-900">gemini-2.5-flash</span> when pose
                  tracking completes.
                </span>
              </label>

              {analysisError && (
                <div className="flex items-start gap-2 p-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 text-xs">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{analysisError}</span>
                </div>
              )}
            </div>

            <div className="space-y-2.5 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={handleRunAnalysis}
                disabled={!videoUrl || isAnalyzing}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium bg-sky-600 hover:bg-sky-700 disabled:bg-slate-200 disabled:text-slate-500 text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
              >
                {isAnalyzing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Tracking Pose ({analysisProgress}%)</span>
                  </>
                ) : (
                  <>
                    <PlayCircle className="w-4 h-4" />
                    <span>{samples.length > 0 ? "Re-Run Pose Analysis" : "Analyze Delivery"}</span>
                  </>
                )}
              </button>
              <p className="text-[11px] text-slate-500 text-center">
                Runs MediaPipe PoseLandmarker locally in browser
              </p>
            </div>
          </aside>

          <div className="flex-1 min-w-0">
            <VideoStage
              videoUrl={videoUrl}
              fileName={fileName}
              handedness={handedness}
              samples={samples}
              keyFrames={keyFrames}
              currentTimeSec={currentTimeSec}
              durationSec={durationSec}
              showOverlay={showOverlay}
              isAnalyzing={isAnalyzing}
              analysisProgress={analysisProgress}
              analysisStatus={analysisStatus}
              onToggleOverlay={() => setShowOverlay((prev) => !prev)}
              onTimeUpdate={setCurrentTimeSec}
              onLoadedDuration={setDurationSec}
              onSelectFile={handleSelectFile}
              onPinKeyFrame={handlePinKeyFrame}
              videoRef={videoRef}
            />
          </div>
        </div>

        {/* 4-Column Kinematic Readout Strip */}
        <section id="kinematics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
            <div className="text-xs font-medium text-slate-500">Peak Wrist Speed</div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-3xl font-mono tabular-nums font-bold text-slate-900">
                {stats ? stats.peakWristSpeedMph.toFixed(1) : "—"}
              </span>
              <span className="text-xs font-mono text-slate-500">mph</span>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-500">
              {stats
                ? `${stats.peakWristSpeedMs.toFixed(2)} m/s · Release ${stats.releaseWristSpeedMph.toFixed(1)} mph`
                : "3D + planar velocity"}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
            <div className="text-xs font-medium text-slate-500">Elbow Angle at Release</div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-3xl font-mono tabular-nums font-bold text-slate-900">
                {stats?.elbowAngleAtReleaseDeg !== null &&
                stats?.elbowAngleAtReleaseDeg !== undefined
                  ? stats.elbowAngleAtReleaseDeg.toFixed(1)
                  : "—"}
              </span>
              <span className="text-xs font-mono text-slate-500">deg</span>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-500">
              {stats
                ? `Backswing ${stats.elbowAngleAtBackswingDeg ?? "—"}° · Follow ${stats.elbowAngleAtFollowThroughDeg ?? "—"}°`
                : "Target pendulum: 165°–180°"}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
            <div className="text-xs font-medium text-slate-500">Ball Release Timing</div>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-mono tabular-nums font-bold text-slate-900">
                {stats ? stats.downswingDurationMs : "—"}
              </span>
              <span className="text-xs font-mono text-slate-500">ms</span>
              {stats && (
                <span className={`text-xs font-semibold ml-1 ${timingStatusTone}`}>
                  · {stats.releaseTimingStatus}
                </span>
              )}
            </div>
            <div className="text-xs text-slate-500 truncate" title={stats?.releaseTimingDetail}>
              {stats ? stats.releaseTimingDetail : "Downswing backswing-to-release tempo"}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
            <div className="text-xs font-medium text-slate-500">Pose Tracking Coverage</div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-3xl font-mono tabular-nums font-bold text-slate-900">
                {stats ? `${stats.validPoseFramesCount}` : "—"}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {stats ? `/ ${stats.sampledFramesCount} frames` : "frames"}
              </span>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-500">
              {stats
                ? `Release @ ${stats.releaseTimestampSec.toFixed(2)}s · Clip ${stats.videoDurationSec.toFixed(2)}s`
                : "MediaPipe PoseLandmarker"}
            </div>
          </div>
        </section>

        {/* Time-series Telemetry Chart */}
        <TelemetryChart
          samples={samples}
          keyFrames={keyFrames}
          currentTimeSec={currentTimeSec}
          onSeekToTime={handleJumpToTime}
        />

        {/* 3 Extracted Key Frames */}
        <KeyFramesStrip keyFrames={keyFrames} onJumpToFrame={handleJumpToTime} />

        {/* Gemini 2.5 Flash Coaching Report */}
        <CoachingReport
          report={coachingReport}
          isLoading={isCoachingLoading}
          error={coachingError}
          canGenerate={Boolean(stats && keyFrames.length === 3 && stats.validPoseFramesCount >= 3)}
          endpointLabel={endpointLabel}
          onGenerate={() => {
            if (stats && keyFrames.length === 3) {
              triggerCoaching(stats, keyFrames);
            }
          }}
        />
      </main>
    </div>
  );
}
