import { AlertCircle, RefreshCw, Sparkles } from "lucide-react";
import type { CoachingReportData } from "../types/bowling";

interface CoachingReportProps {
  report: CoachingReportData | null;
  isLoading: boolean;
  error: string | null;
  canGenerate: boolean;
  endpointLabel: string;
  onGenerate: () => void;
}

export function CoachingReport({
  report,
  isLoading,
  error,
  canGenerate,
  endpointLabel,
  onGenerate,
}: CoachingReportProps) {
  return (
    <section id="coaching" className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Bowling Improvement Plan
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-0.5">
            <span>Model: gemini-2.5-flash</span>
            <span aria-hidden="true">·</span>
            <span>Route: {endpointLabel}</span>
            {report && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {new Date(report.generatedAtIso).toLocaleTimeString()}
                </span>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onGenerate}
          disabled={!canGenerate || isLoading}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-700 disabled:bg-slate-200 disabled:text-slate-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
        >
          {isLoading ? (
            <>
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>Analyzing Frames...</span>
            </>
          ) : report ? (
            <>
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Regenerate Plan</span>
            </>
          ) : (
            <>
              <Sparkles className="w-3.5 h-3.5" />
              <span>Generate Improvements</span>
            </>
          )}
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-3 p-4 rounded-lg border border-rose-200 bg-rose-50 text-rose-900 text-sm">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">Could not generate coaching improvements</p>
            <p className="text-xs text-rose-700 mt-1">{error}</p>
          </div>
        </div>
      )}

      {isLoading && !report && (
        <div className="space-y-3" aria-busy="true">
          <div className="h-5 w-2/3 bg-slate-100 rounded animate-pulse" />
          <div className="h-4 w-full bg-slate-100 rounded animate-pulse" />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            {[1, 2, 3, 4].map((item) => (
              <div
                key={item}
                className="h-36 border border-slate-200 rounded-lg p-4 space-y-2.5"
              >
                <div className="h-4 w-1/3 bg-slate-100 rounded animate-pulse" />
                <div className="h-5 w-3/4 bg-slate-100 rounded animate-pulse" />
                <div className="h-4 w-full bg-slate-100 rounded animate-pulse" />
              </div>
            ))}
          </div>
        </div>
      )}

      {!isLoading && !report && !error && (
        <div className="py-6 text-center space-y-2">
          <p className="text-sm text-slate-600">
            {canGenerate
              ? "MediaPipe stats and 3 key video frames are ready. Click Generate Improvements to receive a personalized coaching plan."
              : "Upload and analyze a bowling video first to unlock multimodal Gemini 2.5 Flash coaching."}
          </p>
        </div>
      )}

      {report && (
        <div className="space-y-6">
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-sky-700">
              Mechanical Profile · {report.mechanicalProfile}
            </div>
            <p className="text-sm text-slate-700 leading-relaxed max-w-4xl">
              {report.summary}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {report.improvements.map((item, idx) => {
              const priorityTone =
                item.priority === "High"
                  ? "text-rose-700"
                  : item.priority === "Medium"
                  ? "text-amber-700"
                  : "text-emerald-700";

              return (
                <article
                  key={item.id || idx}
                  className="border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4 bg-white"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2 text-xs">
                      <span className={`font-semibold ${priorityTone}`}>
                        {item.priority} Priority
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="text-slate-500">{item.category}</span>
                    </div>

                    <h3 className="text-base font-semibold text-slate-900">
                      0{idx + 1}. {item.title}
                    </h3>

                    <div className="grid grid-cols-2 gap-3 py-2.5 border-y border-slate-100 text-xs">
                      <div>
                        <div className="text-slate-500 mb-0.5">Observed</div>
                        <div className="font-mono tabular-nums font-medium text-slate-900">
                          {item.observedMetric}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500 mb-0.5">Target Range</div>
                        <div className="font-mono tabular-nums font-medium text-sky-700">
                          {item.targetRange}
                        </div>
                      </div>
                    </div>

                    <p className="text-sm text-slate-600 leading-relaxed">
                      {item.diagnosis}
                    </p>
                  </div>

                  <div className="pt-2 border-t border-slate-100 text-xs text-slate-700">
                    <span className="font-semibold text-slate-900">Recommended Drill: </span>
                    {item.drill}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
