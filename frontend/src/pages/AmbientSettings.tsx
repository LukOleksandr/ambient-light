import { useEffect, useRef, useState } from "react";
import { ArrowRight, Hourglass, Monitor, Palette, RotateCcw, ScanLine } from "lucide-react";
import { api, type CaptureSettings, type SmoothingSettings } from "../api/client";
import { Badge, Button, Card, PageHeader, SegmentedOption, Slider, Switch } from "../components/ui";

const ALGORITHMS: { id: CaptureSettings["zone_algorithm"]; label: string; description: string }[] = [
  { id: "average", label: "Average", description: "Fast, simple mean of all pixels in the zone" },
  { id: "median", label: "Median", description: "Per-channel median — resists outliers/noise" },
  { id: "weighted_average", label: "Weighted Average", description: "Favors saturated, vivid pixels over gray" },
  { id: "dominant", label: "Dominant", description: "Most frequent exact color in the zone (ported from Hyperion.ng)" },
];

const ALGO_SATURATION_BOOST: Record<CaptureSettings["zone_algorithm"], number> = {
  average: 0.8,
  median: 0.9,
  weighted_average: 1.2,
  dominant: 1.35,
};

const DEFAULTS: Pick<
  CaptureSettings,
  "target_fps" | "edge_depth_fraction" | "zone_algorithm" | "saturation" | "brightness" | "gamma" | "black_bar_detection"
> = {
  target_fps: 20,
  edge_depth_fraction: 0.1,
  zone_algorithm: "weighted_average",
  saturation: 1,
  brightness: 1,
  gamma: 1,
  black_bar_detection: false,
};

const SMOOTHING_DEFAULTS: SmoothingSettings = {
  enabled: true,
  type: "linear",
  time_ms: 150,
  update_frequency_hz: 25,
  decay: 1,
  dithering: true,
  interpolation_rate_hz: 25,
  output_delay: 0,
};

interface Scene {
  name: string;
  top: string;
  right: string;
  bottom: string;
  left: string;
}

const SCENES: Scene[] = [
  { name: "Sunset", top: "#2563eb", right: "#f97316", bottom: "#7c2d12", left: "#7c3aed" },
  { name: "Forest", top: "#22c55e", right: "#eab308", bottom: "#166534", left: "#06b6d4" },
];

function hexToHsl(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  const d = mx - mn;
  let h = 0;
  let s = 0;
  if (d) {
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, s, l];
}

/** Illustrative only - approximates how saturation/brightness/algorithm
 * settings would shift a sampled color, for the live preview. Not a real
 * capture; needs no hardware or running engine to demonstrate the effect
 * of each setting (same spirit as LedLayoutEditor's "Test strip").
 */
function previewAdjust(hex: string, saturation: number, brightness: number, algo: CaptureSettings["zone_algorithm"]): string {
  const [h, s, l] = hexToHsl(hex);
  const algoBoost = ALGO_SATURATION_BOOST[algo];
  const ns = Math.min(1, s * saturation * algoBoost);
  const nl = Math.min(0.78, Math.max(0.04, l * brightness));
  return `hsl(${h.toFixed(0)} ${(ns * 100).toFixed(0)}% ${(nl * 100).toFixed(0)}%)`;
}

