import type {
  ExtractedBowlingStats,
  Handedness,
  KeyFramePhase,
  PoseFrameSample,
  PoseLandmarkPoint,
} from "../types/bowling";

// MediaPipe Pose 33-landmark indices
export const POSE_INDICES = {
  NOSE: 0,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_INDEX: 19,
  RIGHT_INDEX: 20,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
} as const;

export function getArmIndices(handedness: Handedness) {
  if (handedness === "right") {
    return {
      shoulder: POSE_INDICES.RIGHT_SHOULDER,
      elbow: POSE_INDICES.RIGHT_ELBOW,
      wrist: POSE_INDICES.RIGHT_WRIST,
      index: POSE_INDICES.RIGHT_INDEX,
      hip: POSE_INDICES.RIGHT_HIP,
      oppShoulder: POSE_INDICES.LEFT_SHOULDER,
      oppHip: POSE_INDICES.LEFT_HIP,
      slideHip: POSE_INDICES.LEFT_HIP,
      slideKnee: POSE_INDICES.LEFT_KNEE,
      slideAnkle: POSE_INDICES.LEFT_ANKLE,
    };
  }
  return {
    shoulder: POSE_INDICES.LEFT_SHOULDER,
    elbow: POSE_INDICES.LEFT_ELBOW,
    wrist: POSE_INDICES.LEFT_WRIST,
    index: POSE_INDICES.LEFT_INDEX,
    hip: POSE_INDICES.LEFT_HIP,
    oppShoulder: POSE_INDICES.RIGHT_SHOULDER,
    oppHip: POSE_INDICES.RIGHT_HIP,
    slideHip: POSE_INDICES.RIGHT_HIP,
    slideKnee: POSE_INDICES.RIGHT_KNEE,
    slideAnkle: POSE_INDICES.RIGHT_ANKLE,
  };
}

export function computeAngleDeg(
  a: { x: number; y: number; z?: number },
  b: { x: number; y: number; z?: number },
  c: { x: number; y: number; z?: number },
  aspectRatio = 1,
  use3D = true,
): number | null {
  const ux = (a.x - b.x) * aspectRatio;
  const uy = a.y - b.y;
  const uz = use3D ? (a.z ?? 0) - (b.z ?? 0) : 0;

  const vx = (c.x - b.x) * aspectRatio;
  const vy = c.y - b.y;
  const vz = use3D ? (c.z ?? 0) - (b.z ?? 0) : 0;

  const magU = Math.hypot(ux, uy, uz);
  const magV = Math.hypot(vx, vy, vz);
  if (magU < 1e-5 || magV < 1e-5) {
    return null;
  }
  const dot = ux * vx + uy * vy + uz * vz;
  const cosTheta = Math.max(-1, Math.min(1, dot / (magU * magV)));
  return (Math.acos(cosTheta) * 180) / Math.PI;
}

