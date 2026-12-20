import { useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ShieldAlert,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import type { VisionAnalysisResult } from "@hariat/shared";
import { api } from "../api/client";

interface VisionSceneModalProps {
  open: boolean;
  onClose: () => void;
  onSaveAdvisoryNote: (title: string, keyword: string, content: string) => Promise<void>;
}

/**
 * Generates crisp canvas-rendered demo sign images so reviewers can test live
 * Gemini Vision in one click without needing a real camera or local photo file.
 */
function generateSampleSignPng(kind: "parking" | "closure"): string {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 400;
  const ctx = canvas.getContext("2d")!;

  if (kind === "parking") {
    ctx.fillStyle = "#0F172A";
    ctx.fillRect(0, 0, 640, 400);
    ctx.fillStyle = "#FFFFFF";
    ctx.strokeStyle = "#0284C7";
    ctx.lineWidth = 10;
    ctx.fillRect(110, 36, 420, 328);
    ctx.strokeRect(110, 36, 420, 328);

    ctx.fillStyle = "#0284C7";
    ctx.fillRect(115, 41, 410, 82);
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "bold 44px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("P  ACCESSIBLE", 320, 97);

    ctx.fillStyle = "#0F172A";
    ctx.font = "bold 36px sans-serif";
    ctx.fillText("2 HR MAX PARKING", 320, 185);
    ctx.font = "600 26px sans-serif";
    ctx.fillText("MON – SAT  8:00 AM – 6:00 PM", 320, 232);
    ctx.fillStyle = "#047857";
    ctx.font = "bold 24px sans-serif";
    ctx.fillText("STEP-FREE NORTH ENTRANCE 30m", 320, 286);
    ctx.fillStyle = "#475569";
    ctx.font = "18px sans-serif";
    ctx.fillText("Avalon Mall Lot B • Permit Required", 320, 326);
  } else {
    ctx.fillStyle = "#1E293B";
    ctx.fillRect(0, 0, 640, 400);
    ctx.fillStyle = "#F59E0B";
    ctx.strokeStyle = "#0F172A";
    ctx.lineWidth = 10;
    ctx.fillRect(80, 48, 480, 304);
    ctx.strokeRect(80, 48, 480, 304);

    ctx.fillStyle = "#0F172A";
    ctx.textAlign = "center";
    ctx.font = "bold 48px sans-serif";
    ctx.fillText("ROAD CLOSED AHEAD", 320, 134);
    ctx.font = "bold 32px sans-serif";
    ctx.fillText("KENMOUNT RD EASTBOUND", 320, 198);
    ctx.font = "600 26px sans-serif";
    ctx.fillText("DETOUR VIA POLINA ROAD", 320, 254);
    ctx.font = "22px sans-serif";
    ctx.fillText("LOCAL ACCESS ONLY • 7:00 AM – 5:00 PM", 320, 308);
  }

  return canvas.toDataURL("image/png");
}

export function VisionSceneModal({
  open,
  onClose,
  onSaveAdvisoryNote,
}: VisionSceneModalProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [hint, setHint] = useState("Avalon Mall");
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VisionAnalysisResult | null>(null);
  const [saved, setSaved] = useState(false);

  if (!open) return null;

  const runAnalysis = async (
    dataUrl: string,
    mimeType: "image/png" | "image/jpeg" | "image/webp",
    contextHint: string,
  ) => {
    setPreviewUrl(dataUrl);
    setAnalyzing(true);
    setError(null);
    setResult(null);
    setSaved(false);
    try {
      const res = await api.analyzeScene({
        imageBase64: dataUrl,
        mimeType,
        contextHint: contextHint.trim() || undefined,
      });
      setResult(res.analysis);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Vision analysis failed.");
    } finally {
      setAnalyzing(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setError("Please select a PNG, JPEG, or WebP image.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        void runAnalysis(
          reader.result,
          file.type as "image/png" | "image/jpeg" | "image/webp",
          hint,
        );
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-[#0F172A] shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/20 text-sky-300">
              <Camera className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-beacon">Multimodal scene scanner</h2>
              <p className="text-[11px] text-slate-400">
                Upload a parking sign, road notice, or entrance photo (Gemini Vision)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-beacon"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="cockpit-scroll flex-1 space-y-4 overflow-y-auto p-5">
          {/* Context & triggers */}
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              value={hint}
              onChange={(e) => setHint(e.target.value)}
              placeholder="Location keyword (e.g., Avalon Mall)"
              className="flex-1 rounded-lg border border-slate-700 bg-[#1E293B] px-3 py-2 text-xs text-beacon placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={analyzing}
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-400 px-3.5 py-2 text-xs font-bold text-[#0F172A] hover:bg-sky-300 disabled:opacity-60"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload photo
            </button>
          </div>

          {/* 1-click sample demo signs */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-slate-400">Quick sample signs:</span>
            <button
              type="button"
              disabled={analyzing}
              onClick={() => {
                const url = generateSampleSignPng("parking");
                setHint("Avalon Mall");
                void runAnalysis(url, "image/png", "Avalon Mall accessible parking sign");
              }}
              className="rounded-full border border-slate-700 bg-[#1E293B] px-3 py-1 text-[11px] text-slate-200 transition hover:border-sky-400"
            >
              Accessible parking sign
            </button>
            <button
              type="button"
              disabled={analyzing}
              onClick={() => {
                const url = generateSampleSignPng("closure");
                setHint("Kenmount Road");
                void runAnalysis(url, "image/png", "Kenmount Road closure notice");
              }}
              className="rounded-full border border-slate-700 bg-[#1E293B] px-3 py-1 text-[11px] text-slate-200 transition hover:border-amber-400"
            >
              Road closure notice
            </button>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          {previewUrl && (
            <div className="grid gap-4 md:grid-cols-2">
              <div className="overflow-hidden rounded-xl border border-slate-700 bg-[#0b1220]">
                <img
                  src={previewUrl}
                  alt="Scanned navigation scene"
                  className="h-full max-h-64 w-full object-contain"
                />
              </div>

              <div className="flex flex-col justify-center space-y-2.5">
                {analyzing ? (
                  <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-4 text-xs text-sky-200">
                    Analyzing image with multimodal vision model and sanitizing extracted text...
                  </div>
                ) : result ? (
                  <div className="space-y-2.5 rounded-xl border border-slate-700 bg-[#1E293B]/80 p-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 font-semibold text-sky-300">
                        <Sparkles className="h-3.5 w-3.5" />
                        {result.sceneType.replace(/_/g, " ")}
                      </span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                        {result.mode === "live_vision" ? `${result.model}` : "fallback"} ·{" "}
                        {result.latencyMs}ms
                      </span>
                    </div>

                    <p className="text-slate-200">{result.summary}</p>

                    {result.extractedRules.length > 0 && (
                      <div>
                        <div className="text-[10px] font-semibold text-slate-400">
                          Extracted rules
                        </div>
                        <ul className="mt-1 space-y-0.5 text-[11px] text-slate-200">
                          {result.extractedRules.map((r, i) => (
                            <li key={i}>• {r}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {result.accessibilityCues.length > 0 && (
                      <div>
                        <div className="text-[10px] font-semibold text-emerald-400">
                          Accessibility cues
                        </div>
                        <ul className="mt-1 space-y-0.5 text-[11px] text-emerald-200">
                          {result.accessibilityCues.map((c, i) => (
                            <li key={i}>• {c}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-[10px] text-amber-100">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span>
                        <strong>Confidence: {result.confidenceLevel}.</strong>{" "}
                        {result.uncertaintyNotice}
                      </span>
                    </div>

                    {result.securityAlerts.length > 0 && (
                      <div className="flex items-start gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 p-2 text-[10px] text-rose-200">
                        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                        <span>Prompt-injection text inside image was sanitized and blocked.</span>
                      </div>
                    )}

                    <div className="flex gap-2 pt-1">
                      {!saved ? (
                        <button
                          type="button"
                          disabled={result.mode !== "live_vision"}
                          onClick={async () => {
                            await onSaveAdvisoryNote(
                              `Vision note: ${result.sceneType.replace(/_/g, " ")}`,
                              hint || "avalon",
                              `${result.summary} ${result.extractedRules.join(" ")}`.trim(),
                            );
                            setSaved(true);
                          }}
                          className="flex-1 rounded-lg bg-emerald-400 px-3 py-1.5 text-xs font-bold text-[#0F172A] hover:bg-emerald-300 disabled:opacity-45"
                        >
                          Confirm & save advisory note
                        </button>
                      ) : (
                        <span className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-300">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Saved to local notes (RAG)
                        </span>
                      )}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {!previewUrl && (
            <div className="rounded-xl border border-dashed border-slate-700 p-6 text-center text-xs text-slate-400">
              Choose a photo above or click a sample sign to test live Gemini Vision scene
              extraction. Visual results never override official road rules.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
