import type { CSSProperties, ElementType, InputHTMLAttributes, ReactNode } from "react";
import { useCallback, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as RadixSlider from "@radix-ui/react-slider";
import { Check, ChevronDown } from "lucide-react";
import { useFloatingPanel } from "../hooks/useFloatingPanel";

type Tone = "default" | "good" | "bad" | "warn" | "accent";

const TONE_TEXT: Record<Tone, string> = {
  default: "text-zinc-100",
  good: "text-emerald-400",
  bad: "text-rose-400",
  warn: "text-amber-400",
  accent: "text-cyan-400",
};

const TONE_BADGE: Record<Tone, string> = {
  default: "bg-white/[0.06] text-zinc-300 ring-1 ring-inset ring-white/10",
  good: "bg-emerald-500/10 text-emerald-400 ring-1 ring-inset ring-emerald-500/20",
  bad: "bg-rose-500/10 text-rose-400 ring-1 ring-inset ring-rose-500/20",
  warn: "bg-amber-500/10 text-amber-400 ring-1 ring-inset ring-amber-500/20",
  accent: "bg-cyan-500/10 text-cyan-400 ring-1 ring-inset ring-cyan-500/20",
};

const TONE_DOT: Record<Tone, string> = {
  default: "bg-zinc-400",
  good: "bg-emerald-400",
  bad: "bg-rose-400",
  warn: "bg-amber-400",
  accent: "bg-cyan-400",
};

// ---------------------------------------------------------------------------
// Layout primitives
// ---------------------------------------------------------------------------

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-zinc-50">{title}</h1>
        {description && <p className="mt-1 text-sm text-zinc-500">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({
  title,
  description,
  icon: Icon,
  headerAction,
  children,
  className = "",
  padded = true,
  style,
}: {
  title?: string;
  description?: string;
  icon?: ElementType;
  headerAction?: ReactNode;
  children: ReactNode;
  className?: string;
  padded?: boolean;
  style?: CSSProperties;
}) {
  return (
    <div
      style={style}
      className={`rounded-2xl border border-white/[0.07] bg-[#111113] shadow-[0_1px_0_0_rgba(255,255,255,0.03)_inset] ${
        padded ? "p-6" : ""
      } ${className}`}
    >
      {(title || headerAction) && (
        <div className="mb-5 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            {Icon && (
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.05] text-cyan-400">
                <Icon size={16} strokeWidth={2} />
              </div>
            )}
            <div>
              {title && <h2 className="text-sm font-semibold text-zinc-100">{title}</h2>}
              {description && <p className="mt-0.5 text-xs text-zinc-500">{description}</p>}
            </div>
          </div>
          {headerAction}
        </div>
      )}
      {children}
    </div>
  );
}

export function Section({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`flex flex-col gap-6 ${className}`}>{children}</div>;
}

// ---------------------------------------------------------------------------
// Status / feedback
// ---------------------------------------------------------------------------

export function StatTile({
  label,
  value,
  unit,
  tone = "default",
  icon: Icon,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  tone?: Tone;
  icon?: ElementType;
}) {
  return (
    <div className="rounded-2xl border border-white/[0.07] bg-[#111113] p-5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wide text-zinc-500">{label}</span>
        {Icon && <Icon size={14} className="text-zinc-600" strokeWidth={2} />}
      </div>
      <div className="mt-2.5 flex items-baseline gap-1.5">
        <span className={`font-mono-tabular text-[28px] font-semibold leading-none tracking-tight ${TONE_TEXT[tone]}`}>
          {value}
        </span>
        {unit && <span className="text-xs text-zinc-500">{unit}</span>}
      </div>
    </div>
  );
}

