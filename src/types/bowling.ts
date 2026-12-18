export type Handedness = "right" | "left";

export type KeyFramePhase = "backswing" | "release" | "follow_through";

export interface PoseLandmarkPoint {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

export interface PoseFrameSample {
  frameIndex: number;
  timestampSec: number;
  hasPose: boolean;
  confidence: number;
  elbowAngleDeg: number | null;
  wristSpeedMs: number;
  wristSpeedMph: number;
  wristRelY: number | null;
  wristRelX: number | null;
  wristSlideDeltaX: number | null;
  slideAnkleSpeedNorm: number | null;
  kneeFlexDeg: number | null;
  shoulderTiltDeg: number | null;
  landmarks: PoseLandmarkPoint[] | null;
}

export interface KeyFrameCapture {
  phase: KeyFramePhase;
  label: string;
  frameIndex: number;
  timestampSec: number;
  elbowAngleDeg: number | null;
  wristSpeedMph: number;
  wristSpeedMs: number;
  imageDataUrl: string;
}

export interface ExtractedBowlingStats {
  handedness: Handedness;
  bowlerHeightCm: number;
  videoDurationSec: number;
  sampledFramesCount: number;
  validPoseFramesCount: number;
  peakWristSpeedMph: number;
  peakWristSpeedMs: number;
  releaseWristSpeedMph: number;
  releaseWristSpeedMs: number;
  elbowAngleAtBackswingDeg: number | null;
  elbowAngleAtReleaseDeg: number | null;
  elbowAngleAtFollowThroughDeg: number | null;
  minElbowAngleDeg: number | null;
  maxElbowAngleDeg: number | null;
  backswingTimestampSec: number;
  releaseTimestampSec: number;
  followThroughTimestampSec: number;
  downswingDurationMs: number;
  followThroughDurationMs: number;
  releaseTimingStatus: "Early" | "On-Time" | "Late" | "Indeterminate";
  releaseTimingDetail: string;
  slideFootAlignmentNorm: number | null;
}

export interface ImprovementItem {
  id: string;
  priority: "High" | "Medium" | "Low";
  category: "Wrist Speed" | "Elbow Mechanics" | "Release Timing" | "Posture & Balance";
  title: string;
  observedMetric: string;
  targetRange: string;
  diagnosis: string;
  drill: string;
}

export interface CoachingReportData {
  summary: string;
  mechanicalProfile: string;
  improvements: ImprovementItem[];
  modelUsed: string;
  endpointUsed: "supabase-edge" | "local-api";
  generatedAtIso: string;
}
