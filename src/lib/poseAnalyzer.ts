import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import type {
  Handedness,
  KeyFrameCapture,
  KeyFramePhase,
  PoseFrameSample,
  PoseLandmarkPoint,
} from "../types/bowling";
import {
  buildPoseSamples,
  computeBowlingStats,
  detectKeyFrameIndices,
  getArmIndices,
  POSE_INDICES,
  type RawFrameGeometry,
} from "./biomechanics";

let poseLandmarkerPromise: Promise<PoseLandmarker> | null = null;

async function createPoseLandmarkerInstance(): Promise<PoseLandmarker> {
  // Prefer local WASM assets copied into /public/mediapipe/wasm, with CDN fallback
  let vision;
  try {
    vision = await FilesetResolver.forVisionTasks("/mediapipe/wasm");
  } catch {
    vision = await FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm",
    );
  }

  const localModel = "/mediapipe/models/pose_landmarker_full.task";
  const cdnModel =
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";

  for (const modelAssetPath of [localModel, cdnModel]) {
    for (const delegate of ["GPU", "CPU"] as const) {
      try {
        const landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath, delegate },
          runningMode: "VIDEO",
          numPoses: 1,
          minPoseDetectionConfidence: 0.45,
          minPosePresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
          outputSegmentationMasks: false,
        });
        return landmarker;
      } catch {
        // Try next delegate or model path
      }
    }
  }

  throw new Error(
    "Unable to initialize MediaPipe PoseLandmarker in this browser. Check WebGL/WASM support.",
  );
}

export async function getPoseLandmarker(): Promise<PoseLandmarker> {
  if (!poseLandmarkerPromise) {
    poseLandmarkerPromise = createPoseLandmarkerInstance().catch((err) => {
      poseLandmarkerPromise = null;
      throw err;
    });
  }
  return poseLandmarkerPromise;
}

function seekVideoTo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const clamped = Math.max(0, Math.min(video.duration || 0, timeSec));
    if (Math.abs(video.currentTime - clamped) < 0.002 && video.readyState >= 2) {
      resolve();
      return;
    }

    let settled = false;
    const timeoutId = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve();
      }
    }, 1500);

    const onSeeked = () => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve();
      }
    };
    const onError = () => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error("Failed while seeking video frame."));
      }
    };

    const cleanup = () => {
      window.clearTimeout(timeoutId);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
    };

    video.addEventListener("seeked", onSeeked);
    video.addEventListener("error", onError);
    video.currentTime = clamped;
  });
}

export async function captureFrameDataUrl(
  videoUrl: string,
  timestampSec: number,
  maxWidth = 768,
): Promise<string> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = videoUrl;

  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error("Unable to load video for frame capture."));
  });

  await seekVideoTo(video, timestampSec);
  const vw = video.videoWidth || 640;
  const vh = video.videoHeight || 360;
  const scale = Math.min(1, maxWidth / vw);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(vw * scale);
  canvas.height = Math.round(vh * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable.");
  }
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  video.src = "";
  return canvas.toDataURL("image/jpeg", 0.86);
}

export interface VideoAnalysisOutput {
  samples: PoseFrameSample[];
  keyIndices: Record<KeyFramePhase, number>;
  keyFrames: KeyFrameCapture[];
  stats: ReturnType<typeof computeBowlingStats>;
}