export function AmbientSettings() {
  const [settings, setSettings] = useState<CaptureSettings | null>(null);
  const [smoothing, setSmoothing] = useState<SmoothingSettings | null>(null);
  const [applied, setApplied] = useState(false);
  const [sceneIndex, setSceneIndex] = useState(0);
  const appliedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    api.getSettings().then((s) => {
      setSettings(s.capture);
      setSmoothing(s.smoothing);
    });
    return () => {
      if (appliedTimer.current) clearTimeout(appliedTimer.current);
    };
  }, []);

  function flashApplied() {
    setApplied(true);
    if (appliedTimer.current) clearTimeout(appliedTimer.current);
    appliedTimer.current = setTimeout(() => setApplied(false), 1500);
  }

  async function patch(update: Partial<CaptureSettings>) {
    setSettings((prev) => (prev ? { ...prev, ...update } : prev));
    const result = await api.updateCaptureSettings(update);
    setSettings(result.capture);
    flashApplied();
  }

  async function patchSmoothing(update: Partial<SmoothingSettings>) {
    setSmoothing((prev) => (prev ? { ...prev, ...update } : prev));
    const result = await api.updateSmoothingSettings(update);
    setSmoothing(result.smoothing);
    flashApplied();
  }

  if (!settings || !smoothing) return <span className="text-sm text-zinc-500">Loading…</span>;

  const scene = SCENES[sceneIndex];
  const adjusted = {
    top: previewAdjust(scene.top, settings.saturation, settings.brightness, settings.zone_algorithm),
    right: previewAdjust(scene.right, settings.saturation, settings.brightness, settings.zone_algorithm),
    bottom: previewAdjust(scene.bottom, settings.saturation, settings.brightness, settings.zone_algorithm),
    left: previewAdjust(scene.left, settings.saturation, settings.brightness, settings.zone_algorithm),
  };
  const screenBg = [
    `radial-gradient(70% 55% at 50% 0%, ${scene.top} 0%, transparent 72%)`,
    `radial-gradient(55% 70% at 100% 50%, ${scene.right} 0%, transparent 72%)`,
    `radial-gradient(70% 55% at 50% 100%, ${scene.bottom} 0%, transparent 72%)`,
    `radial-gradient(55% 70% at 0% 50%, ${scene.left} 0%, transparent 72%)`,
    "#0d1017",
  ].join(", ");
  const depthPct = settings.edge_depth_fraction * 100;
  const fadeMs = smoothing.type === "decay" ? smoothing.time_ms : Math.round(smoothing.time_ms / 2);
  const intervalMs = Math.round(1000 / settings.target_fps);

  return (
    <div>
      <PageHeader
        title="Ambient Settings"
        description="Screen capture, color algorithm and correction. Every change shows on the preview."
        actions={
          <>
            {applied && (
              <Badge tone="good" dot>
                Applied
              </Badge>
            )}
            <Button
              variant="secondary"
              icon={RotateCcw}
              onClick={() => {
                patch(DEFAULTS);
                patchSmoothing(SMOOTHING_DEFAULTS);
              }}
            >
              Reset to defaults
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap items-start gap-6">
        <div className="min-w-0 flex-[2_1_520px]">
          <Card title="Capture" description="How the screen is sampled" icon={Monitor}>
            <div className="flex flex-col gap-6">
              <Slider
                label="Target FPS"
                min={5}
                max={30}
                step={1}
                value={settings.target_fps}
                onChange={(v) => patch({ target_fps: v })}
                format={(v) => `${v} fps`}
                description="How often the screen is sampled."
                lo="Saves CPU"
                hi="More responsive"
              />
              <Slider
                label="Edge sample depth"
                min={0.02}
                max={0.3}
                value={settings.edge_depth_fraction}
                onChange={(v) => patch({ edge_depth_fraction: v })}
                format={(v) => `${Math.round(v * 100)}%`}
                description="How far from each edge colors are taken. Shown in cyan on the preview."
                lo="Thin edge"
                hi="Deeper"
              />
              <div className="flex items-center justify-between gap-4 rounded-xl bg-white/[0.03] px-4 py-3.5">
                <div>
                  <div className="text-sm font-medium text-zinc-200">Detect letterbox black bars</div>
                  <div className="mt-0.5 text-xs text-zinc-500">Ignores cinematic bars when sampling</div>
                </div>
                <Switch checked={settings.black_bar_detection} onChange={(v) => patch({ black_bar_detection: v })} />
              </div>
            </div>
          </Card>

          <Card title="Color algorithm" description="How each zone's color is computed" icon={ScanLine} className="mt-6">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {ALGORITHMS.map((alg) => (
                <SegmentedOption
                  key={alg.id}
                  label={alg.label}
                  description={alg.description}
                  active={settings.zone_algorithm === alg.id}
                  onClick={() => patch({ zone_algorithm: alg.id })}
                />
              ))}
            </div>
          </Card>

          <Card
            title="Smoothing"
            description="Animates between captured frames, ported from Hyperion.ng's LinearColorSmoothing"
            icon={Hourglass}
            className="mt-6"
          >
            <div className="flex flex-col gap-6">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <SegmentedOption
                  label="Linear"
                  description="Eases toward the target over the settling time"
                  active={smoothing.type === "linear"}
                  onClick={() => patchSmoothing({ type: "linear" })}
                />
                <SegmentedOption
                  label="Decay"
                  description="Decay-weighted moving average of recent frames, with optional dithering"
                  active={smoothing.type === "decay"}
                  onClick={() => patchSmoothing({ type: "decay" })}
                />
              </div>

              <Slider
                label="Settling time"
                min={1}
                max={1000}
                step={1}
                value={smoothing.time_ms}
                onChange={(v) => patchSmoothing({ time_ms: v })}
                format={(v) => `${v} ms`}
                description="How long a color transition takes to fully complete."
                lo="Snappy"
                hi="Smooth"
              />
              <Slider
                label="Output frequency"
                min={1}
                max={120}
                step={1}
                value={smoothing.update_frequency_hz}
                onChange={(v) => patchSmoothing({ update_frequency_hz: v })}
                format={(v) => `${v} Hz`}
                description="How often an animated frame is sent to the strip, independent of capture FPS."
              />

              {smoothing.type === "decay" && (
                <>
                  <Slider
                    label="Decay power"
                    min={1}
                    max={20}
                    step={0.1}
                    value={smoothing.decay}
                    onChange={(v) => patchSmoothing({ decay: v })}
                    format={(v) => v.toFixed(1)}
                    description="1.0 weights recent frames by elapsed time only; higher values favor newer frames more."
                  />
                  <Slider
                    label="Interpolation rate"
                    min={1}
                    max={120}
                    step={1}
                    value={smoothing.interpolation_rate_hz}
                    onChange={(v) => patchSmoothing({ interpolation_rate_hz: v })}
                    format={(v) => `${v} Hz`}
                    description="How often the moving average is recomputed."
                  />
                  <div className="flex items-center justify-between gap-4 rounded-xl bg-white/[0.03] px-4 py-3.5">
                    <div>
                      <div className="text-sm font-medium text-zinc-200">Temporal dithering</div>
                      <div className="mt-0.5 text-xs text-zinc-500">Diffuses 8-bit rounding error across frames for smoother color</div>
                    </div>
                    <Switch checked={smoothing.dithering} onChange={(v) => patchSmoothing({ dithering: v })} />
                  </div>
                </>
              )}

              <Slider
                label="Output delay"
                min={0}
                max={10}
                step={1}
                value={smoothing.output_delay}
                onChange={(v) => patchSmoothing({ output_delay: v })}
                format={(v) => `${v} frame${v === 1 ? "" : "s"}`}
                description="Buffers N output frames before sending (for syncing with a deliberately delayed source)."
              />
            </div>
          </Card>

          <Card title="Color correction" description="Applied after analysis, before LEDs are addressed" icon={Palette} className="mt-6">
            <div className="flex flex-col gap-6">
              <Slider
                label="Saturation"
                min={0}
                max={2}
                value={settings.saturation}
                onChange={(v) => patch({ saturation: v })}
                format={(v) => `${v.toFixed(2)}×`}
                description="Color intensity. 1.00× leaves colors as captured."
                lo="Muted"
                hi="Vivid"
              />
              <Slider
                label="Brightness"
                min={0}
                max={2}
                value={settings.brightness}
                onChange={(v) => patch({ brightness: v })}
                format={(v) => `${v.toFixed(2)}×`}
                description="LED brightness. 1.00× leaves it as captured."
                lo="Dim"
                hi="Bright"
              />
              <Slider
                label="Gamma"
                min={0.4}
                max={3}
                value={settings.gamma}
                onChange={(v) => patch({ gamma: v })}
                format={(v) => `${v.toFixed(2)}`}
                description="Corrects perceived brightness at low levels. 1.00 leaves it uncorrected."
                lo="Flatter"
                hi="Punchier"
              />
            </div>
          </Card>
        </div>

        <div className="min-w-0 flex-[1_1_380px] lg:sticky lg:top-6">
          <Card title="Live preview" headerAction={<span className="text-xs text-zinc-500">Illustrative</span>}>
            <div className="relative my-3 w-full" style={{ aspectRatio: "16 / 11" }}>
              <div
                className="absolute top-[4%] left-[14%] right-[14%] h-[10%] rounded-full blur-lg transition-colors duration-500"
                style={{ background: adjusted.top }}
              />
              <div
                className="absolute top-[16%] bottom-[18%] right-[4%] w-[8%] rounded-full blur-lg transition-colors duration-500"
                style={{ background: adjusted.right }}
              />
              <div
                className="absolute bottom-[6%] left-[14%] right-[14%] h-[10%] rounded-full blur-lg transition-colors duration-500"
                style={{ background: adjusted.bottom }}
              />
              <div
                className="absolute top-[16%] bottom-[18%] left-[4%] w-[8%] rounded-full blur-lg transition-colors duration-500"
                style={{ background: adjusted.left }}
              />

              <div
                className="absolute top-[12%] bottom-[14%] left-[12%] right-[12%] overflow-hidden rounded-[10px] border-2 border-[#2a303c] transition-[background] duration-500"
                style={{ background: screenBg }}
              >
                {settings.black_bar_detection && (
                  <>
                    <div className="absolute inset-x-0 top-0 h-[12%] bg-black" />
                    <div className="absolute inset-x-0 bottom-0 h-[12%] bg-black" />
                  </>
                )}
                <div
                  className="absolute inset-x-0 top-0 box-border border-b-[1.5px] border-dashed border-cyan-300/80 bg-cyan-400/15"
                  style={{ height: `${depthPct}%` }}
                />
                <div
                  className="absolute inset-x-0 bottom-0 box-border border-t-[1.5px] border-dashed border-cyan-300/80 bg-cyan-400/15"
                  style={{ height: `${depthPct}%` }}
                />
                <div
                  className="absolute inset-y-0 left-0 box-border border-r-[1.5px] border-dashed border-cyan-300/80 bg-cyan-400/15"
                  style={{ width: `${depthPct}%` }}
                />
                <div
                  className="absolute inset-y-0 right-0 box-border border-l-[1.5px] border-dashed border-cyan-300/80 bg-cyan-400/15"
                  style={{ width: `${depthPct}%` }}
                />
              </div>
            </div>

            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <Button variant="secondary" size="sm" icon={ArrowRight} onClick={() => setSceneIndex((i) => (i + 1) % SCENES.length)}>
                Switch scene
              </Button>
              <span className="text-sm text-zinc-400">
                Scene: <span className="text-zinc-300">{scene.name}</span>
              </span>
            </div>

            <div className="flex flex-col gap-2.5 border-t border-white/[0.07] pt-4 text-sm text-zinc-400">
              <div className="flex justify-between gap-3">
                <span>Colors update every</span>
                <span className="font-mono-tabular font-semibold text-zinc-200">{intervalMs} ms</span>
              </div>
              <div className="flex justify-between gap-3">
                <span>Fade between scenes</span>
                <span className="font-mono-tabular font-semibold text-zinc-200">{fadeMs === 0 ? "Instant" : `≈ ${(fadeMs / 1000).toFixed(1)} s`}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-3.5 shrink-0 rounded-sm border border-dashed border-cyan-300/80 bg-cyan-400/25" />
                Area sampled for LED colors
              </div>
            </div>
          </Card>
        </div>
      </div>

      <div className="mt-6 flex items-start gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3 text-xs text-zinc-500">
        Changes apply immediately to the running engine — no restart needed. The preview above is illustrative and does not require the engine
        to be running.
      </div>
    </div>
  );
}
