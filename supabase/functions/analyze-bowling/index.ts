// Supabase Edge Function (Deno Runtime)
// Deploy with:
//   supabase secrets set GEMINI_API_KEY="your-key"
//   supabase functions deploy analyze-bowling

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface KeyFramePayload {
  phase: string;
  label: string;
  timestampSec: number;
  elbowAngleDeg: number | null;
  wristSpeedMph: number;
  wristSpeedMs: number;
  imageDataUrl: string;
}

interface BowlingStatsPayload {
  handedness: "right" | "left";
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
  releaseTimingStatus: string;
  releaseTimingDetail: string;
  slideFootAlignmentNorm: number | null;
}

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    summary: { type: "STRING" },
    mechanicalProfile: { type: "STRING" },
    improvements: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          id: { type: "STRING" },
          priority: { type: "STRING", enum: ["High", "Medium", "Low"] },
          category: {
            type: "STRING",
            enum: ["Wrist Speed", "Elbow Mechanics", "Release Timing", "Posture & Balance"],
          },
          title: { type: "STRING" },
          observedMetric: { type: "STRING" },
          targetRange: { type: "STRING" },
          diagnosis: { type: "STRING" },
          drill: { type: "STRING" },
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
};

function parseDataUrl(dataUrl: string): { mimeType: string; data: string } {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (match) {
    return { mimeType: match[1], data: match[2] };
  }
  return { mimeType: "image/jpeg", data: dataUrl };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const geminiApiKey = Deno.env.get("GEMINI_API_KEY");
  if (!geminiApiKey) {
    return new Response(
      JSON.stringify({
        error: "GEMINI_API_KEY secret is not configured in Supabase Edge Function secrets.",
      }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      },
    );
  }

  try {
    const body = (await req.json()) as {
      stats?: BowlingStatsPayload;
      frames?: KeyFramePayload[];
    };

    if (!body.stats || !Array.isArray(body.frames) || body.frames.length !== 3) {
      return new Response(
        JSON.stringify({
          error: "Request must include extracted stats and exactly 3 key video frames.",
        }),
        {
          status: 400,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        },
      );
    }

    const { stats, frames } = body;
    const frameSummary = frames
      .map(
        (f, idx) =>
          `Frame ${idx + 1} (${f.label} @ ${f.timestampSec.toFixed(2)}s): Elbow Angle = ${
            f.elbowAngleDeg !== null ? `${f.elbowAngleDeg.toFixed(1)}°` : "N/A"
          }, Wrist Speed = ${f.wristSpeedMph.toFixed(1)} mph (${f.wristSpeedMs.toFixed(2)} m/s)`,
      )
      .join("\n");

    const promptText = `Analyze this ${stats.handedness}-handed bowler's delivery (calibrated height: ${stats.bowlerHeightCm} cm, duration: ${stats.videoDurationSec}s, valid pose frames: ${stats.validPoseFramesCount}/${stats.sampledFramesCount}).

EXTRACTED MEDIAPIPE POSE STATS:
- Peak Wrist Speed: ${stats.peakWristSpeedMph} mph (${stats.peakWristSpeedMs} m/s)
- Release Wrist Speed: ${stats.releaseWristSpeedMph} mph (${stats.releaseWristSpeedMs} m/s)
- Elbow Angle @ Backswing Peak: ${stats.elbowAngleAtBackswingDeg ?? "N/A"}°
- Elbow Angle @ Ball Release: ${stats.elbowAngleAtReleaseDeg ?? "N/A"}°
- Elbow Angle @ Follow-Through Peak: ${stats.elbowAngleAtFollowThroughDeg ?? "N/A"}°
- Elbow Angle Range: ${stats.minElbowAngleDeg ?? "N/A"}° – ${stats.maxElbowAngleDeg ?? "N/A"}°
- Downswing Duration (Backswing -> Release): ${stats.downswingDurationMs} ms
- Follow-Through Duration: ${stats.followThroughDurationMs} ms
- Release Timing Assessment: ${stats.releaseTimingStatus} (${stats.releaseTimingDetail})
- Wrist-to-Slide-Ankle Offset at Release: ${
      stats.slideFootAlignmentNorm !== null
        ? `${stats.slideFootAlignmentNorm.toFixed(2)} torso-units`
        : "N/A"
    }

ATTACHED 3 KEY VIDEO FRAMES (Backswing Peak, Ball Release, Follow-Through Peak):
${frameSummary}

Return a JSON bowling improvement list with concrete, metric-grounded adjustments and drills.`;

    const parts = [
      ...frames.map((frame) => {
        const parsed = parseDataUrl(frame.imageDataUrl);
        return {
          inlineData: {
            mimeType: parsed.mimeType,
            data: parsed.data,
          },
        };
      }),
      { text: promptText },
    ];

    const geminiResponse = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": geminiApiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [
              {
                text: "You are a USBC Gold-level biomechanics bowling coach analyzing a bowler's delivery from MediaPipe PoseLandmarker kinematics and 3 key delivery video frames. Provide specific, actionable improvements grounded in the observed numbers and frames.",
              },
            ],
          },
          contents: [{ role: "user", parts }],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: RESPONSE_SCHEMA,
          },
        }),
      },
    );

    if (!geminiResponse.ok) {
      const errorText = await geminiResponse.text();
      return new Response(
        JSON.stringify({
          error: `Gemini API returned ${geminiResponse.status}: ${errorText}`,
        }),
        {
          status: geminiResponse.status,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        },
      );
    }

    const geminiData = await geminiResponse.json();
    const rawJsonText = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawJsonText) {
      return new Response(
        JSON.stringify({ error: "Gemini API returned an empty coaching payload." }),
        {
          status: 502,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        },
      );
    }

    const parsedReport = JSON.parse(rawJsonText);
    return new Response(
      JSON.stringify({
        ...parsedReport,
        modelUsed: "gemini-2.5-flash",
        endpointUsed: "supabase-edge",
        generatedAtIso: new Date().toISOString(),
      }),
      {
        status: 200,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unexpected Edge Function error";
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }
});
