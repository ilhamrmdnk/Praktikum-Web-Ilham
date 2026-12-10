export interface ExternalTimeSyncResult {
  utcTime: string;
  localServerUtc: string;
  source: "timeapi.io" | "local-ntp-fallback";
  degraded: boolean;
  fallbackUsed: boolean;
  fallbackReason: string | null;
  driftMs: number;
  latencyMs: number;
}

export interface FetchExternalTimeOptions {
  timeoutMs?: number;
  endpointUrl?: string;
}

const DEFAULT_TIME_ORACLE_URL =
  "https://timeapi.io/api/time/current/zone?timeZone=UTC";
const DEFAULT_TIMEOUT_MS = 2500;

/**
 * Mengambil waktu UTC tepercaya dari layanan eksternal TimeAPI.io dengan
 * timeout tegas (AbortController) dan automatic fallback ke jam UTC lokal server
 * (tersinkronisasi NTP) apabila terjadi timeout, error HTTP 5xx/4xx, atau kegagalan jaringan.
 */
export async function fetchTrustedUtcTime(
  options: FetchExternalTimeOptions = {}
): Promise<ExternalTimeSyncResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const endpointUrl = options.endpointUrl ?? DEFAULT_TIME_ORACLE_URL;

  const startMs = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(endpointUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
      cache: "no-store",
    });

    const latencyMs = Date.now() - startMs;
    const localNow = new Date();

    if (!response.ok) {
      return {
        utcTime: localNow.toISOString(),
        localServerUtc: localNow.toISOString(),
        source: "local-ntp-fallback",
        degraded: true,
        fallbackUsed: true,
        fallbackReason: `upstream_http_${response.status}`,
        driftMs: 0,
        latencyMs,
      };
    }

    const body = (await response.json()) as { dateTime?: string };
    if (!body?.dateTime || typeof body.dateTime !== "string") {
      return {
        utcTime: localNow.toISOString(),
        localServerUtc: localNow.toISOString(),
        source: "local-ntp-fallback",
        degraded: true,
        fallbackUsed: true,
        fallbackReason: "invalid_upstream_payload",
        driftMs: 0,
        latencyMs,
      };
    }

    const normalizedUtc = body.dateTime.endsWith("Z")
      ? body.dateTime
      : `${body.dateTime}Z`;
    const externalDate = new Date(normalizedUtc);

    if (Number.isNaN(externalDate.getTime())) {
      return {
        utcTime: localNow.toISOString(),
        localServerUtc: localNow.toISOString(),
        source: "local-ntp-fallback",
        degraded: true,
        fallbackUsed: true,
        fallbackReason: "unparseable_upstream_datetime",
        driftMs: 0,
        latencyMs,
      };
    }

    const driftMs = externalDate.getTime() - localNow.getTime();

    return {
      utcTime: externalDate.toISOString(),
      localServerUtc: localNow.toISOString(),
      source: "timeapi.io",
      degraded: false,
      fallbackUsed: false,
      fallbackReason: null,
      driftMs,
      latencyMs,
    };
  } catch (error) {
    const latencyMs = Date.now() - startMs;
    const localNow = new Date();
    const isTimeout =
      error instanceof Error &&
      (error.name === "AbortError" || error.message.toLowerCase().includes("abort"));

    return {
      utcTime: localNow.toISOString(),
      localServerUtc: localNow.toISOString(),
      source: "local-ntp-fallback",
      degraded: true,
      fallbackUsed: true,
      fallbackReason: isTimeout ? "timeout" : "network_error",
      driftMs: 0,
      latencyMs,
    };
  } finally {
    clearTimeout(timer);
  }
}
