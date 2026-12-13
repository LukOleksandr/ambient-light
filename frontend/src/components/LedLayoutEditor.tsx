import { useEffect, useRef, useState } from "react";
import { ChevronRight, Play, Proportions, Redo2, RotateCcw, RotateCw, Square, Undo2 } from "lucide-react";
import { api, type LedLayoutSettings, type ZonePreview } from "../api/client";
import { Badge, Button, Card, Input, Switch } from "./ui";
import { usePolling } from "../hooks/usePolling";
import { activeLedSum, buildZonesFromLayout, type Side } from "../lib/ledMapping";
import { INSET_X, INSET_Y, computeAspect, ledGradientColor, ledPosition as ledPositionPct } from "../lib/ledDiagramGeometry";

interface Props {
  layout: LedLayoutSettings;
  savedLayout: LedLayoutSettings;
  onChange: (next: LedLayoutSettings) => void;
}

const HISTORY_LIMIT = 50;
const MAX_PER_SIDE = 40;
const DRAG_THRESHOLD_PX = 6;

const SIDE_NAMES: Record<Side, string> = { top: "Top", right: "Right", bottom: "Bottom", left: "Left" };
type CornerId = "tl" | "tr" | "br" | "bl";
const CORNER_TO_START: Record<CornerId, string> = { tl: "top-left", tr: "top-right", br: "bottom-right", bl: "bottom-left" };
const START_TO_CORNER: Record<string, CornerId> = { "top-left": "tl", "top-right": "tr", "bottom-right": "br", "bottom-left": "bl" };
const CORNER_POS: Record<CornerId, { x: number; y: number }> = {
  tl: { x: INSET_X / 2, y: INSET_Y / 2 },
  tr: { x: 100 - INSET_X / 2, y: INSET_Y / 2 },
  br: { x: 100 - INSET_X / 2, y: 100 - INSET_Y / 2 },
  bl: { x: INSET_X / 2, y: 100 - INSET_Y / 2 },
};
const CORNER_ROT_CW: Record<CornerId, number> = { tl: 0, tr: 90, br: 180, bl: 270 };
const CORNER_ROT_CCW: Record<CornerId, number> = { tl: 90, tr: 180, br: 270, bl: 0 };

function sideCountOf(layout: LedLayoutSettings, side: Side): number {
  return layout[side];
}

/** Resolves which side a point (in percent of the diagram frame) belongs
 * to, using the same banding the click zones and LED rows use, falling
 * back to nearest-edge for points inside a corner or the center.
 */
function resolveSide(xPct: number, yPct: number): Side {
  if (yPct <= INSET_Y && xPct >= INSET_X && xPct <= 100 - INSET_X) return "top";
  if (yPct >= 100 - INSET_Y && xPct >= INSET_X && xPct <= 100 - INSET_X) return "bottom";
  if (xPct <= INSET_X && yPct >= INSET_Y && yPct <= 100 - INSET_Y) return "left";
  if (xPct >= 100 - INSET_X && yPct >= INSET_Y && yPct <= 100 - INSET_Y) return "right";
  const distances: Array<[Side, number]> = [
    ["top", yPct],
    ["bottom", 100 - yPct],
    ["left", xPct],
    ["right", 100 - xPct],
  ];
  return distances.reduce((best, cur) => (cur[1] < best[1] ? cur : best))[0];
}

interface DragState {
  zone: ZonePreview;
  moved: boolean;
  x: number;
  y: number;
}

