import type {
  CoachingReportData,
  ExtractedBowlingStats,
  KeyFrameCapture,
} from "../types/bowling";

export function getActiveEndpointLabel(): string {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_FUNCTION_URL?.trim();
  return supabaseUrl ? "Supabase Edge Function" : "Server API Proxy";
}

export async function requestBowlingCoaching(
  stats: ExtractedBowlingStats,
  frames: KeyFrameCapture[],
): Promise<CoachingReportData> {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_FUNCTION_URL?.trim();
  const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

  const endpoint = supabaseUrl || "/api/analyze-bowling";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (supabaseUrl && supabaseAnonKey) {
    headers["apikey"] = supabaseAnonKey;
    headers["Authorization"] = `Bearer ${supabaseAnonKey}`;
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({ stats, frames }),
  });

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`Unexpected non-JSON response (${response.status}) from ${endpoint}`);
  }

  if (!response.ok) {
    const errMsg =
      typeof payload === "object" && payload !== null && "error" in payload
        ? String((payload as { error: unknown }).error)
        : `Request failed with status ${response.status}`;
    throw new Error(errMsg);
  }

  return payload as CoachingReportData;
}
