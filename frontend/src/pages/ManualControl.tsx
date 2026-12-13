import { useEffect, useState } from "react";
import { Bookmark, Sparkles, Waves } from "lucide-react";
import { api } from "../api/client";
import { Card, PageHeader, Slider, Switch } from "../components/ui";

interface PaletteColor {
  hex: string;
  name: string;
}

const PALETTE: PaletteColor[] = [
  { hex: "#22D3EE", name: "Cyan" },
  { hex: "#3B82F6", name: "Blue" },
  { hex: "#8B5CF6", name: "Violet" },
  { hex: "#EC4899", name: "Pink" },
  { hex: "#EF4444", name: "Red" },
  { hex: "#F97316", name: "Orange" },
  { hex: "#FACC15", name: "Yellow" },
  { hex: "#22C55E", name: "Green" },
  { hex: "#14B8A6", name: "Teal" },
  { hex: "#FFD9A0", name: "Warm white" },
  { hex: "#FFFFFF", name: "White" },
];

const EFFECTS = [
  { id: 0, label: "Solid", description: "Steady light in the chosen color." },
  { id: 1, label: "Blink", description: "Flashes the chosen color on and off." },
  { id: 2, label: "Breathe", description: "Slowly fades the chosen color in and out." },
  { id: 9, label: "Rainbow", description: "Cycles through all colors, so the chosen color is not used." },
  { id: 101, label: "Fireworks", description: "Random bursts of sparks over the chosen color." },
];

const FX_CLASS: Record<number, string> = {
  0: "",
  1: "animate-fx-blink",
  2: "animate-fx-breathe",
  9: "animate-fx-rainbow",
  101: "animate-fx-flicker",
};

const SPARKS = [
  { x: 8, y: 30, color: "hsl(340 90% 65%)" },
  { x: 14, y: 72, color: "hsl(48 95% 62%)" },
  { x: 24, y: 9, color: "hsl(190 90% 62%)" },
  { x: 50, y: 5, color: "hsl(280 85% 70%)" },
  { x: 78, y: 9, color: "hsl(120 70% 60%)" },
  { x: 92, y: 38, color: "hsl(20 95% 62%)" },
  { x: 88, y: 78, color: "hsl(200 90% 65%)" },
  { x: 62, y: 94, color: "hsl(320 85% 68%)" },
  { x: 30, y: 93, color: "hsl(60 90% 62%)" },
].map((s, i) => ({ ...s, delay: +(i * 0.2).toFixed(1) }));

const SLOT_COUNT = 6;
const SLOTS_STORAGE_KEY = "ambient-light.manual-control.slots";

interface Slot {
  color: string;
  brightness: number;
  effect: number;
}

