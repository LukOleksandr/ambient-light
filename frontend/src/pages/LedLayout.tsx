import { useEffect, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, LayoutGrid, Save } from "lucide-react";
import { api, type LedLayoutSettings } from "../api/client";
import { Badge, Button, Card, Input, PageHeader, Select, Switch } from "../components/ui";
import { LedLayoutEditor } from "../components/LedLayoutEditor";
import { activeLedSum } from "../lib/ledMapping";

const SIDES: Array<{
  key: keyof Pick<LedLayoutSettings, "top" | "bottom" | "left" | "right">;
  label: string;
  icon: typeof ArrowUp;
}> = [
  { key: "top", label: "Top", icon: ArrowUp },
  { key: "right", label: "Right", icon: ArrowRight },
  { key: "bottom", label: "Bottom", icon: ArrowDown },
  { key: "left", label: "Left", icon: ArrowLeft },
];

export function LedLayout() {
  const [layout, setLayout] = useState<LedLayoutSettings | null>(null);
  const [savedLayout, setSavedLayout] = useState<LedLayoutSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api.getSettings().then((s) => {
      setLayout(s.led_layout);
      setSavedLayout(s.led_layout);
    });
  }, []);

  if (!layout || !savedLayout) return <span className="text-sm text-zinc-500">Loading…</span>;

  const activeSum = activeLedSum(layout);
  const sumOk = activeSum === layout.total_leds;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const settings = await api.updateLedLayout(layout!);
      setSavedLayout(settings.led_layout);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="LED Layout"
        description="Map the physical strip to the laptop screen's perimeter — any LED count, any distribution."
        actions={
          <Badge tone={sumOk ? "good" : "bad"}>
            {activeSum} / {layout.total_leds} LEDs assigned
          </Badge>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[440px_1fr]">
        <div className="flex flex-col gap-6">
          <Card title="Perimeter" description="Total LEDs and per-side counts" icon={LayoutGrid}>
            <div className="flex flex-col gap-4">
              <Input
                label="Total LEDs"
                type="number"
                value={layout.total_leds}
                onChange={(e) => setLayout({ ...layout, total_leds: Number(e.target.value) })}
              />

              <div className="grid grid-cols-2 gap-2">
                {SIDES.map(({ key, label, icon: Icon }) => (
                  <div
                    key={key}
                    className={`flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-2.5 transition-opacity ${
                      layout.sides_enabled[key] ? "border-white/10 bg-white/[0.02]" : "border-white/[0.05] bg-transparent opacity-50"
                    }`}
                  >
                    <Icon size={14} className="shrink-0 text-zinc-500" />
                    <span className="min-w-0 flex-1 truncate text-sm text-zinc-300">{label}</span>
                    <input
                      type="number"
                      min={0}
                      value={layout[key]}
                      onChange={(e) => setLayout({ ...layout, [key]: Number(e.target.value) })}
                      disabled={!layout.sides_enabled[key]}
                      className="w-11 shrink-0 rounded-md border border-white/10 bg-[#0d0d0f] px-1.5 py-1 text-right text-sm text-zinc-100 outline-none [appearance:textfield] focus:border-cyan-500/50 [&::-webkit-inner-spin-button]:m-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:m-0 [&::-webkit-outer-spin-button]:appearance-none"
                    />
                    <Switch
                      checked={layout.sides_enabled[key]}
                      onChange={(v) => {
                        // Disabling a side banks its count out of the active
                        // total (instead of leaving it stranded and breaking
                        // the sum check) so it can be re-enabled later with
                        // the same count restored, with nothing else moved.
                        const delta = v ? layout[key] : -layout[key];
                        setLayout({
                          ...layout,
                          sides_enabled: { ...layout.sides_enabled, [key]: v },
                          total_leds: layout.total_leds + delta,
                        });
                      }}
                    />
                  </div>
                ))}
              </div>
            </div>
          </Card>

          <Card title="Traversal" description="Where the strip starts and which way it runs">
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-2 gap-3">
                <Select
                  label="Start corner"
                  value={layout.start_position}
                  options={[
                    { value: "top-left", label: "Top-left" },
                    { value: "top-right", label: "Top-right" },
                    { value: "bottom-left", label: "Bottom-left" },
                    { value: "bottom-right", label: "Bottom-right" },
                  ]}
                  onChange={(v) => setLayout({ ...layout, start_position: v })}
                />
                <Select
                  label="Direction"
                  value={layout.direction}
                  options={[
                    { value: "clockwise", label: "Clockwise" },
                    { value: "counter-clockwise", label: "Counter-clockwise" },
                  ]}
                  onChange={(v) => setLayout({ ...layout, direction: v })}
                />
              </div>
              <Input
                label="Index offset"
                type="number"
                value={layout.index_offset}
                onChange={(e) => setLayout({ ...layout, index_offset: Number(e.target.value) })}
              />
            </div>
          </Card>

          <div className="flex items-center gap-3">
            <Button onClick={save} disabled={!sumOk || saving} icon={saved ? Check : Save}>
              {saving ? "Saving…" : saved ? "Saved" : "Save layout"}
            </Button>
            {!sumOk && <span className="text-xs text-rose-400">Side counts must add up to the total LED count.</span>}
            {error && <span className="text-xs text-rose-400">{error}</span>}
          </div>
        </div>

        <LedLayoutEditor layout={layout} savedLayout={savedLayout} onChange={setLayout} />
      </div>
    </div>
  );
}