export async function analyzeBowlingVideoInBrowser(options: {
  videoUrl: string;
  handedness: Handedness;
  bowlerHeightCm: number;
  onProgress?: (progressPct: number, statusText: string) => void;
  abortSignal?: AbortSignal;
}): Promise<VideoAnalysisOutput> {
  const { videoUrl, handedness, bowlerHeightCm, onProgress, abortSignal } = options;

  onProgress?.(4, "Loading MediaPipe PoseLandmarker runtime...");
  const landmarker = await getPoseLandmarker();

  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = videoUrl;

  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error("Unable to decode uploaded video file."));
  });

  const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
  if (duration <= 0.1) {
    throw new Error("Video duration is too short or unreadable.");
  }

  const vw = video.videoWidth || 640;
  const vh = video.videoHeight || 360;
  const aspectRatio = vw / vh;

  // Target ~24 fps up to 240 frames max for crisp wrist velocity without freezing browser
  const maxFrames = 240;
  const targetFps = 24;
  const totalFrames = Math.min(maxFrames, Math.max(12, Math.floor(duration * targetFps)));
  const stepSec = duration / totalFrames;

  const canvas = document.createElement("canvas");
  const procScale = Math.min(1, 720 / vw);
  canvas.width = Math.round(vw * procScale);
  canvas.height = Math.round(vh * procScale);
  const ctx = canvas.getContext("2d", { willReadFrequently: false });
  if (!ctx) {
    throw new Error("Could not initialize video processing canvas.");
  }

  const rawFrames: RawFrameGeometry[] = [];
  // Monotonically increasing timestamp required by MediaPipe VIDEO running mode
  let lastTimestampMs = -1;

  for (let i = 0; i < totalFrames; i++) {
    if (abortSignal?.aborted) {
      video.src = "";
      throw new Error("Analysis cancelled.");
    }

    const tSec = Math.min(duration - 0.01, i * stepSec);
    await seekVideoTo(video, tSec);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const rawMs = Math.round(tSec * 1000);
    const tsMs = rawMs > lastTimestampMs ? rawMs : lastTimestampMs + 1;
    lastTimestampMs = tsMs;

    const result = landmarker.detectForVideo(canvas, tsMs);
    const landmarks =
      result.landmarks && result.landmarks.length > 0
        ? (result.landmarks[0] as PoseLandmarkPoint[])
        : null;
    const worldLandmarks =
      result.worldLandmarks && result.worldLandmarks.length > 0
        ? (result.worldLandmarks[0] as PoseLandmarkPoint[])
        : null;

    rawFrames.push({
      frameIndex: i,
      timestampSec: tSec,
      landmarks,
      worldLandmarks,
      aspectRatio,
    });

    const pct = 10 + Math.round(((i + 1) / totalFrames) * 76);
    onProgress?.(pct, `Tracking pose landmarks (${i + 1}/${totalFrames} frames)...`);
  }

  onProgress?.(90, "Computing wrist speed, elbow angle & release timing...");
  const samples = buildPoseSamples(rawFrames, handedness, bowlerHeightCm);
  const keyIndices = detectKeyFrameIndices(samples);
  const stats = computeBowlingStats(samples, keyIndices, handedness, bowlerHeightCm, duration);

  onProgress?.(95, "Extracting 3 key delivery frames...");
  const phases: Array<{ phase: KeyFramePhase; label: string }> = [
    { phase: "backswing", label: "Backswing Peak" },
    { phase: "release", label: "Ball Release" },
    { phase: "follow_through", label: "Follow-Through Peak" },
  ];

  const keyFrames: KeyFrameCapture[] = [];
  for (const item of phases) {
    const sample = samples[keyIndices[item.phase]] ?? samples[0];
    await seekVideoTo(video, sample.timestampSec);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const imageDataUrl = canvas.toDataURL("image/jpeg", 0.88);
    keyFrames.push({
      phase: item.phase,
      label: item.label,
      frameIndex: sample.frameIndex,
      timestampSec: sample.timestampSec,
      elbowAngleDeg: sample.elbowAngleDeg,
      wristSpeedMph: sample.wristSpeedMph,
      wristSpeedMs: sample.wristSpeedMs,
      imageDataUrl,
    });
  }

  video.src = "";
  onProgress?.(100, "Pose analysis complete.");

  return { samples, keyIndices, keyFrames, stats };
}

const SKELETON_EDGES: Array<[number, number]> = [
  [POSE_INDICES.LEFT_SHOULDER, POSE_INDICES.RIGHT_SHOULDER],
  [POSE_INDICES.LEFT_SHOULDER, POSE_INDICES.LEFT_HIP],
  [POSE_INDICES.RIGHT_SHOULDER, POSE_INDICES.RIGHT_HIP],
  [POSE_INDICES.LEFT_HIP, POSE_INDICES.RIGHT_HIP],
  [POSE_INDICES.LEFT_SHOULDER, POSE_INDICES.LEFT_ELBOW],
  [POSE_INDICES.LEFT_ELBOW, POSE_INDICES.LEFT_WRIST],
  [POSE_INDICES.RIGHT_SHOULDER, POSE_INDICES.RIGHT_ELBOW],
  [POSE_INDICES.RIGHT_ELBOW, POSE_INDICES.RIGHT_WRIST],
  [POSE_INDICES.LEFT_HIP, POSE_INDICES.LEFT_KNEE],
  [POSE_INDICES.LEFT_KNEE, POSE_INDICES.LEFT_ANKLE],
  [POSE_INDICES.RIGHT_HIP, POSE_INDICES.RIGHT_KNEE],
  [POSE_INDICES.RIGHT_KNEE, POSE_INDICES.RIGHT_ANKLE],
];

