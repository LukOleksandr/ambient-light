import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { BatteryWarning, RefreshCw, Router, Wifi } from "lucide-react";
import { api, type NetworkSettings, type PowerCheck } from "../api/client";
import { Button, Card, PageHeader, Slider } from "../components/ui";
import { usePolling } from "../hooks/usePolling";

function ipValid(v: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(v.trim());
  if (!m) return false;
  return [1, 2, 3, 4].every((i) => parseInt(m[i], 10) <= 255);
}

function intIn(v: string, min: number, max: number): boolean {
  if (!/^\d+$/.test(v.trim())) return false;
  const n = parseInt(v, 10);
  return n >= min && n <= max;
}

type ConnectionVisual = "idle" | "simulation" | "waiting" | "checking" | "ok" | "fail";

const STATUS_STYLE: Record<ConnectionVisual, { color: string; soft: string; border: string; title: string; pulse: boolean }> = {
  idle: { color: "#9aa1ad", soft: "rgba(255,255,255,.05)", border: "rgba(255,255,255,.1)", title: "Not checked yet", pulse: false },
  simulation: { color: "#fbbf24", soft: "rgba(251,191,36,.14)", border: "rgba(251,191,36,.3)", title: "Simulation mode", pulse: false },
  waiting: { color: "#fbbf24", soft: "rgba(251,191,36,.14)", border: "rgba(251,191,36,.3)", title: "Waiting for device", pulse: true },
  checking: { color: "#22d3ee", soft: "rgba(34,211,238,.14)", border: "rgba(34,211,238,.3)", title: "Checking connection…", pulse: true },
  ok: { color: "#34d399", soft: "rgba(52,211,153,.14)", border: "rgba(52,211,153,.3)", title: "Connected", pulse: false },
  fail: { color: "#fb7185", soft: "rgba(251,113,133,.14)", border: "rgba(251,113,133,.35)", title: "Can't reach the device", pulse: false },
};

function inputBorder(ok: boolean) {
  return ok ? "rgba(255,255,255,.12)" : "#fb7185";
}

