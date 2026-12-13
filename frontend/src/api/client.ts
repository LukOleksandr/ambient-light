const API_BASE = "http://127.0.0.1:8000";
export const WS_URL = "ws://127.0.0.1:8000/ws";

export interface LedLayoutSettings {
  total_leds: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
  start_position: string;
  direction: string;
  index_offset: number;
  sides_enabled: Record<string, boolean>;
}

export interface CaptureSettings {
  monitor_index: number;
  target_fps: number;
  zone_algorithm: "average" | "median" | "weighted_average" | "dominant";
  saturation: number;
  brightness: number;
  gamma: number;
  black_bar_detection: boolean;
  edge_depth_fraction: number;
}

/** Temporal smoothing of the ambient animation - a port of Hyperion.ng's
 * LinearColorSmoothing (see backend/app/color_smoothing.py). Runs on its
 * own clock (update_frequency_hz), decoupled from the capture rate: this
 * is what actually animates the LEDs between captured frames.
 */
export interface SmoothingSettings {
  enabled: boolean;
  type: "linear" | "decay";
  time_ms: number;
  update_frequency_hz: number;
  decay: number;
  dithering: boolean;
  interpolation_rate_hz: number;
  output_delay: number;
}

export interface NetworkSettings {
  esp32_ip: string;
  ddp_port: number;
  wled_http_port: number;
  connect_timeout_s: number;
  send_timeout_s: number;
}

export interface PowerSettings {
  supply_voltage: number;
  supply_max_amps: number;
  wled_current_limit_ma: number;
  max_amps_per_led: number;
}

export interface AllSettings {
  led_layout: LedLayoutSettings;
  capture: CaptureSettings;
  smoothing: SmoothingSettings;
  network: NetworkSettings;
  power: PowerSettings;
  mode: string;
}

export interface StatusResponse {
  engine: {
    mode: string;
    running: boolean;
    last_error: string | null;
    led_count: number;
  };
  device: {
    state: string;
    checked: boolean;
    last_error: string | null;
    consecutive_failures: number;
    info: { name: string; version: string; led_count: number; uptime_s: number; live: boolean } | null;
  };
  diagnostics: {
    fps: number;
    avg_total_ms: number;
    ddp_success_rate: number;
    sample_count: number;
  };
}

export interface ZonePreview {
  side: string;
  position_on_side: number;
  led_index: number;
}

export interface PowerCheck {
  led_count: number;
  estimated_max_current_ma: number;
  supply_max_ma: number;
  wled_current_limit_ma: number;
  within_supply_limit: boolean;
}

export interface FlashLedResponse {
  status: string;
  sent: boolean;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${res.status} ${res.statusText}: ${text}`);
  }
  const contentType = res.headers.get("content-type") ?? "";
  return (contentType.includes("application/json") ? res.json() : res.text()) as Promise<T>;
}

export const api = {
  getStatus: () => request<StatusResponse>("/api/status"),
  getSettings: () => request<AllSettings>("/api/settings"),

  startEngine: (mode: string) =>
    request<{ status: string }>("/api/engine/start", { method: "POST", body: JSON.stringify({ mode }) }),
  stopEngine: () => request<{ status: string }>("/api/engine/stop", { method: "POST" }),

  updateCaptureSettings: (patch: Partial<CaptureSettings>) =>
    request<AllSettings>("/api/settings/capture", { method: "POST", body: JSON.stringify(patch) }),

  updateSmoothingSettings: (patch: Partial<SmoothingSettings>) =>
    request<AllSettings>("/api/settings/smoothing", { method: "POST", body: JSON.stringify(patch) }),

  updateLedLayout: (patch: Partial<LedLayoutSettings>) =>
    request<AllSettings>("/api/settings/led-layout", { method: "POST", body: JSON.stringify(patch) }),

  previewLedLayout: () => request<{ total_leds: number; zones: ZonePreview[] }>("/api/led-layout/preview"),

  autoDistributeLedLayout: (aspectRatio: number) =>
    request<Record<string, number>>("/api/led-layout/auto-distribute", {
      method: "POST",
      body: JSON.stringify({ aspect_ratio: aspectRatio }),
    }),

  startCalibration: () => request<{ status: string; mode: string }>("/api/calibration/start", { method: "POST" }),

  stopCalibration: () => request<{ status: string }>("/api/calibration/stop", { method: "POST" }),

  flashLed: (ledIndex: number) =>
    request<FlashLedResponse>("/api/calibration/flash", {
      method: "POST",
      body: JSON.stringify({ led_index: ledIndex }),
    }),

  updateNetworkSettings: (patch: Partial<NetworkSettings>) =>
    request<AllSettings>("/api/settings/network", { method: "POST", body: JSON.stringify(patch) }),

  checkConnection: () => request<{ state: string; last_error: string | null }>("/api/connection/check"),

  setManualColor: (r: number, g: number, b: number, brightness: number) =>
    request<{ status: string }>("/api/manual/color", {
      method: "POST",
      body: JSON.stringify({ r, g, b, brightness }),
    }),

  setManualPower: (on: boolean) =>
    request<{ status: string }>("/api/manual/power", { method: "POST", body: JSON.stringify({ on }) }),

  setManualEffect: (effect_id: number, speed?: number, intensity?: number) =>
    request<{ status: string }>("/api/manual/effect", {
      method: "POST",
      body: JSON.stringify({ effect_id, speed, intensity }),
    }),

  savePreset: (slot: number, name?: string) =>
    request<{ status: string }>("/api/manual/preset/save", { method: "POST", body: JSON.stringify({ slot, name }) }),

  loadPreset: (slot: number) =>
    request<{ status: string }>("/api/manual/preset/load", { method: "POST", body: JSON.stringify({ slot }) }),

  getDiagnosticsSummary: () => request<StatusResponse["diagnostics"]>("/api/diagnostics/summary"),
  exportDiagnosticsCsv: () => request<string>("/api/diagnostics/export"),
  clearDiagnostics: () => request<{ status: string }>("/api/diagnostics/clear", { method: "POST" }),

  getPowerCheck: () => request<PowerCheck>("/api/power/check"),
};