export function LedLayoutEditor({ layout, savedLayout, onChange }: Props) {
  const [past, setPast] = useState<LedLayoutSettings[]>([]);
  const [future, setFuture] = useState<LedLayoutSettings[]>([]);
  const [hoverSide, setHoverSide] = useState<Side | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [hoverLed, setHoverLed] = useState<{ zone: ZonePreview; x: number; y: number } | null>(null);
  const [calibrationOn, setCalibrationOn] = useState(false);
  const [flashing, setFlashing] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [testIndex, setTestIndex] = useState<number | null>(null);
  const [aspectW, setAspectW] = useState(16);
  const [aspectH, setAspectH] = useState(9);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const didDragRef = useRef(false);
  const testTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const { data: status } = usePolling(api.getStatus, 1500);
  const deviceConnected = status?.device.state === "connected";

  const zones = buildZonesFromLayout(layout);
  const totalLeds = layout.total_leds;
  const sumValid = activeLedSum(layout) === totalLeds;

  const aspect = computeAspect({ top: layout.top, bottom: layout.bottom, left: layout.left, right: layout.right });

  useEffect(() => {
    if (calibrationOn && status && !deviceConnected) {
      setCalibrationOn(false);
      setMessage("Calibration stopped: device disconnected.");
      api.stopCalibration().catch(() => {});
    }
  }, [calibrationOn, deviceConnected, status]);

  useEffect(() => {
    return () => {
      if (calibrationOn) api.stopCalibration().catch(() => {});
      if (testTimerRef.current) clearInterval(testTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function commit(next: LedLayoutSettings, msg?: string) {
    setPast((p) => [...p, layout].slice(-HISTORY_LIMIT));
    setFuture([]);
    if (msg) setMessage(msg);
    onChange(next);
  }

  function undo() {
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [layout, ...f].slice(0, HISTORY_LIMIT));
    setMessage("Undid last change");
    onChange(prev);
  }

  function redo() {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setPast((p) => [...p, layout].slice(-HISTORY_LIMIT));
    setMessage("Redid change");
    onChange(next);
  }

  function resetLayout() {
    commit(savedLayout, "Layout reset to last saved");
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && /^(input|select|textarea)$/i.test(target.tagName)) return;
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z") return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [past, future, layout]);

  function addLedToSide(side: Side) {
    if (!(layout.sides_enabled[side] ?? true)) return;
    const n = sideCountOf(layout, side) + 1;
    if (n > MAX_PER_SIDE) {
      setMessage(`${SIDE_NAMES[side]} is full (max ${MAX_PER_SIDE})`);
      return;
    }
    commit({ ...layout, [side]: n, total_leds: layout.total_leds + 1 }, `Added LED to ${SIDE_NAMES[side]} · ${totalLeds + 1} total`);
  }

  function removeLedFromSide(side: Side) {
    const n = sideCountOf(layout, side) - 1;
    if (n < 0) {
      setMessage(`No LEDs on ${SIDE_NAMES[side]} to remove`);
      return;
    }
    commit({ ...layout, [side]: n, total_leds: layout.total_leds - 1 }, `Removed LED from ${SIDE_NAMES[side]} · ${totalLeds - 1} total`);
  }

  function moveLed(fromSide: Side, toSide: Side) {
    if (fromSide === toSide || sideCountOf(layout, fromSide) <= 0) return;
    commit(
      { ...layout, [fromSide]: layout[fromSide] - 1, [toSide]: layout[toSide] + 1 },
      `Moved LED from ${SIDE_NAMES[fromSide]} to ${SIDE_NAMES[toSide]}`,
    );
  }

  function pointAsPercent(clientX: number, clientY: number): { x: number; y: number } {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: ((clientX - rect.left) / rect.width) * 100, y: ((clientY - rect.top) / rect.height) * 100 };
  }

  function handleZoneClick(side: Side) {
    addLedToSide(side);
  }

  function handleZoneKeyDown(e: React.KeyboardEvent, side: Side) {
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      removeLedFromSide(side);
    }
  }

  function handleLedPointerDown(e: React.PointerEvent<HTMLButtonElement>, zone: ZonePreview) {
    containerRef.current?.setPointerCapture(e.pointerId);
    dragStartRef.current = { clientX: e.clientX, clientY: e.clientY };
    didDragRef.current = false;
    const p = pointAsPercent(e.clientX, e.clientY);
    setDrag({ zone, moved: false, x: p.x, y: p.y });
  }

  function handleContainerPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!drag || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.clientX;
    const dy = e.clientY - dragStartRef.current.clientY;
    const moved = Math.hypot(dx, dy) > DRAG_THRESHOLD_PX;
    didDragRef.current = didDragRef.current || moved;
    const p = pointAsPercent(e.clientX, e.clientY);
    setDrag((d) => (d ? { ...d, moved: didDragRef.current, x: p.x, y: p.y } : d));
    if (moved) setHoverSide(resolveSide(p.x, p.y));
  }

  function handleContainerPointerUp() {
    if (drag) {
      if (didDragRef.current) {
        const target = resolveSide(drag.x, drag.y);
        moveLed(drag.zone.side as Side, target);
      } else if (calibrationOn) {
        flashLed(drag.zone.led_index);
      } else {
        removeLedFromSide(drag.zone.side as Side);
      }
    }
    setDrag(null);
    setHoverSide(null);
    didDragRef.current = false;
  }

  async function toggleCalibration(on: boolean) {
    setMessage(null);
    if (on) {
      try {
        await api.startCalibration();
        setCalibrationOn(true);
      } catch (err) {
        setMessage(err instanceof Error ? err.message : String(err));
      }
    } else {
      setCalibrationOn(false);
      await api.stopCalibration().catch(() => {});
    }
  }

  async function flashLed(ledIndex: number) {
    setFlashing(ledIndex);
    setMessage(null);
    try {
      const res = await api.flashLed(ledIndex);
      if (!res.sent) setMessage(`LED ${ledIndex}: device unreachable, frame not sent.`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setTimeout(() => setFlashing((cur) => (cur === ledIndex ? null : cur)), 600);
    }
  }

  function runTestStrip() {
    if (testTimerRef.current) return;
    let k = 0;
    setTestIndex(0);
    testTimerRef.current = setInterval(() => {
      k += 1;
      if (k > totalLeds + 11) {
        if (testTimerRef.current) clearInterval(testTimerRef.current);
        testTimerRef.current = null;
        setTestIndex(null);
      } else {
        setTestIndex(k);
      }
    }, 45);
  }

  async function autoDistribute() {
    setMessage(null);
    try {
      const counts = await api.autoDistributeLedLayout(aspectW / aspectH);
      commit(
        {
          ...layout,
          top: counts.top ?? layout.top,
          bottom: counts.bottom ?? layout.bottom,
          left: counts.left ?? layout.left,
          right: counts.right ?? layout.right,
        },
        "Auto-distributed by screen ratio",
      );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  }

  function pickCorner(corner: CornerId) {
    if (START_TO_CORNER[layout.start_position] === corner) return;
    commit({ ...layout, start_position: CORNER_TO_START[corner] }, `Strip now starts at the ${CORNER_TO_START[corner]} corner`);
  }

  function setDirection(direction: "clockwise" | "counter-clockwise") {
    if (layout.direction === direction) return;
    commit({ ...layout, direction }, `Strip runs ${direction}`);
  }

  const activeCorner = START_TO_CORNER[layout.start_position] ?? "tl";
  const sides: Side[] = ["top", "right", "bottom", "left"];
  const zoneGeo: Record<Side, React.CSSProperties> = {
    top: { left: `${INSET_X}%`, right: `${INSET_X}%`, top: 0, height: `${INSET_Y}%` },
    bottom: { left: `${INSET_X}%`, right: `${INSET_X}%`, bottom: 0, height: `${INSET_Y}%` },
    left: { left: 0, top: `${INSET_Y}%`, bottom: `${INSET_Y}%`, width: `${INSET_X}%` },
    right: { right: 0, top: `${INSET_Y}%`, bottom: `${INSET_Y}%`, width: `${INSET_X}%` },
  };

  return (
    <Card
      title="LED Mapping Editor"
      description="Click an edge of the screen to add an LED. Click an LED to remove it, or drag it to another side."
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" className="h-10 rounded-xl" icon={Undo2} disabled={past.length === 0} onClick={undo}>
              Undo
            </Button>
            <Button variant="secondary" size="sm" className="h-10 rounded-xl" icon={Redo2} disabled={future.length === 0} onClick={redo}>
              Redo
            </Button>
            <Button variant="secondary" size="sm" className="h-10 rounded-xl" icon={RotateCcw} onClick={resetLayout}>
              Reset
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-xl border border-white/[0.08] bg-white/[0.04] p-[3px]">
              <button
                type="button"
                onClick={() => setDirection("clockwise")}
                aria-pressed={layout.direction === "clockwise"}
                className={`inline-flex h-[34px] items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors ${
                  layout.direction === "clockwise" ? "bg-cyan-500/15 text-cyan-300" : "text-zinc-500 hover:text-zinc-200"
                }`}
              >
                <RotateCw size={15} strokeWidth={1.8} />
                Clockwise
              </button>
              <button
                type="button"
                onClick={() => setDirection("counter-clockwise")}
                aria-pressed={layout.direction === "counter-clockwise"}
                className={`inline-flex h-[34px] items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors ${
                  layout.direction === "counter-clockwise" ? "bg-cyan-500/15 text-cyan-300" : "text-zinc-500 hover:text-zinc-200"
                }`}
              >
                <RotateCcw size={15} strokeWidth={1.8} />
                Counter-clockwise
              </button>
            </div>
            <Button variant="secondary" size="sm" className="h-10 rounded-xl" icon={Play} disabled={testIndex !== null} onClick={runTestStrip}>
              {testIndex !== null ? "Testing…" : "Test strip"}
            </Button>
          </div>
        </div>

        <div
          ref={containerRef}
          onPointerMove={handleContainerPointerMove}
          onPointerUp={handleContainerPointerUp}
          className="relative mx-auto w-full max-w-[860px] touch-none select-none rounded-[28px] border border-white/[0.08] bg-[#17171a]"
          style={{ aspectRatio: `${aspect}` }}
        >
          {/* screen */}
          <div
            className="pointer-events-none absolute flex flex-col items-center justify-center gap-1.5 rounded-2xl bg-[#0d0d0f] text-center"
            style={{ left: `${INSET_X}%`, right: `${INSET_X}%`, top: `${INSET_Y}%`, bottom: `${INSET_Y}%` }}
          >
            <div className="font-mono-tabular text-5xl font-semibold leading-none tracking-tight text-zinc-100">{totalLeds}</div>
            <div className="text-sm text-zinc-400">LEDs around the screen</div>
            <div className="mt-2 max-w-[240px] text-xs leading-snug text-zinc-500">Click an edge to add · click an LED to remove</div>
          </div>

          {/* per-side labels */}
          {sides.map((side) => {
            const hot = hoverSide === side;
            const count = sideCountOf(layout, side);
            const style: React.CSSProperties =
              side === "top"
                ? { left: "50%", top: `${INSET_Y + 2.5}%`, transform: "translateX(-50%)" }
                : side === "bottom"
                  ? { left: "50%", bottom: `${INSET_Y + 2.5}%`, transform: "translateX(-50%)" }
                  : side === "left"
                    ? { left: `${INSET_X + 1.5}%`, top: "50%", transform: "translateY(-50%)" }
                    : { right: `${INSET_X + 1.5}%`, top: "50%", transform: "translateY(-50%)" };
            return (
              <span
                key={side}
                className={`pointer-events-none absolute z-10 whitespace-nowrap text-xs font-medium transition-colors ${hot ? "text-cyan-300" : "text-zinc-500"}`}
                style={style}
              >
                {SIDE_NAMES[side]} · {hot ? `${count} → ${count + 1}` : count}
              </span>
            );
          })}

          {/* click zones: add an LED */}
          {sides.map((side) => (
            <button
              key={side}
              type="button"
              aria-label={`${SIDE_NAMES[side]} edge, ${sideCountOf(layout, side)} LEDs. Press Enter to add one, Delete to remove one.`}
              onClick={() => handleZoneClick(side)}
              onKeyDown={(e) => handleZoneKeyDown(e, side)}
              onMouseEnter={() => setHoverSide(side)}
              onMouseLeave={() => setHoverSide((cur) => (cur === side ? null : cur))}
              onFocus={() => setHoverSide(side)}
              onBlur={() => setHoverSide((cur) => (cur === side ? null : cur))}
              className="absolute z-[1] cursor-cell rounded-2xl border-[1.5px] border-dashed border-transparent bg-transparent p-0 transition-colors hover:border-cyan-400/55 hover:bg-cyan-400/[0.08] focus-visible:border-cyan-400/55 focus-visible:bg-cyan-400/[0.08] focus-visible:outline-none"
              style={zoneGeo[side]}
            />
          ))}

          {/* LEDs */}
          {zones.map((zone) => {
            const side = zone.side as Side;
            const n = sideCountOf(layout, side);
            const idx = zone.position_on_side;
            const t = (idx + 0.5) / n;
            const { x, y } = ledPositionPct(side, t);
            const isLast = zone.led_index === totalLeds - 1;
            const isFlashing = flashing === zone.led_index;
            let { background, boxShadow } = ledGradientColor(zone.led_index, totalLeds);
            if (testIndex !== null) {
              const d = testIndex - zone.led_index;
              if (d === 0) {
                background = "#ecfeff";
                boxShadow = "0 0 16px 4px rgba(103,232,249,.9)";
              } else if (d > 0 && d <= 10) {
                background = `hsl(190 90% 60% / ${(1 - d / 11).toFixed(2)})`;
                boxShadow = "none";
              } else {
                background = "#2b3342";
                boxShadow = "none";
              }
            }
            if (isFlashing) {
              background = "#67e8f9";
              boxShadow = "0 0 16px 4px rgba(103,232,249,.9)";
            }
            return (
              <button
                key={`${side}-${idx}`}
                type="button"
                tabIndex={-1}
                aria-label={`LED ${zone.led_index} on ${side} side${calibrationOn ? ", click to flash" : ", click to remove"}`}
                onPointerDown={(e) => handleLedPointerDown(e, zone)}
                onMouseEnter={(e) => setHoverLed({ zone, x: e.clientX, y: e.clientY })}
                onMouseMove={(e) => setHoverLed({ zone, x: e.clientX, y: e.clientY })}
                onMouseLeave={() => setHoverLed(null)}
                className={`absolute z-[3] h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-0 p-0 transition-[left,top,transform,background-color,box-shadow] duration-200 ease-out ${
                  calibrationOn ? "cursor-crosshair hover:scale-[1.3] hover:!bg-cyan-300" : "cursor-pointer hover:scale-[1.3] hover:!bg-rose-400"
                } ${isLast ? "ring-2 ring-white/60 ring-offset-2 ring-offset-[#17171a]" : ""}`}
                style={{ left: `${x}%`, top: `${y}%`, background, boxShadow }}
              />
            );
          })}

          {/* start corner picker */}
          {(["tl", "tr", "br", "bl"] as CornerId[]).map((corner) => {
            const active = activeCorner === corner;
            const pos = CORNER_POS[corner];
            const rotation = layout.direction === "clockwise" ? CORNER_ROT_CW[corner] : CORNER_ROT_CCW[corner];
            return (
              <button
                key={corner}
                type="button"
                aria-label={active ? `Strip starts at the ${CORNER_TO_START[corner]} corner` : `Start strip at the ${CORNER_TO_START[corner]} corner`}
                aria-pressed={active}
                title={active ? "Strip starts here" : "Start strip here"}
                onClick={() => pickCorner(corner)}
                className="group absolute z-[4] flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center border-0 bg-transparent p-0"
                style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
              >
                {active ? (
                  <span className="flex h-[26px] w-[26px] items-center justify-center rounded-full bg-emerald-400 shadow-[0_0_0_4px_rgba(52,211,153,0.25)]">
                    <ChevronRight size={15} strokeWidth={3} className="text-emerald-950" style={{ transform: `rotate(${rotation}deg)`, transition: "transform .25s" }} />
                  </span>
                ) : (
                  <span className="h-3 w-3 rounded-full border-[1.5px] border-dashed border-zinc-500 transition-[width,height,border-color] group-hover:h-[22px] group-hover:w-[22px] group-hover:border-emerald-400" />
                )}
              </button>
            );
          })}

          {drag && didDragRef.current && <div className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan-300/70" style={{ left: `${drag.x}%`, top: `${drag.y}%` }} />}
        </div>

        {hoverLed && (
          <div
            className="pointer-events-none fixed z-50 rounded-lg border border-white/[0.12] bg-[#1c2029] px-2 py-1.5 text-xs font-medium whitespace-nowrap text-zinc-100 shadow-lg"
            style={{ left: hoverLed.x, top: hoverLed.y - 40 }}
          >
            LED {hoverLed.zone.led_index} · {calibrationOn ? "click to flash" : "click to remove"}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.06] pt-4">
          <div className="flex flex-wrap items-center gap-5 text-xs text-zinc-400">
            <span className="inline-flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
              Start of strip (LED 0)
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="h-1.5 w-14 rounded-full" style={{ background: "linear-gradient(90deg, hsl(190 85% 62%), hsl(270 85% 62%))" }} />
              Strip order
            </span>
            {!sumValid && <span className="text-rose-400">Fix side counts in Perimeter before previewing.</span>}
          </div>
          {message && <span className="text-xs text-zinc-400">{message}</span>}
        </div>

        <Card
          title="Calibration"
          description="Flash a single real LED to verify wiring"
          headerAction={
            <Badge tone={deviceConnected ? "good" : "bad"} dot>
              {deviceConnected ? "Device connected" : "Device offline — flash disabled"}
            </Badge>
          }
        >
          <div className="flex flex-wrap items-center gap-3">
            <Switch checked={calibrationOn} onChange={toggleCalibration} label="Calibration mode" />
            {calibrationOn && (
              <Button variant="danger" size="sm" icon={Square} onClick={() => toggleCalibration(false)}>
                Stop
              </Button>
            )}
          </div>
        </Card>

        <Card title="Auto-distribute" description="Proportional to the screen's side-length ratio">
          <div className="flex flex-wrap items-end gap-3">
            <Input label="Width" type="number" min={1} value={aspectW} onChange={(e) => setAspectW(Number(e.target.value))} className="w-20" />
            <Input label="Height" type="number" min={1} value={aspectH} onChange={(e) => setAspectH(Number(e.target.value))} className="w-20" />
            <Button variant="secondary" icon={Proportions} onClick={autoDistribute}>
              Auto-distribute
            </Button>
          </div>
        </Card>
      </div>
    </Card>
  );
}