export function Badge({ children, tone = "default", dot = false }: { children: ReactNode; tone?: Tone; dot?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${TONE_BADGE[tone]}`}>
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${TONE_DOT[tone]}`} />}
      {children}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export function Button({
  children,
  onClick,
  variant = "primary",
  size = "md",
  disabled,
  icon: Icon,
  active = false,
  className = "",
}: {
  children?: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
  disabled?: boolean;
  icon?: ElementType;
  active?: boolean;
  className?: string;
}) {
  const variantClass = {
    primary: "bg-cyan-500 text-zinc-950 hover:bg-cyan-400 shadow-[0_0_0_1px_rgba(34,211,238,0.4),0_4px_12px_-2px_rgba(34,211,238,0.35)]",
    secondary: active
      ? "bg-white/[0.09] text-zinc-50 ring-1 ring-inset ring-white/15"
      : "bg-white/[0.04] text-zinc-300 ring-1 ring-inset ring-white/10 hover:bg-white/[0.08] hover:text-zinc-100",
    ghost: "bg-transparent text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100",
    danger: "bg-rose-500/90 text-white hover:bg-rose-500",
  }[variant];
  const sizeClass = size === "sm" ? "px-3 py-1.5 text-xs" : "px-4 py-2 text-sm";

  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center gap-2 rounded-lg font-medium transition-all duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-35 ${variantClass} ${sizeClass} ${className}`}
    >
      {Icon && <Icon size={size === "sm" ? 13 : 15} strokeWidth={2.25} />}
      {children}
    </button>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2.5 select-none">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors duration-150 ${
          checked ? "bg-cyan-500" : "bg-white/15"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-zinc-950 transition-transform duration-150 ${
            checked ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </button>
      {label && <span className="text-sm text-zinc-300">{label}</span>}
    </label>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 0.01,
  onChange,
  format,
  description,
  lo,
  hi,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
  description?: string;
  lo?: string;
  hi?: string;
}) {
  return (
    <div>
      <label className="mb-1 flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-zinc-200">{label}</span>
        <span className="font-mono-tabular shrink-0 rounded-full bg-cyan-500/10 px-2.5 py-0.5 text-xs font-semibold text-cyan-300">
          {format ? format(value) : value}
        </span>
      </label>
      {description && <p className="mb-3 text-xs leading-relaxed text-zinc-500">{description}</p>}
      <RadixSlider.Root
        className="relative flex h-6 w-full touch-none items-center select-none"
        min={min}
        max={max}
        step={step}
        value={[value]}
        onValueChange={([v]) => onChange(v)}
      >
        <RadixSlider.Track className="relative h-1.5 w-full grow rounded-full bg-white/10">
          <RadixSlider.Range className="absolute h-full rounded-full bg-cyan-500" />
        </RadixSlider.Track>
        <RadixSlider.Thumb className="block h-4 w-4 rounded-full bg-white shadow-[0_0_0_4px_rgba(34,211,238,0.35),0_2px_6px_rgba(0,0,0,0.45)] outline-none transition-shadow focus-visible:shadow-[0_0_0_4px_rgba(34,211,238,0.55),0_2px_6px_rgba(0,0,0,0.45)]" />
      </RadixSlider.Root>
      {(lo || hi) && (
        <div className="mt-1.5 flex justify-between text-[11px] text-zinc-500">
          <span>{lo}</span>
          <span>{hi}</span>
        </div>
      )}
    </div>
  );
}

export function Input({
  label,
  className = "",
  type,
  ...props
}: { label?: string; className?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      {label && <span className="text-zinc-400">{label}</span>}
      <input
        {...props}
        type={type}
        className={`rounded-lg border border-white/10 bg-[#0d0d0f] px-3 py-2 text-sm text-zinc-100 outline-none transition-colors placeholder:text-zinc-600 focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/30 disabled:opacity-40 ${
          type === "number" ? "[appearance:textfield] [&::-webkit-inner-spin-button]:m-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:m-0 [&::-webkit-outer-spin-button]:appearance-none" : ""
        } ${className}`}
      />
    </label>
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

/** A custom-styled single-select dropdown (floating panel, keyboard nav,
 * outside-click dismiss) replacing the native <select> so its open panel
 * can be themed consistently with the rest of the dark UI, which a native
 * select's browser-drawn popup cannot be.
 */
export function Select({
  label,
  value,
  options,
  onChange,
}: {
  label?: string;
  value: string;
  options: SelectOption[];
  onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const triggerId = useId();
  const listId = `${triggerId}-list`;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const selectedIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const selected = options[selectedIndex];

  const close = useCallback(() => setOpen(false), []);
  const position = useFloatingPanel({ open, anchorRef: triggerRef, panelRef, containerRef, onDismiss: close });

  function openPanel() {
    setActiveIndex(selectedIndex);
    setOpen(true);
  }

  function commit(index: number) {
    const option = options[index];
    if (option) onChange(option.value);
    setOpen(false);
    triggerRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openPanel();
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(options.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      commit(activeIndex);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }
  }

  return (
    <div ref={containerRef} className="flex flex-col gap-1.5 text-sm">
      {label && <span className="text-zinc-400">{label}</span>}
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => (open ? setOpen(false) : openPanel())}
        onKeyDown={handleKeyDown}
        className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0d0d0f] px-3 py-2 text-left text-sm text-zinc-100 outline-none transition-colors focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/30"
      >
        <span className="truncate">{selected?.label ?? ""}</span>
        <ChevronDown size={15} className={`shrink-0 text-zinc-500 transition-transform duration-150 ${open ? "rotate-180" : ""}`} />
      </button>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            style={{ position: "fixed", top: position.top, left: position.left, width: position.width, maxHeight: position.maxHeight }}
            className="z-50 overflow-y-auto rounded-xl border border-white/10 bg-[#111113] p-1 shadow-[0_12px_32px_-8px_rgba(0,0,0,0.6)]"
          >
            <ul id={listId} role="listbox" className="flex flex-col gap-1">
              {options.map((option, index) => {
                const isSelected = option.value === value;
                const isActive = index === activeIndex;
                return (
                  <li key={option.value} role="presentation">
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => commit(index)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                        isSelected ? "bg-cyan-500/10 text-cyan-300" : isActive ? "bg-white/[0.06] text-zinc-100" : "text-zinc-300"
                      }`}
                    >
                      <span className="truncate">{option.label}</span>
                      {isSelected && <Check size={14} className="shrink-0 text-cyan-400" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>,
          document.body,
        )}
    </div>
  );
}

export function SegmentedOption({
  icon: Icon,
  label,
  description,
  active,
  onClick,
  disabled = false,
  tag,
}: {
  icon?: ElementType;
  label: string;
  description?: string;
  active: boolean;
  onClick: () => void;
  disabled?: boolean;
  tag?: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex flex-1 flex-col items-start gap-1 rounded-xl border px-4 py-3 text-left transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-55 ${
        active
          ? "border-cyan-500/40 bg-cyan-500/[0.08] shadow-[0_0_0_1px_rgba(34,211,238,0.15)]"
          : "border-white/[0.07] bg-white/[0.02] hover:border-white/15 hover:bg-white/[0.04] disabled:hover:border-white/[0.07] disabled:hover:bg-white/[0.02]"
      }`}
    >
      <div className="flex items-center gap-2">
        {Icon && <Icon size={15} className={active ? "text-cyan-400" : "text-zinc-500"} strokeWidth={2} />}
        <span className={`text-sm font-medium ${active ? "text-cyan-300" : "text-zinc-300"}`}>{label}</span>
      </div>
      {description && <span className="text-xs leading-snug text-zinc-500">{description}</span>}
      {tag}
    </button>
  );
}
