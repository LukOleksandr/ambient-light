import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { Activity, Gauge, LayoutGrid, Sliders, Wifi, Zap } from "lucide-react";
import { api } from "../api/client";
import { usePolling } from "../hooks/usePolling";

const NAV_ITEMS = [
  { to: "/", label: "Dashboard", icon: Gauge },
  { to: "/ambient", label: "Ambient Settings", icon: Sliders },
  { to: "/layout", label: "LED Layout", icon: LayoutGrid },
  { to: "/manual", label: "Manual Control", icon: Zap },
  { to: "/connection", label: "Connection", icon: Wifi },
  { to: "/diagnostics", label: "Diagnostics", icon: Activity },
];

export function Layout({ children }: { children: ReactNode }) {
  const { data: status } = usePolling(api.getStatus, 4000);
  const deviceState = status?.device.state ?? "connecting";
  const deviceTone = deviceState === "connected" ? "bg-emerald-400" : deviceState === "connecting" ? "bg-amber-400" : "bg-rose-400";

  return (
    <div className="flex h-screen overflow-hidden bg-[#09090b] text-zinc-100">
      <aside className="flex h-full w-60 shrink-0 flex-col overflow-y-auto border-r border-white/[0.07] bg-[#0b0b0d] px-3 py-5">
        <div className="mb-6 flex items-center gap-2.5 px-3">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-400 to-violet-500 shadow-[0_0_16px_-2px_rgba(34,211,238,0.6)]">
            <Zap size={14} className="text-zinc-950" strokeWidth={2.5} />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-semibold tracking-tight text-zinc-50">Ambient Light</div>
            <div className="text-[11px] text-zinc-500">ESP32 · WLED</div>
          </div>
        </div>

        <nav className="flex flex-col gap-0.5">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              className={({ isActive }) =>
                `group relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors duration-150 ${
                  isActive ? "bg-white/[0.07] text-zinc-50" : "text-zinc-500 hover:bg-white/[0.04] hover:text-zinc-200"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && <span className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-cyan-400" />}
                  <item.icon size={16} strokeWidth={2} className={isActive ? "text-cyan-400" : "text-zinc-500"} />
                  {item.label}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto flex items-center gap-2 rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2.5">
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${deviceTone}`} />
          <div className="min-w-0 leading-tight">
            <div className="truncate text-xs font-medium text-zinc-300 capitalize">{deviceState}</div>
            <div className="truncate text-[11px] text-zinc-600">{status?.engine.mode ?? "stopped"} mode</div>
          </div>
        </div>
      </aside>
      <main className="flex-1 overflow-y-auto px-10 py-8">
        <div className="mx-auto max-w-[1800px]">{children}</div>
      </main>
    </div>
  );
}