export function Connection() {
  const [saved, setSaved] = useState<NetworkSettings | null>(null);
  const [ipText, setIpText] = useState("");
  const [ddpText, setDdpText] = useState("");
  const [httpText, setHttpText] = useState("");
  const [savedNote, setSavedNote] = useState(false);

  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<{ state: string; last_error: string | null } | null>(null);

  const [bri, setBri] = useState(100);
  const [supplyText, setSupplyText] = useState("");

  const { data: status } = usePolling(api.getStatus, 3000);
  const { data: power } = usePolling(api.getPowerCheck, 5000);

  useEffect(() => {
    api.getSettings().then((s) => {
      setSaved(s.network);
      setIpText(s.network.esp32_ip);
      setDdpText(String(s.network.ddp_port));
      setHttpText(String(s.network.wled_http_port));
    });
    api.getPowerCheck().then((p) => setSupplyText(String(p.supply_max_ma)));
  }, []);

  function setField(setter: (v: string) => void, value: string) {
    setter(value);
    setSavedNote(false);
  }

  async function check() {
    setChecking(true);
    try {
      const result = await api.checkConnection();
      setCheckResult(result);
    } finally {
      setChecking(false);
    }
  }

  async function save() {
    if (!saved) return;
    const result = await api.updateNetworkSettings({
      esp32_ip: ipText.trim(),
      ddp_port: Number(ddpText),
      wled_http_port: Number(httpText),
    });
    setSaved(result.network);
    setIpText(result.network.esp32_ip);
    setDdpText(String(result.network.ddp_port));
    setHttpText(String(result.network.wled_http_port));
    setSavedNote(true);
  }

  if (!saved) return <span className="text-sm text-zinc-500">Loading…</span>;

  const ipOk = ipValid(ipText);
  const ddpOk = intIn(ddpText, 1, 65535);
  const httpOk = intIn(httpText, 1, 65535);
  const allOk = ipOk && ddpOk && httpOk;
  const dirty = ipText !== saved.esp32_ip || ddpText !== String(saved.ddp_port) || httpText !== String(saved.wled_http_port);

  const visual: ConnectionVisual = checking
    ? "checking"
    : status?.device.state === "connected"
      ? "ok"
      : status?.device.state === "simulation"
        ? "simulation"
        : status?.device.state === "connecting"
          ? "waiting"
          : status?.device.checked
            ? "fail"
            : "idle";
  const st = STATUS_STYLE[visual];
  const target = ipText.trim() || "the device";
  const stSub =
    visual === "checking"
      ? `Contacting ${target} on port ${httpText.trim()}.`
      : visual === "simulation"
        ? "Running in simulation mode — no physical device expected."
        : visual === "waiting"
          ? `No response from ${target} yet.`
          : visual === "ok"
            ? `WLED answered at ${target}.` + (status?.device.info ? ` ${status.device.info.name} v${status.device.info.version}, ${status.device.info.led_count} LEDs configured.` : "")
            : visual === "idle"
              ? `Click "Check connection" to contact ${target}.`
              : `Check the IP address, and that the ESP32 is on the same network.` + (status?.device.last_error ? ` (${status.device.last_error})` : "");

  const power2 = power as PowerCheck | null;
  const leds = power2?.led_count ?? 0;
  const perLedMa = power2 && leds > 0 ? power2.estimated_max_current_ma / leds : 0;
  const wledLimit = power2?.wled_current_limit_ma ?? 0;
  const draw = Math.round((power2?.estimated_max_current_ma ?? 0) * (bri / 100));
  const supplyOk = /^\d+$/.test(supplyText.trim()) && parseInt(supplyText, 10) > 0;
  const supplyN = supplyOk ? parseInt(supplyText, 10) : 0;
  const scaleMax = Math.max(4000, supplyN * 1.25, draw * 1.05);
  const pct = (v: number) => Math.min(100, (v / scaleMax) * 100);
  const over = supplyOk && draw > supplyN;
  const near = supplyOk && !over && draw > supplyN * 0.85;
  const safePct = leds > 0 && perLedMa > 0 ? Math.max(1, Math.min(100, Math.floor((supplyN / (leds * perLedMa)) * 100))) : 100;

  const pw = !supplyOk
    ? { color: "#9aa1ad", soft: "rgba(255,255,255,.05)", border: "rgba(255,255,255,.1)", text: "#cbd0d8", pill: "Set supply limit", msg: "Enter your 5V supply limit in mA to check the budget." }
    : over
      ? { color: "#fb7185", soft: "rgba(251,113,133,.1)", border: "rgba(251,113,133,.4)", text: "#fda4af", pill: "Over supply limit", msg: `May exceed the power supply for ${leds} LEDs. Reduce brightness or the LED count.` }
      : near
        ? { color: "#fbbf24", soft: "rgba(251,191,36,.1)", border: "rgba(251,191,36,.4)", text: "#fcd34d", pill: "Close to limit", msg: "Under the limit, but with little headroom. Leave some margin." }
        : { color: "#34d399", soft: "rgba(52,211,153,.1)", border: "rgba(52,211,153,.35)", text: "#6ee7b7", pill: "Within limit", msg: `Within the power supply limit, with ${supplyN - draw} mA to spare.` };

  return (
    <div>
      <PageHeader title="Connection" description="Connect to your ESP32 / WLED device and keep the strip within your power supply's limits." />

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[1_1_480px] flex-col gap-6">
          <Card className="transition-colors" style={{ borderColor: st.border }}>
            <div className="flex flex-wrap items-center justify-between gap-5">
              <div className="flex min-w-0 items-center gap-4.5">
                <div className="relative h-[52px] w-[52px] shrink-0">
                  {st.pulse && <span className="animate-status-pulse absolute inset-0 rounded-full" style={{ background: st.color }} />}
                  <div className="relative flex h-[52px] w-[52px] items-center justify-center rounded-full" style={{ background: st.soft, color: st.color }}>
                    <Wifi size={24} strokeWidth={1.8} />
                  </div>
                </div>
                <div className="min-w-0" aria-live="polite">
                  <div className="text-lg font-semibold text-zinc-100">{st.title}</div>
                  <div className="mt-0.5 text-sm leading-snug text-zinc-400">{checkResult && !checking ? `${checkResult.state}${checkResult.last_error ? ` — ${checkResult.last_error}` : ""}` : stSub}</div>
                </div>
              </div>
              <Button variant="secondary" disabled={checking} onClick={check} icon={RefreshCw}>
                {checking ? "Checking…" : "Check connection"}
              </Button>
            </div>
          </Card>

          <Card title="ESP32 / WLED" description="DDP streaming target and HTTP API endpoint" icon={Router}>
            <div className="flex flex-col gap-5">
              <div>
                <label htmlFor="ip" className="mb-2 block text-sm font-medium text-zinc-200">
                  IP address
                </label>
                <input
                  id="ip"
                  type="text"
                  inputMode="decimal"
                  spellCheck={false}
                  autoComplete="off"
                  aria-invalid={!ipOk}
                  value={ipText}
                  onChange={(e) => setField(setIpText, e.target.value)}
                  style={{ borderColor: inputBorder(ipOk) }}
                  className="h-11 w-full rounded-lg border bg-[#0a0b0e] px-3.5 text-[15px] font-medium text-zinc-100 outline-none focus:border-cyan-500!"
                />
                <div className="mt-1.5 text-xs" style={{ color: ipOk ? "#8b919c" : "#fb7185" }}>
                  {ipOk ? "Local address of the ESP32" : "Enter four numbers from 0 to 255, e.g. 192.168.0.50"}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {[
                  { id: "ddp", label: "DDP port", value: ddpText, setter: setDdpText, ok: ddpOk, okHint: "UDP streaming · default 4048", badHint: "Use a port from 1 to 65535" },
                  { id: "http", label: "HTTP port", value: httpText, setter: setHttpText, ok: httpOk, okHint: "WLED web & API · default 80", badHint: "Use a port from 1 to 65535" },
                ].map((f) => (
                  <div key={f.id}>
                    <label htmlFor={f.id} className="mb-2 block text-sm font-medium text-zinc-200">
                      {f.label}
                    </label>
                    <input
                      id={f.id}
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      aria-invalid={!f.ok}
                      value={f.value}
                      onChange={(e) => setField(f.setter, e.target.value)}
                      style={{ borderColor: inputBorder(f.ok) }}
                      className="h-11 w-full rounded-lg border bg-[#0a0b0e] px-3.5 text-[15px] font-medium text-zinc-100 outline-none focus:border-cyan-500!"
                    />
                    <div className="mt-1.5 text-xs leading-snug" style={{ color: f.ok ? "#8b919c" : "#fb7185" }}>
                      {f.ok ? f.okHint : f.badHint}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-4 border-t border-white/[0.07] pt-5">
                <Button disabled={!(dirty && allOk)} onClick={save}>
                  Save
                </Button>
                <span className="text-xs" style={{ color: savedNote ? "#6ee7b7" : dirty && !allOk ? "#fb7185" : "#9aa1ad" }} aria-live="polite">
                  {savedNote ? "Saved" : dirty ? (allOk ? "Unsaved changes" : "Fix the highlighted fields to save") : ""}
                </span>
              </div>
            </div>
          </Card>
        </div>

        <Card title="Power safety" description="5V supply budget vs. estimated LED draw" icon={BatteryWarning} className="min-w-0 flex-[1_1_400px]">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <div>
              <div className="mb-1 text-xs text-zinc-400">Estimated draw</div>
              <div className="font-mono-tabular text-[40px] leading-none font-bold tracking-tight text-zinc-100">
                {draw}
                <span className="ml-1.5 text-base font-medium text-zinc-500">mA</span>
              </div>
            </div>
            <span className="rounded-full px-3 py-1.5 text-sm font-semibold" style={{ background: pw.soft, color: pw.color }}>
              {pw.pill}
            </span>
          </div>

          <div className="relative mt-7 mb-13 h-3.5 rounded-full bg-white/[0.08]">
            <div className="absolute inset-y-0 left-0 rounded-full transition-[width,background-color] duration-200" style={{ width: `${pct(draw)}%`, background: pw.color }} />
            {leds > 0 && (
              <div className="absolute -top-1.5 -bottom-1.5 w-0.5 bg-zinc-200/80" style={{ left: `${pct(wledLimit)}%` }} />
            )}
            {supplyOk && <div className="absolute -top-1.5 -bottom-1.5 w-0.5 bg-zinc-200" style={{ left: `${pct(supplyN)}%` }} />}
            {leds > 0 && (
              <div className="absolute top-[22px] -translate-x-1/2 text-center whitespace-nowrap" style={{ left: `${pct(wledLimit)}%` }}>
                <div className="text-xs text-zinc-400">WLED limit</div>
                <div className="font-mono-tabular text-[13px] font-semibold text-zinc-200">{wledLimit} mA</div>
              </div>
            )}
            <div className="absolute top-[22px] -translate-x-1/2 text-center whitespace-nowrap" style={{ left: `${pct(supplyN)}%` }}>
              <div className="text-xs text-zinc-400">Supply limit</div>
              <div className="font-mono-tabular text-[13px] font-semibold text-zinc-200">{supplyOk ? `${supplyN} mA` : "—"}</div>
            </div>
          </div>

          <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3.5" style={{ background: pw.soft, border: `1px solid ${pw.border}` }}>
            <div className="flex-[1_1_220px] text-sm leading-relaxed" style={{ color: pw.text }} aria-live="polite">
              {pw.msg}
            </div>
            {over && (
              <Button variant="secondary" size="sm" onClick={() => setBri(safePct)}>
                Use {safePct}%
              </Button>
            )}
          </div>

          <div className="mb-5">
            <Slider label="Estimate at brightness" min={1} max={100} step={1} value={bri} onChange={setBri} format={(v) => `${v}%`} lo="Dim" hi="Full" />
          </div>

          <div className="flex flex-wrap items-start gap-4">
            <div className="flex-[1_1_160px]">
              <label htmlFor="supply" className="mb-2 block text-sm font-medium text-zinc-200">
                Supply limit (mA)
              </label>
              <input
                id="supply"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                aria-invalid={!supplyOk}
                value={supplyText}
                onChange={(e) => setSupplyText(e.target.value)}
                style={{ borderColor: inputBorder(supplyOk) }}
                className="h-11 w-full rounded-lg border bg-[#0a0b0e] px-3.5 text-[15px] font-medium text-zinc-100 outline-none focus:border-cyan-500!"
              />
            </div>
            <div className="flex-[1_1_160px] pt-7 text-xs leading-relaxed text-zinc-500">
              {leds} LEDs × {perLedMa.toFixed(0)} mA at full white. Set the real brightness in{" "}
              <Link to="/manual" className="text-cyan-300 underline decoration-cyan-300/40 underline-offset-2 hover:text-cyan-200">
                Manual Control
              </Link>
              , or change the LED count in{" "}
              <Link to="/layout" className="text-cyan-300 underline decoration-cyan-300/40 underline-offset-2 hover:text-cyan-200">
                LED Layout
              </Link>
              .
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