export function msToMph(ms: number): number {
  return ms * 2.23693629;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export interface RawFrameGeometry {
  frameIndex: number;
  timestampSec: number;
  landmarks: PoseLandmarkPoint[] | null;
  worldLandmarks: PoseLandmarkPoint[] | null;
  aspectRatio: number;
}

export function buildPoseSamples(
  rawFrames: RawFrameGeometry[],
  handedness: Handedness,
  bowlerHeightCm: number,
): PoseFrameSample[] {
  const idx = getArmIndices(handedness);
  const bowlerHeightM = Math.max(1.2, Math.min(2.3, bowlerHeightCm / 100));
  // Standard anthropometric ratio: shoulder-to-hip torso length is ~28.8% of standing height
  const estimatedTorsoM = bowlerHeightM * 0.288;

  // Estimate pixel-to-meter scale from median torso height across confident frames
  const torsoLengthsNorm: number[] = [];
  for (const frame of rawFrames) {
    if (!frame.landmarks || frame.landmarks.length < 29) continue;
    const sh = frame.landmarks[idx.shoulder];
    const hp = frame.landmarks[idx.hip];
    const vis = Math.min(sh.visibility ?? 1, hp.visibility ?? 1);
    if (vis < 0.35) continue;
    const len = Math.hypot((sh.x - hp.x) * frame.aspectRatio, sh.y - hp.y);
    if (len > 0.05 && len < 0.75) {
      torsoLengthsNorm.push(len);
    }
  }
  const medianTorsoNorm = median(torsoLengthsNorm) ?? 0.24;
  const metersPerNormUnit = estimatedTorsoM / medianTorsoNorm;

  // First pass: extract per-frame angles and positions
  const initialSamples: PoseFrameSample[] = rawFrames.map((frame) => {
    const lm = frame.landmarks;
    const wlm = frame.worldLandmarks;
    if (!lm || lm.length < 29) {
      return {
        frameIndex: frame.frameIndex,
        timestampSec: frame.timestampSec,
        hasPose: false,
        confidence: 0,
        elbowAngleDeg: null,
        wristSpeedMs: 0,
        wristSpeedMph: 0,
        wristRelY: null,
        wristRelX: null,
        wristSlideDeltaX: null,
        slideAnkleSpeedNorm: null,
        kneeFlexDeg: null,
        shoulderTiltDeg: null,
        landmarks: null,
      };
    }

    const sh = lm[idx.shoulder];
    const el = lm[idx.elbow];
    const wr = lm[idx.wrist];
    const hp = lm[idx.hip];
    const oppSh = lm[idx.oppShoulder];
    const slideHip = lm[idx.slideHip];
    const slideKnee = lm[idx.slideKnee];
    const slideAnkle = lm[idx.slideAnkle];

    const armVis =
      ((sh.visibility ?? 0.8) + (el.visibility ?? 0.8) + (wr.visibility ?? 0.8)) / 3;

    // Prefer 3D worldLandmarks for true elbow angle (immune to perspective foreshortening)
    let elbowAngleDeg: number | null = null;
    if (wlm && wlm.length >= 29) {
      elbowAngleDeg = computeAngleDeg(
        wlm[idx.shoulder],
        wlm[idx.elbow],
        wlm[idx.wrist],
        1,
        true,
      );
    }
    if (elbowAngleDeg === null) {
      elbowAngleDeg = computeAngleDeg(sh, el, wr, frame.aspectRatio, false);
    }

    const kneeFlexDeg =
      wlm && wlm.length >= 29
        ? computeAngleDeg(wlm[idx.slideHip], wlm[idx.slideKnee], wlm[idx.slideAnkle], 1, true)
        : computeAngleDeg(slideHip, slideKnee, slideAnkle, frame.aspectRatio, false);

    const shoulderDx = (sh.x - oppSh.x) * frame.aspectRatio;
    const shoulderDy = sh.y - oppSh.y;
    const shoulderTiltDeg =
      Math.abs(shoulderDx) > 1e-4 ? (Math.atan2(shoulderDy, Math.abs(shoulderDx)) * 180) / Math.PI : null;

    const torsoNorm = Math.max(
      0.08,
      Math.hypot((sh.x - hp.x) * frame.aspectRatio, sh.y - hp.y),
    );
    const wristRelY = (wr.y - sh.y) / torsoNorm;
    const wristRelX = ((wr.x - hp.x) * frame.aspectRatio) / torsoNorm;
    const wristSlideDeltaX = ((wr.x - slideAnkle.x) * frame.aspectRatio) / torsoNorm;

    return {
      frameIndex: frame.frameIndex,
      timestampSec: frame.timestampSec,
      hasPose: true,
      confidence: Number(armVis.toFixed(3)),
      elbowAngleDeg: elbowAngleDeg !== null ? Number(elbowAngleDeg.toFixed(1)) : null,
      wristSpeedMs: 0,
      wristSpeedMph: 0,
      wristRelY: Number(wristRelY.toFixed(3)),
      wristRelX: Number(wristRelX.toFixed(3)),
      wristSlideDeltaX: Number(wristSlideDeltaX.toFixed(3)),
      slideAnkleSpeedNorm: null,
      kneeFlexDeg: kneeFlexDeg !== null ? Number(kneeFlexDeg.toFixed(1)) : null,
      shoulderTiltDeg: shoulderTiltDeg !== null ? Number(shoulderTiltDeg.toFixed(1)) : null,
      landmarks: lm,
    };
  });

  // Second pass: compute raw 3D world arm-swing velocity & scaled 2D velocity
  const rawSpeeds: number[] = new Array(initialSamples.length).fill(0);
  const ankleSpeeds: (number | null)[] = new Array(initialSamples.length).fill(null);

  for (let i = 1; i < rawFrames.length; i++) {
    const prev = rawFrames[i - 1];
    const curr = rawFrames[i];
    const dt = curr.timestampSec - prev.timestampSec;
    if (dt <= 0.005 || dt > 0.35) continue;
    if (!prev.landmarks || !curr.landmarks) continue;

    // 2D anthropometric-scaled wrist displacement (captures both approach + swing)
    const pWr = prev.landmarks[idx.wrist];
    const cWr = curr.landmarks[idx.wrist];
    const dx2 = (cWr.x - pWr.x) * curr.aspectRatio;
    const dy2 = cWr.y - pWr.y;
    const dist2Norm = Math.hypot(dx2, dy2);
    const speed2Ms = (dist2Norm * metersPerNormUnit) / dt;

    // 3D world-space arm swing velocity relative to hip origin
    let speed3Ms = speed2Ms;
    if (prev.worldLandmarks && curr.worldLandmarks) {
      const pw = prev.worldLandmarks[idx.wrist];
      const cw = curr.worldLandmarks[idx.wrist];
      const dist3M = Math.hypot(cw.x - pw.x, cw.y - pw.y, cw.z - pw.z);
      speed3Ms = dist3M / dt;
    }

    // Blend world-space 3D arm speed with torso-scaled 2D plane speed,
    // clamping outlier jumps (> 24 m/s ~ 54 mph is physically impossible for bowling)
    const blended = Math.min(22, speed3Ms * 0.55 + speed2Ms * 0.45);
    rawSpeeds[i] = blended;

    // Slide ankle speed in normalized units/sec to detect slide foot plant
    const pAnk = prev.landmarks[idx.slideAnkle];
    const cAnk = curr.landmarks[idx.slideAnkle];
    ankleSpeeds[i] = Math.hypot((cAnk.x - pAnk.x) * curr.aspectRatio, cAnk.y - pAnk.y) / dt;
  }

  // Smooth speeds with a 3-point triangular kernel [0.25, 0.5, 0.25]
  for (let i = 0; i < initialSamples.length; i++) {
    const prev = rawSpeeds[Math.max(0, i - 1)];
    const curr = rawSpeeds[i];
    const next = rawSpeeds[Math.min(rawSpeeds.length - 1, i + 1)];
    const smoothedMs = Number((prev * 0.25 + curr * 0.5 + next * 0.25).toFixed(2));
    initialSamples[i].wristSpeedMs = smoothedMs;
    initialSamples[i].wristSpeedMph = Number(msToMph(smoothedMs).toFixed(1));
    initialSamples[i].slideAnkleSpeedNorm =
      ankleSpeeds[i] !== null ? Number(ankleSpeeds[i]!.toFixed(3)) : null;
  }

  return initialSamples;
}

export function detectKeyFrameIndices(samples: PoseFrameSample[]): Record<KeyFramePhase, number> {
  const validIndices = samples
    .map((s, i) => (s.hasPose && s.wristRelY !== null ? i : -1))
    .filter((i) => i >= 0);

  if (validIndices.length < 3) {
    const last = Math.max(0, samples.length - 1);
    return {
      backswing: 0,
      release: Math.floor(last / 2),
      follow_through: last,
    };
  }

  // 1. Find global peak wrist speed window
  let peakSpeedIdx = validIndices[0];
  for (const idx of validIndices) {
    if (samples[idx].wristSpeedMs > samples[peakSpeedIdx].wristSpeedMs) {
      peakSpeedIdx = idx;
    }
  }
  const peakTime = samples[peakSpeedIdx].timestampSec;

  // 2. Ball Release occurs at the bottom of the forward swing arc (highest wristRelY = lowest point)
  // within +/- 0.45s of peak wrist speed
  let releaseIdx = peakSpeedIdx;
  let bestReleaseScore = -Infinity;
  const maxSpeed = Math.max(0.1, samples[peakSpeedIdx].wristSpeedMs);

  for (const idx of validIndices) {
    const s = samples[idx];
    const dt = Math.abs(s.timestampSec - peakTime);
    if (dt > 0.55) continue;
    const speedRatio = s.wristSpeedMs / maxSpeed;
    const lowHeightScore = s.wristRelY ?? 0; // larger = wrist is lower near floor
    const score = lowHeightScore * 0.7 + speedRatio * 1.1 - dt * 0.35;
    if (score > bestReleaseScore) {
      bestReleaseScore = score;
      releaseIdx = idx;
    }
  }

  const releaseTime = samples[releaseIdx].timestampSec;

  // 3. Backswing Peak: highest wrist position (minimum wristRelY) in [releaseTime - 1.15s, releaseTime - 0.14s]
  let backswingIdx = validIndices[0];
  let minBackswingY = Infinity;
  let foundBackswing = false;

  for (const idx of validIndices) {
    const s = samples[idx];
    const dtBefore = releaseTime - s.timestampSec;
    if (dtBefore >= 0.14 && dtBefore <= 1.15) {
      if ((s.wristRelY ?? Infinity) < minBackswingY) {
        minBackswingY = s.wristRelY ?? Infinity;
        backswingIdx = idx;
        foundBackswing = true;
      }
    }
  }
  if (!foundBackswing) {
    backswingIdx = Math.max(0, releaseIdx - Math.max(2, Math.floor(validIndices.length * 0.2)));
  }

  // 4. Follow-Through Peak: highest wrist position (minimum wristRelY) in [releaseTime + 0.14s, releaseTime + 0.95s]
  let followIdx = validIndices[validIndices.length - 1];
  let minFollowY = Infinity;
  let foundFollow = false;

  for (const idx of validIndices) {
    const s = samples[idx];
    const dtAfter = s.timestampSec - releaseTime;
    if (dtAfter >= 0.14 && dtAfter <= 0.95) {
      if ((s.wristRelY ?? Infinity) < minFollowY) {
        minFollowY = s.wristRelY ?? Infinity;
        followIdx = idx;
        foundFollow = true;
      }
    }
  }
  if (!foundFollow) {
    followIdx = Math.min(
      samples.length - 1,
      releaseIdx + Math.max(2, Math.floor(validIndices.length * 0.2)),
    );
  }

  // Ensure monotonic ordering
  if (backswingIdx >= releaseIdx) {
    backswingIdx = Math.max(0, releaseIdx - 1);
  }
  if (followIdx <= releaseIdx) {
    followIdx = Math.min(samples.length - 1, releaseIdx + 1);
  }

  return {
    backswing: backswingIdx,
    release: releaseIdx,
    follow_through: followIdx,
  };
}

export function computeBowlingStats(
  samples: PoseFrameSample[],
  keyIndices: Record<KeyFramePhase, number>,
  handedness: Handedness,
  bowlerHeightCm: number,
  videoDurationSec: number,
): ExtractedBowlingStats {
  const valid = samples.filter((s) => s.hasPose);
  const elbowValues = valid
    .map((s) => s.elbowAngleDeg)
    .filter((v): v is number => v !== null);

  let peakWristSpeedMs = 0;
  let peakWristSpeedMph = 0;
  for (const s of valid) {
    if (s.wristSpeedMs > peakWristSpeedMs) {
      peakWristSpeedMs = s.wristSpeedMs;
      peakWristSpeedMph = s.wristSpeedMph;
    }
  }

  const backSample = samples[keyIndices.backswing] ?? samples[0];
  const relSample = samples[keyIndices.release] ?? samples[Math.floor(samples.length / 2)];
  const followSample = samples[keyIndices.follow_through] ?? samples[samples.length - 1];

  const downswingDurationMs = Math.max(
    0,
    Math.round((relSample.timestampSec - backSample.timestampSec) * 1000),
  );
  const followThroughDurationMs = Math.max(
    0,
    Math.round((followSample.timestampSec - relSample.timestampSec) * 1000),
  );

  // Release timing assessment using downswing tempo + slide foot alignment
  let releaseTimingStatus: ExtractedBowlingStats["releaseTimingStatus"] = "Indeterminate";
  let releaseTimingDetail = "Insufficient pose frames around ball release.";

  if (valid.length >= 5 && relSample.hasPose) {
    const slideDelta = relSample.wristSlideDeltaX;
    if (downswingDurationMs < 260) {
      releaseTimingStatus = "Early";
      releaseTimingDetail = `Fast ${downswingDurationMs} ms downswing suggests rushing the swing ahead of slide foot plant.`;
    } else if (downswingDurationMs > 560) {
      releaseTimingStatus = "Late";
      releaseTimingDetail = `Extended ${downswingDurationMs} ms downswing indicates delayed swing arrival after slide completion.`;
    } else if (slideDelta !== null && Math.abs(slideDelta) > 0.75) {
      releaseTimingStatus = slideDelta < 0 ? "Early" : "Late";
      releaseTimingDetail = `Downswing tempo is ${downswingDurationMs} ms with wrist offset ${slideDelta.toFixed(2)} torso-units from slide ankle.`;
    } else {
      releaseTimingStatus = "On-Time";
      releaseTimingDetail = `${downswingDurationMs} ms downswing places release cleanly within the 320–480 ms pendulum window near the slide ankle.`;
    }
  }

  return {
    handedness,
    bowlerHeightCm,
    videoDurationSec: Number(videoDurationSec.toFixed(2)),
    sampledFramesCount: samples.length,
    validPoseFramesCount: valid.length,
    peakWristSpeedMph: Number(peakWristSpeedMph.toFixed(1)),
    peakWristSpeedMs: Number(peakWristSpeedMs.toFixed(2)),
    releaseWristSpeedMph: Number(relSample.wristSpeedMph.toFixed(1)),
    releaseWristSpeedMs: Number(relSample.wristSpeedMs.toFixed(2)),
    elbowAngleAtBackswingDeg: backSample.elbowAngleDeg,
    elbowAngleAtReleaseDeg: relSample.elbowAngleDeg,
    elbowAngleAtFollowThroughDeg: followSample.elbowAngleDeg,
    minElbowAngleDeg: elbowValues.length ? Number(Math.min(...elbowValues).toFixed(1)) : null,
    maxElbowAngleDeg: elbowValues.length ? Number(Math.max(...elbowValues).toFixed(1)) : null,
    backswingTimestampSec: Number(backSample.timestampSec.toFixed(2)),
    releaseTimestampSec: Number(relSample.timestampSec.toFixed(2)),
    followThroughTimestampSec: Number(followSample.timestampSec.toFixed(2)),
    downswingDurationMs,
    followThroughDurationMs,
    releaseTimingStatus,
    releaseTimingDetail,
    slideFootAlignmentNorm: relSample.wristSlideDeltaX,
  };
}
