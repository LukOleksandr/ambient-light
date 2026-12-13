import type { ReactNode } from "react";
import type { ZonePreview } from "../api/client";
import type { Side } from "../lib/ledMapping";
import { computeAspect, ledGradientColor, ledPosition, sideCounts } from "../lib/ledDiagramGeometry";

interface Props {
  zones: ZonePreview[];
  /** Per-LED color override (e.g. real live colors). Falls back to the
   * same strip-order gradient the LED Layout editor uses when a LED has
   * no live color yet. */
  colorForLed?: (ledIndex: number) => { background: string; boxShadow: string } | undefined;
  centerContent?: ReactNode;
}

/** Read-only rendering of the LED strip around the screen - the same
 * frame, proportions and LED styling as the interactive LED Layout
 * editor (see lib/ledDiagramGeometry.ts), without any of its editing
 * interactions. Used for the Dashboard's live preview.
 */
export function LedDiagram({ zones, colorForLed, centerContent }: Props) {
  const counts = sideCounts(zones);
  const totalLeds = zones.length;
  const aspect = computeAspect(counts);

  return (
    <div
      className="relative mx-auto w-full max-w-[860px] rounded-[28px] border border-white/[0.08] bg-[#17171a]"
      style={{ aspectRatio: `${aspect}` }}
    >
      {centerContent && (
        <div
          className="pointer-events-none absolute flex flex-col items-center justify-center gap-1.5 rounded-2xl bg-[#0d0d0f] px-4 text-center"
          style={{ left: "9%", right: "9%", top: "13%", bottom: "13%" }}
        >
          {centerContent}
        </div>
      )}

      {zones.map((zone) => {
        const side = zone.side as Side;
        const n = counts[side] || 1;
        const t = (zone.position_on_side + 0.5) / n;
        const { x, y } = ledPosition(side, t);
        const isLast = zone.led_index === totalLeds - 1;
        const { background, boxShadow } = colorForLed?.(zone.led_index) ?? ledGradientColor(zone.led_index, totalLeds);
        return (
          <span
            key={`${side}-${zone.position_on_side}`}
            className={`absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full transition-[background-color,box-shadow] duration-300 ${
              isLast ? "ring-2 ring-white/60 ring-offset-2 ring-offset-[#17171a]" : ""
            }`}
            style={{ left: `${x}%`, top: `${y}%`, background, boxShadow }}
            title={`${side} #${zone.position_on_side} -> LED ${zone.led_index}`}
          />
        );
      })}
    </div>
  );
}
