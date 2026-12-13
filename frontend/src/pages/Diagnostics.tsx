import { useEffect, useRef, useState } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download, Gauge, Pause, Play, RotateCcw, Timer, Wifi } from "lucide-react";
import { api } from "../api/client";
import { Button, Card, PageHeader, StatTile } from "../components/ui";
import { usePolling } from "../hooks/usePolling";

const MAX_SAMPLES = 2000; // mirrors backend/app/diagnostics.py DiagnosticsCollector's default window
const HISTORY_WINDOW = 60;

interface Point {
  t: number;
  fps: number;
  ms: number;
}

export function Diagnostics() {
  const { data: summary } = usePolling(api.getDiagnosticsSummary, 1000);
  const [history, setHistory] = useState<Point[]>([]);
  const [targetFps, setTargetFps] = useState(20);
  const [live, setLive] = useState(true);
  const [toast, setToast] = useState("");
  const counter = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    api.getSettings().then((s) => setTargetFps(s.capture.target_fps));
  }, []);

  useEffect(() => {
    if (!summary || !live) return;
    counter.current += 1;
    setHistory((prev) => [...prev.slice(-(HISTORY_WINDOW - 1)), { t: counter.current, fps: summary.fps, ms: summary.avg_total_ms }]);
  }, [summary, live]);

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  function showToast(text: string) {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(text);
    toastTimer.current = setTimeout(() => setToast(""), 5000);
  }

  const sampleCount = summary?.sample_count ?? 0;
  const hasSamples = sampleCount > 0;
  const chartEmpty = history.length === 0;

  async function downloadCsv() {
    const csv = await api.exportDiagnosticsCsv();
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ambient_diagnostics.csv";
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${sampleCount} samples to ambient_diagnostics.csv`);
  }

  async function clearSamples() {
    const count = sampleCount;
    await api.clearDiagnostics();
    setHistory([]);
    showToast(`Cleared ${count} samples`);
  }

  const ddpPct = Math.round((summary?.ddp_success_rate ?? 1) * 100);
  const minutes = Math.round(sampleCount / 60);

  return (
    <div>
      <PageHeader
        title="Diagnostics"
        description="Live pipeline performance and network reliability."
        actions={
          <>
            <div className="inline-flex h-10 items-center gap-2.5 rounded-full border border-white/[0.08] bg-[#111113] px-4 text-sm font-semibold" style={{ color: live ? "#34d399" : "#9aa1ad" }} aria-live="polite">
              <span className="relative h-2 w-2 shrink-0 rounded-full" style={{ background: live ? "#34d399" : "#9aa1ad" }}>
                {live && <span className="animate-status-pulse absolute inset-0 rounded-full" style={{ background: "#34d399" }} />}
              </span>
              {live ? (chartEmpty ? "Collecting…" : "Streaming") : "Paused"}
            </div>
            <Button variant="secondary" icon={live ? Pause : Play} onClick={() => setLive((v) => !v)}>
              {live ? "Pause" : "Resume"}
            </Button>
          </>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4" style={{ opacity: live || !hasSamples ? 1 : 0.6, transition: "opacity .2s" }}>
        <StatTile label="Frame rate" value={summary?.fps ?? 0} unit="fps" icon={Gauge} tone="accent" />
        <StatTile label="Frame time" value={summary?.avg_total_ms ?? 0} unit="ms" icon={Timer} />
        <StatTile label="DDP success rate" value={`${ddpPct}%`} icon={Wifi} tone={ddpPct > 95 ? "good" : "warn"} />
        <StatTile label="Samples collected" value={sampleCount} />
      </div>

      <Card
        title="Performance"
        description="Last 60 seconds, one sample per second. Hover to inspect."
        className="mb-6"
        headerAction={
          <div className="flex flex-wrap gap-2.5">
            <Button variant="primary" size="sm" icon={Download} disabled={!hasSamples} onClick={downloadCsv}>
              Export CSV
            </Button>
            <Button variant="secondary" size="sm" icon={RotateCcw} disabled={!hasSamples} onClick={clearSamples}>
              Clear samples
            </Button>
          </div>
        }
      >
        <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-zinc-200">
          <span className="h-2.5 w-2.5 rounded-sm bg-cyan-400" />
          Frame rate <span className="font-normal text-zinc-500">fps</span>
        </div>
        <div className="relative h-[150px]">
          {chartEmpty && (
            <div className="absolute inset-0 z-10 flex items-center justify-center text-center text-sm text-zinc-400">
              {live ? "Collecting samples…" : "No samples yet. Resume to start collecting."}
            </div>
          )}
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={history} syncId="diagnostics" margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="rgba(255,255,255,0.06)" />
              <XAxis dataKey="t" hide />
              <YAxis domain={[0, 30]} stroke="#8b919c" fontSize={12} tickLine={false} axisLine={false} />
              <Tooltip
                contentStyle={{ background: "#0f1217", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 12 }}
                labelFormatter={() => ""}
                formatter={(v) => [`${Number(v).toFixed(1)} fps`, "Frame rate"]}
              />
              <ReferenceLine y={targetFps} stroke="#fbbf24" strokeDasharray="4 4" strokeOpacity={0.6} label={{ value: `Target ${targetFps} fps`, position: "insideTopRight", fill: "#fbbf24", fontSize: 12 }} />
              <Area type="monotone" dataKey="fps" stroke="#22d3ee" strokeWidth={2} fill="#22d3ee" fillOpacity={0.12} dot={false} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        <div className="mt-7 mb-2 flex items-center gap-2 text-sm font-semibold text-zinc-200">
          <span className="h-2.5 w-2.5 rounded-sm bg-violet-400" />
          Frame time <span className="font-normal text-zinc-500">ms</span>
        </div>
        <div className="h-[150px]">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={history} syncId="diagnostics" margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="rgba(255,255,255,0.06)" />
              <XAxis dataKey="t" hide />
              <YAxis domain={[0, "dataMax"]} stroke="#8b919c" fontSize={12} tickLine={false} axisLine={false} />
              <Tooltip
                contentStyle={{ background: "#0f1217", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 12 }}
                labelFormatter={() => ""}
                formatter={(v) => [`${Number(v).toFixed(2)} ms`, "Frame time"]}
              />
              <Area type="monotone" dataKey="ms" stroke="#a78bfa" strokeWidth={2} fill="#a78bfa" fillOpacity={0.12} dot={false} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-2 ml-10 flex justify-between text-xs text-zinc-500">
          <span>60 s ago</span>
          <span>30 s</span>
          <span>now</span>
        </div>

        <div className="mt-5 min-h-[22px] border-t border-white/[0.07] pt-4 text-sm text-zinc-300" aria-live="polite">
          {toast}
        </div>
      </Card>

      <div className="text-xs text-zinc-500">
        {sampleCount === 0 ? "Window is empty" : `≈ ${minutes} min of history`}
        {sampleCount >= MAX_SAMPLES ? " (window full)" : ""}
      </div>
    </div>
  );
}
