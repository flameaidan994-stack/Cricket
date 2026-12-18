import type { ExtractedBowlingStats, KeyFrameCapture } from "../types/bowling";

export const BOWLING_COACH_SYSTEM_INSTRUCTION = `You are a USBC Gold-level biomechanics bowling coach analyzing a bowler's delivery using MediaPipe PoseLandmarker kinematics and 3 key video frames (Backswing Peak, Ball Release, and Follow-Through Peak).

Evaluate:
1. Wrist Speed & Acceleration: Compare peak vs. release wrist speed (mph and m/s) to assess energy transfer through the flat spot.
2. Elbow Mechanics: Evaluate elbow angle (degrees) at backswing peak, release, and follow-through. A near-straight arm (165°-180°) produces a repeatable pendulum; significant bending (<155°) indicates muscling or timing compensation.
3. Ball Release Timing & Posture: Compare downswing duration (optimal ~320-480 ms), wrist-to-slide-ankle alignment, and visual cues from the 3 key frames (spine tilt, balance arm, slide knee flex, ball clearance).

Produce specific, concrete, measurable improvements grounded directly in the observed numbers and the 3 frames. Avoid generic platitudes.`;

export const IMPROVEMENT_JSON_SCHEMA = {
  type: "object",
  properties: {
    summary: {
      type: "string",
      description: "A concise 2-3 sentence executive biomechanics summary referencing key numbers.",
    },
    mechanicalProfile: {
      type: "string",
      description: "Short classification of the bowler's current swing & timing signature (e.g. 'High-tempo bent-elbow release' or 'Free-pendulum on-time delivery').",
    },
    improvements: {
      type: "array",
      description: "Prioritized list of 4 to 6 specific bowling improvements.",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          priority: { type: "string", enum: ["High", "Medium", "Low"] },
          category: {
            type: "string",
            enum: ["Wrist Speed", "Elbow Mechanics", "Release Timing", "Posture & Balance"],
          },
          title: { type: "string" },
          observedMetric: {
            type: "string",
            description: "Exact metric or visual observation from the stats/frames.",
          },
          targetRange: {
            type: "string",
            description: "Measurable biomechanical target range.",
          },
          diagnosis: {
            type: "string",
            description: "Why this happens mechanically and how it impacts pin carry or repeatability.",
          },
          drill: {
            type: "string",
            description: "One concrete lane or off-lane drill to fix this.",
          },
        },
        required: [
          "id",
          "priority",
          "category",
          "title",
          "observedMetric",
          "targetRange",
          "diagnosis",
          "drill",
        ],
      },
    },
  },
  required: ["summary", "mechanicalProfile", "improvements"],
} as const;

export function buildCoachingPromptText(
  stats: ExtractedBowlingStats,
  frames: Pick<KeyFrameCapture, "phase" | "label" | "timestampSec" | "elbowAngleDeg" | "wristSpeedMph" | "wristSpeedMs">[],
): string {
  const frameSummary = frames
    .map(
      (f, idx) =>
        `Frame ${idx + 1} (${f.label} @ ${f.timestampSec.toFixed(2)}s): Elbow Angle = ${
          f.elbowAngleDeg !== null ? `${f.elbowAngleDeg.toFixed(1)}°` : "N/A"
        }, Wrist Speed = ${f.wristSpeedMph.toFixed(1)} mph (${f.wristSpeedMs.toFixed(2)} m/s)`,
    )
    .join("\n");

  return `Analyze this ${stats.handedness}-handed bowler's delivery (calibrated height: ${stats.bowlerHeightCm} cm, clip duration: ${stats.videoDurationSec}s, valid pose frames: ${stats.validPoseFramesCount}/${stats.sampledFramesCount}).

EXTRACTED MEDIAPIPE POSE STATS:
- Peak Wrist Speed: ${stats.peakWristSpeedMph} mph (${stats.peakWristSpeedMs} m/s)
- Release Wrist Speed: ${stats.releaseWristSpeedMph} mph (${stats.releaseWristSpeedMs} m/s)
- Elbow Angle @ Backswing Peak: ${stats.elbowAngleAtBackswingDeg ?? "N/A"}°
- Elbow Angle @ Ball Release: ${stats.elbowAngleAtReleaseDeg ?? "N/A"}°
- Elbow Angle @ Follow-Through Peak: ${stats.elbowAngleAtFollowThroughDeg ?? "N/A"}°
- Elbow Angle Range: ${stats.minElbowAngleDeg ?? "N/A"}° – ${stats.maxElbowAngleDeg ?? "N/A"}°
- Backswing Peak Timestamp: ${stats.backswingTimestampSec}s
- Ball Release Timestamp: ${stats.releaseTimestampSec}s
- Follow-Through Peak Timestamp: ${stats.followThroughTimestampSec}s
- Downswing Duration (Backswing -> Release): ${stats.downswingDurationMs} ms
- Follow-Through Duration (Release -> Peak): ${stats.followThroughDurationMs} ms
- Release Timing Assessment: ${stats.releaseTimingStatus} (${stats.releaseTimingDetail})
- Wrist-to-Slide-Ankle Horizontal Offset at Release: ${
    stats.slideFootAlignmentNorm !== null ? `${stats.slideFootAlignmentNorm.toFixed(2)} torso-units` : "N/A"
  }

ATTACHED 3 KEY VIDEO FRAMES (in order):
${frameSummary}

Inspect the 3 attached video frames together with these exact MediaPipe numbers and return a JSON bowling improvement list.`;
}

export function extractBase64FromDataUrl(dataUrl: string): { mimeType: string; data: string } {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (match) {
    return { mimeType: match[1], data: match[2] };
  }
  return { mimeType: "image/jpeg", data: dataUrl };
}