export function drawPoseOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  landmarks: PoseLandmarkPoint[],
  handedness: Handedness,
  elbowAngleDeg: number | null,
  wristSpeedMph: number,
) {
  ctx.clearRect(0, 0, width, height);
  const arm = getArmIndices(handedness);

  // Base body connections
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = "rgba(226, 232, 240, 0.72)";
  for (const [a, b] of SKELETON_EDGES) {
    const pA = landmarks[a];
    const pB = landmarks[b];
    if (!pA || !pB) continue;
    if ((pA.visibility ?? 1) < 0.25 || (pB.visibility ?? 1) < 0.25) continue;
    ctx.beginPath();
    ctx.moveTo(pA.x * width, pA.y * height);
    ctx.lineTo(pB.x * width, pB.y * height);
    ctx.stroke();
  }

  // Highlight bowling arm segments in calibrated cyan
  const armEdges: Array<[number, number]> = [
    [arm.shoulder, arm.elbow],
    [arm.elbow, arm.wrist],
  ];
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#0EA5E9";
  for (const [a, b] of armEdges) {
    const pA = landmarks[a];
    const pB = landmarks[b];
    if (!pA || !pB) continue;
    ctx.beginPath();
    ctx.moveTo(pA.x * width, pA.y * height);
    ctx.lineTo(pB.x * width, pB.y * height);
    ctx.stroke();
  }

  // Highlight slide ankle
  const slideAnkle = landmarks[arm.slideAnkle];
  if (slideAnkle && (slideAnkle.visibility ?? 1) > 0.25) {
    ctx.fillStyle = "#F59E0B";
    ctx.beginPath();
    ctx.arc(slideAnkle.x * width, slideAnkle.y * height, 5.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Draw joint nodes
  const keyJoints = [arm.shoulder, arm.elbow, arm.wrist];
  for (const idx of keyJoints) {
    const p = landmarks[idx];
    if (!p) continue;
    ctx.fillStyle = idx === arm.wrist ? "#38BDF8" : "#FFFFFF";
    ctx.strokeStyle = "#0284C7";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(p.x * width, p.y * height, idx === arm.wrist ? 6.5 : 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Draw elbow angle callout near elbow joint
  const elbow = landmarks[arm.elbow];
  if (elbow && elbowAngleDeg !== null) {
    const ex = elbow.x * width;
    const ey = elbow.y * height;
    const label = `${elbowAngleDeg.toFixed(0)}°`;
    ctx.font = "600 12px 'JetBrains Mono', monospace";
    const textW = ctx.measureText(label).width;
    const boxX = Math.min(width - textW - 18, Math.max(8, ex + 10));
    const boxY = Math.max(24, ey - 10);
    ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
    ctx.fillRect(boxX - 5, boxY - 14, textW + 10, 19);
    ctx.fillStyle = "#38BDF8";
    ctx.fillText(label, boxX, boxY);
  }

  // Draw wrist speed callout near wrist joint
  const wrist = landmarks[arm.wrist];
  if (wrist && wristSpeedMph > 0.2) {
    const wx = wrist.x * width;
    const wy = wrist.y * height;
    const label = `${wristSpeedMph.toFixed(1)} mph`;
    ctx.font = "600 12px 'JetBrains Mono', monospace";
    const textW = ctx.measureText(label).width;
    const boxX = Math.min(width - textW - 18, Math.max(8, wx + 12));
    const boxY = Math.min(height - 10, wy + 18);
    ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
    ctx.fillRect(boxX - 5, boxY - 14, textW + 10, 19);
    ctx.fillStyle = "#FBBF24";
    ctx.fillText(label, boxX, boxY);
  }
}
