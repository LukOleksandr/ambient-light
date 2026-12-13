import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { MonitorPlay, Sliders, Square, Wand2, Zap } from "lucide-react";
import { api } from "../api/client";
import { Badge, Button, Card, PageHeader, SegmentedOption } from "../components/ui";
import { LedDiagram } from "../components/LedDiagram";
import { useLiveColors } from "../hooks/useLiveColors";
import { usePolling } from "../hooks/usePolling";

const MODES = [
  { id: "ambient", label: "Ambient Light", description: "Syncs LEDs to the screen", icon: MonitorPlay, hw: true },
  { id: "manual", label: "Manual Control", description: "Fixed color or effect", icon: Wand2, hw: true },
  { id: "test", label: "Test & Calibration", description: "LED chase sequence", icon: Sliders, hw: true },
  { id: "simulation", label: "Simulation", description: "No hardware required", icon: Zap, hw: false },
];

export function Dashboard() {
  const { data: status, error } = usePolling(api.getStatus, 1500);
  const { data: preview } = usePolling(api.previewLedLayout, 5000);
  const { colors, connected } = useLiveColors();
  const [busy, setBusy] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [targetFps, setTargetFps] = useState<number | null>(null);

  useEffect(() => {
    api.getSettings().then((s) => setTargetFps(s.capture.target_fps));
  }, []);

  async function handleStart(mode: string) {
    setBusy(true);
    try {
      await api.startEngine(mode);
    } finally {
      setBusy(false);
    }
  }

  async function handleStop() {
    setBusy(true);
    try {
      await api.stopEngine();
    } finally {
      setBusy(false);
    }
  }

  async function handleConnect() {
    setConnecting(true);
    try {
      await api.checkConnection();
    } finally {
      setConnecting(false);
    }
  }

  const running = status?.engine.running ?? false;
  const activeMode = MODES.find((m) => m.id === status?.engine.mode);
  const deviceState = status?.device.state ?? "disconnected";
  const deviceOnline = deviceState === "connected";
  const neverChecked = deviceState === "disconnected" && !(status?.device.checked ?? false);

  const deviceTone = deviceState === "connected" ? "good" : deviceState === "simulation" ? "warn" : neverChecked ? "default" : "bad";
  const deviceLabel = neverChecked
    ? "Not checked yet"
    : ({ connected: "Connected", connecting: "Connecting…", simulation: "Simulation", disconnected: "Disconnected" }[deviceState] ?? deviceState);
  const deviceToneColor = { default: "#9aa1ad", good: "#34d399", warn: "#fbbf24", bad: "#fb7185" }[deviceTone];

  const screenTitle = running && activeMode ? activeMode.label : "Engine stopped";
  const screenSubtitle = running && activeMode ? activeMode.description : "Pick a mode to start";

  function colorForLed(ledIndex: number) {
    const c = colors[ledIndex];
    if (!c) return undefined;
    return { background: `rgb(${c[0]} ${c[1]} ${c[2]})`, boxShadow: `0 0 10px rgb(${c[0]} ${c[1]} ${c[2]} / 0.5)` };
  }

  const statusRows = [
    {
      label: "Engine",
      sub: running && activeMode ? activeMode.label : "Not running",
      value: running ? "Running" : "Stopped",
      color: running ? "#34d399" : "#9aa1ad",
    },
    { label: "ESP32 / WLED", sub: "Output device", value: deviceLabel, color: deviceToneColor },
    {
      label: "Frame rate",
      sub: targetFps !== null ? `Target ${targetFps} fps` : "—",
      value: running ? `${status?.diagnostics.fps ?? 0} fps` : "—",
      color: running ? "#e7e9ee" : "#8b919c",
    },
    {
      label: "Frame time",
      sub: "Per frame",
      value: running ? `${(status?.diagnostics.avg_total_ms ?? 0).toFixed(2)} ms` : "—",
      color: running ? "#e7e9ee" : "#8b919c",
    },
  ];

  return (
    <div>
      <PageHeader
        title="Dashboard"
        description="Pick a mode to start the engine and watch the strip react."
        actions={<Badge tone={connected ? "good" : "bad"} dot>{connected ? "Live feed connected" : "Feed offline"}</Badge>}
      />

      {error && (
        <Card className="mb-6 border-rose-500/25">
          <span className="text-sm text-rose-400">{error}</span>
        </Card>
      )}

      <Card
        title="Mode"
        description={running && activeMode ? `${activeMode.label} is running.` : "Pick a mode to start the engine."}
        className="mb-6"
        headerAction={
          <Button variant="danger" icon={Square} size="sm" disabled={busy || !running} onClick={handleStop}>
            Stop engine
          </Button>
        }
      >
        <div className="flex flex-col gap-3 sm:flex-row" role="group" aria-label="Mode">
          {MODES.map((m) => {
            const active = status?.engine.mode === m.id && running;
            const locked = m.hw && !deviceOnline;
            return (
              <SegmentedOption
                key={m.id}
                icon={m.icon}
                label={m.label}
                description={m.description}
                active={active}
                disabled={busy || locked}
                onClick={() => handleStart(m.id)}
                tag={
                  active ? (
                    <span className="mt-1 text-xs font-semibold text-emerald-400">Running</span>
                  ) : locked ? (
                    <span className="mt-1 text-xs font-semibold text-zinc-500">Needs device</span>
                  ) : undefined
                }
              />
            );
          })}
        </div>
      </Card>

      <div className="flex flex-wrap items-start gap-6">
        <Card
          title="Live preview"
          description="Current LED colors, mapped to their physical position around the screen"
          className="min-w-0 flex-[2_1_520px]"
          headerAction={
            <Link to="/layout" className="text-sm text-cyan-300 underline decoration-cyan-300/40 underline-offset-2 hover:text-cyan-200">
              Edit layout
            </Link>
          }
        >
          <div className="flex justify-center py-2">
            {preview ? (
              <LedDiagram
                zones={preview.zones}
                colorForLed={colorForLed}
                centerContent={
                  <>
                    <span className="text-[22px] font-semibold tracking-tight text-zinc-200">{screenTitle}</span>
                    <span className="text-sm text-zinc-500">{screenSubtitle}</span>
                  </>
                }
              />
            ) : (
              <span className="text-sm text-zinc-500">Loading layout…</span>
            )}
          </div>
        </Card>

        <Card title="Status" className="min-w-0 flex-[1_1_300px]">
          <div className="flex flex-col">
            {statusRows.map((row) => (
              <div key={row.label} className="flex items-center justify-between gap-3 border-t border-white/[0.07] py-3.5 first:border-t-0">
                <div>
                  <div className="text-sm text-zinc-400">{row.label}</div>
                  <div className="mt-0.5 text-xs text-zinc-500">{row.sub}</div>
                </div>
                <span className="font-mono-tabular text-right text-base font-semibold" style={{ color: row.color }}>
                  {row.value}
                </span>
              </div>
            ))}
          </div>

          {deviceState === "disconnected" && (
            <div
              className={`mt-2 min-w-0 rounded-xl border p-4 ${neverChecked ? "border-white/10 bg-white/[0.03]" : "border-rose-500/30 bg-rose-500/[0.08]"}`}
            >
              {neverChecked ? (
                <p className="mb-3 text-sm leading-relaxed text-zinc-400">
                  Connection hasn't been checked yet. Ambient, Manual and Test modes need the ESP32. Simulation works without.
                </p>
              ) : (
                <div className="mb-3">
                  <p className="text-sm font-semibold text-rose-300">Couldn't reach the ESP32</p>
                  {status?.device.last_error && (
                    <p className="mt-1 text-xs leading-relaxed break-words text-rose-300/80">{status.device.last_error}</p>
                  )}
                  <p className="mt-2 text-sm leading-relaxed text-rose-300">Ambient, Manual and Test modes need it. Simulation works without.</p>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-4">
                <Button variant="secondary" size="sm" disabled={connecting} onClick={handleConnect}>
                  {connecting ? "Checking…" : "Connect device"}
                </Button>
                <Link
                  to="/connection"
                  className={`text-sm underline underline-offset-2 ${
                    neverChecked ? "text-cyan-300 decoration-cyan-300/40 hover:text-cyan-200" : "text-rose-300 decoration-rose-300/40 hover:text-rose-200"
                  }`}
                >
                  Connection settings
                </Link>
              </div>
            </div>
          )}
          {deviceState === "connecting" && (
            <div className="mt-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] p-4 text-sm text-amber-300">
              Connecting to the ESP32…
            </div>
          )}
          {deviceOnline && (
            <div className="mt-2">
              <Link to="/diagnostics" className="text-sm text-cyan-300 underline decoration-cyan-300/40 underline-offset-2 hover:text-cyan-200">
                Open Diagnostics
              </Link>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