function loadSlots(): Array<Slot | null> {
  try {
    const raw = localStorage.getItem(SLOTS_STORAGE_KEY);
    if (!raw) return Array(SLOT_COUNT).fill(null);
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length === SLOT_COUNT) return parsed;
  } catch {
    // ignore malformed storage
  }
  return Array(SLOT_COUNT).fill(null);
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hexToHsl(hex: string): [number, number, number] {
  const [r8, g8, b8] = hexToRgb(hex);
  const r = r8 / 255;
  const g = g8 / 255;
  const b = b8 / 255;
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

const effectName = (id: number) => EFFECTS.find((e) => e.id === id)?.label ?? "Solid";
const isValidHex = (v: string) => /^#?[0-9a-fA-F]{6}$/.test(v);

export function ManualControl() {
  const [power, setPower] = useState(true);
  const [color, setColorState] = useState("#22D3EE");
  const [hexText, setHexText] = useState("#22D3EE");
  const [brightness, setBrightness] = useState(100);
  const [effect, setEffect] = useState(0);
  const [slots, setSlots] = useState<Array<Slot | null>>(loadSlots);
  const [selectedSlot, setSelectedSlot] = useState(1);
  const [message, setMessage] = useState("");

  useEffect(() => {
    localStorage.setItem(SLOTS_STORAGE_KEY, JSON.stringify(slots));
  }, [slots]);

  async function pushColor(hex: string, briPercent: number) {
    const [r, g, b] = hexToRgb(hex);
    try {
      await api.setManualColor(r, g, b, briPercent / 100);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  }

  function commitColor(hex: string) {
    const up = hex.toUpperCase();
    setColorState(up);
    setHexText(up);
    setMessage("");
    pushColor(up, brightness);
  }

  function handleHexInput(raw: string) {
    setHexText(raw);
    if (isValidHex(raw)) {
      const full = raw.startsWith("#") ? raw : `#${raw}`;
      commitColor(full);
    }
  }

  function handleBrightnessChange(v: number) {
    setBrightness(v);
    pushColor(color, v);
  }

  async function togglePower(next: boolean) {
    setPower(next);
    setMessage(next ? "Strip turned on" : "Strip turned off");
    try {
      await api.setManualPower(next);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  }

  async function pickEffect(id: number) {
    setEffect(id);
    setMessage("");
    try {
      await api.setManualEffect(id);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  }

  function saveSlot() {
    const next = slots.slice();
    next[selectedSlot - 1] = { color, brightness, effect };
    setSlots(next);
    setMessage(`Saved to slot ${selectedSlot}`);
  }

  async function loadSlot() {
    const slot = slots[selectedSlot - 1];
    if (!slot) return;
    setColorState(slot.color);
    setHexText(slot.color);
    setBrightness(slot.brightness);
    setEffect(slot.effect);
    setPower(true);
    setMessage(`Loaded slot ${selectedSlot}`);
    await pushColor(slot.color, slot.brightness);
    try {
      await api.setManualEffect(slot.effect);
      await api.setManualPower(true);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  }

  const inPalette = PALETTE.some((p) => p.hex === color);
  const isRainbow = effect === 9;
  const isFireworks = power && effect === 101;
  const f = Math.max(0.03, brightness / 100);

  const glow = isRainbow
    ? `hsl(0 90% ${Math.round(60 * f)}%)`
    : (() => {
        const [h, s, l] = hexToHsl(color);
        return `hsl(${h.toFixed(0)} ${(s * 100).toFixed(0)}% ${Math.round(Math.min(0.95, l * f) * 100)}%)`;
      })();

  return (
    <div>
      <PageHeader
        title="Manual Control"
        description="Pick a color, brightness or effect. Changes go to the strip right away."
        actions={
          <div className="flex items-center gap-3 rounded-full border border-white/[0.08] bg-[#111113] py-1.5 pr-2 pl-4">
            <span className="text-sm font-medium text-zinc-200">Strip power</span>
            <span className={`min-w-6 text-sm font-semibold ${power ? "text-cyan-300" : "text-zinc-500"}`}>{power ? "On" : "Off"}</span>
            <Switch checked={power} onChange={togglePower} />
          </div>
        }
      />

      <div className="flex flex-wrap items-start gap-6">
        <div className="min-w-0 flex-[2_1_520px]">
          <Card title="Color & brightness" description={isRainbow ? "Rainbow uses every color, so the chosen color is ignored" : "Tap a color, or type a hex code"} icon={Sparkles}>
            <div className={`flex flex-col gap-4 transition-opacity duration-200 ${isRainbow ? "opacity-40" : ""}`}>
              <div className="grid grid-cols-6 gap-3">
                {PALETTE.map((p) => (
                  <button
                    key={p.hex}
                    type="button"
                    title={p.name}
                    aria-label={p.name}
                    aria-pressed={color === p.hex}
                    onClick={() => commitColor(p.hex)}
                    style={{ background: p.hex }}
                    className={`aspect-square w-full rounded-xl transition-transform hover:scale-[1.06] ${
                      color === p.hex ? "shadow-[0_0_0_3px_#111113,0_0_0_5px_#22d3ee]" : ""
                    }`}
                  />
                ))}
                <label
                  title="Custom color"
                  style={{ background: inPalette ? "conic-gradient(#ef4444,#facc15,#22c55e,#22d3ee,#8b5cf6,#ec4899,#ef4444)" : color }}
                  className={`relative block aspect-square w-full cursor-pointer overflow-hidden rounded-xl transition-transform hover:scale-[1.06] ${
                    !inPalette ? "shadow-[0_0_0_3px_#111113,0_0_0_5px_#22d3ee]" : ""
                  }`}
                >
                  <input
                    type="color"
                    aria-label="Custom color"
                    value={color.toLowerCase()}
                    onChange={(e) => commitColor(e.target.value)}
                    className="absolute -top-[10%] -left-[10%] h-[120%] w-[120%] cursor-pointer border-0 p-0 opacity-0"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label htmlFor="hex" className="text-sm font-medium text-zinc-200">
                  Hex
                </label>
                <input
                  id="hex"
                  type="text"
                  value={hexText}
                  maxLength={7}
                  spellCheck={false}
                  aria-invalid={!isValidHex(hexText)}
                  onChange={(e) => handleHexInput(e.target.value)}
                  className={`h-10 w-32 rounded-lg border bg-[#0a0b0e] px-3 text-sm font-medium tracking-wide text-zinc-100 outline-none ${
                    isValidHex(hexText) ? "border-white/[0.12] focus:border-cyan-500/50" : "border-rose-400"
                  }`}
                />
                {!isValidHex(hexText) && <span className="text-xs text-rose-400">Use 6 hex digits, e.g. 22D3EE</span>}
              </div>
            </div>

            <div className="mt-6">
              <Slider label="Brightness" min={1} max={100} step={1} value={brightness} onChange={handleBrightnessChange} format={(v) => `${v}%`} lo="Dim" hi="Full" />
            </div>
          </Card>

          <Card title="WLED effects" description="Runs on the strip itself via the WLED JSON API" icon={Waves} className="mt-6">
            <div className="flex flex-wrap gap-2.5">
              {EFFECTS.map((fx) => (
                <button
                  key={fx.id}
                  type="button"
                  aria-pressed={effect === fx.id}
                  onClick={() => pickEffect(fx.id)}
                  className={`h-[42px] rounded-full border px-4.5 text-sm font-medium transition-colors ${
                    effect === fx.id
                      ? "border-cyan-500/60 bg-cyan-500/[0.12] text-cyan-300"
                      : "border-white/10 bg-white/[0.03] text-zinc-200 hover:border-white/[0.18] hover:bg-white/[0.08]"
                  }`}
                >
                  {fx.label}
                </button>
              ))}
            </div>
            <div className="mt-3.5 text-sm leading-relaxed text-zinc-400">{EFFECTS.find((e) => e.id === effect)?.description}</div>
          </Card>

          <Card title="Presets" description="Pick a slot, then save the current look or load what's in it" icon={Bookmark} className="mt-6">
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {slots.map((slot, i) => {
                const n = i + 1;
                const active = selectedSlot === n;
                return (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setSelectedSlot(n);
                      setMessage("");
                    }}
                    className={`flex items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors ${
                      active ? "border-cyan-500/60 bg-cyan-500/[0.08]" : "border-white/10 bg-white/[0.02] hover:border-white/[0.18] hover:bg-white/[0.05]"
                    }`}
                  >
                    <span
                      className="h-[26px] w-[26px] shrink-0 rounded-lg"
                      style={slot ? { background: slot.color } : { border: "1.5px dashed #6b7384" }}
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-zinc-100">Slot {n}</span>
                      <span className="block truncate text-xs text-zinc-500">{slot ? `${effectName(slot.effect)} · ${slot.brightness}%` : "Empty"}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={saveSlot}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-cyan-500 px-4 text-sm font-semibold text-zinc-950 transition-colors hover:bg-cyan-400"
              >
                Save to slot {selectedSlot}
              </button>
              <button
                type="button"
                disabled={!slots[selectedSlot - 1]}
                onClick={loadSlot}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-4 text-sm font-medium text-zinc-200 transition-colors hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-35"
              >
                Load slot {selectedSlot}
              </button>
            </div>
          </Card>
        </div>

        <div className="min-w-0 flex-[1_1_380px] lg:sticky lg:top-6">
          <Card title="Live preview" headerAction={<span className="text-xs text-zinc-500">Illustrative</span>}>
            <div className="relative my-3 w-full" style={{ aspectRatio: "16 / 11" }}>
              <div className="absolute inset-0 transition-opacity duration-300" style={{ opacity: power ? 1 : 0 }}>
                <div className={`absolute inset-0 ${FX_CLASS[effect] ?? ""}`}>
                  <div className="absolute top-[4%] left-[14%] right-[14%] h-[10%] rounded-full blur-lg transition-colors duration-200" style={{ background: glow }} />
                  <div className="absolute top-[16%] bottom-[18%] right-[4%] w-[8%] rounded-full blur-lg transition-colors duration-200" style={{ background: glow }} />
                  <div className="absolute bottom-[6%] left-[14%] right-[14%] h-[10%] rounded-full blur-lg transition-colors duration-200" style={{ background: glow }} />
                  <div className="absolute top-[16%] bottom-[18%] left-[4%] w-[8%] rounded-full blur-lg transition-colors duration-200" style={{ background: glow }} />
                </div>
                {isFireworks &&
                  SPARKS.map((sp, i) => (
                    <div
                      key={i}
                      className="animate-fx-spark absolute h-2.5 w-2.5 rounded-full opacity-0"
                      style={{ left: `${sp.x}%`, top: `${sp.y}%`, background: sp.color, boxShadow: `0 0 14px 3px ${sp.color}`, animationDelay: `${sp.delay}s` }}
                    />
                  ))}
              </div>

              <div className="absolute top-[12%] bottom-[14%] left-[12%] right-[12%] flex flex-col items-center justify-center gap-1.5 overflow-hidden rounded-[10px] border-2 border-[#2a303c] bg-[#12151b] text-center">
                <div className="text-[22px] font-semibold tracking-tight text-zinc-100">{power ? effectName(effect) : "Strip is off"}</div>
                <div className="font-mono-tabular text-sm text-zinc-500">{power ? (isRainbow ? "All colors" : color) : "Turn power on to see the glow"}</div>
              </div>
            </div>

            <div className="flex flex-col gap-2.5 border-t border-white/[0.07] pt-4 text-sm text-zinc-400">
              <div className="flex justify-between gap-3">
                <span>Effect</span>
                <span className="font-semibold text-zinc-200">{effectName(effect)}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span>Color</span>
                <span className="font-mono-tabular font-semibold text-zinc-200">{isRainbow ? "All colors" : color}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span>Brightness</span>
                <span className="font-mono-tabular font-semibold text-zinc-200">{brightness}%</span>
              </div>
            </div>

            <div className="mt-4 min-h-[20px] text-sm text-cyan-300" aria-live="polite">
              {message}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
