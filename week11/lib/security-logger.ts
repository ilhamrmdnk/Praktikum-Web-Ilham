import fs from "node:fs";
import path from "node:path";

export type SecuritySeverity = "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type SecurityOutcome = "SUCCESS" | "FAILURE" | "DENIED";

export interface SecurityLogEntry {
  timestamp: string; // RFC 3339 / ISO-8601 UTC synchronized via NTP
  source: "lastkey-app" | "nginx-proxy" | "postgres-db" | "host-ufw";
  event: string;
  severity: SecuritySeverity;
  outcome: SecurityOutcome;
  actor: string;
  role?: string;
  ip: string;
  resource?: string;
  riskId?: "R01" | "R02" | "R03" | "R04" | "R05";
  details?: Record<string, string | number | boolean | null>;
}

const REDACTED_KEYS = new Set([
  "password",
  "passwordhash",
  "secret",
  "token",
  "key",
  "authorization",
  "cookie",
  "passphrase",
  "database_url",
]);

function sanitizeDetails(
  details?: Record<string, string | number | boolean | null>
): Record<string, string | number | boolean | null> | undefined {
  if (!details) return undefined;
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(details)) {
    const lower = k.toLowerCase();
    if (
      REDACTED_KEYS.has(lower) ||
      lower.includes("secret") ||
      lower.includes("password") ||
      lower.includes("token") ||
      lower.includes("key")
    ) {
      clean[k] = "[REDACTED]";
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

/**
 * Mencatat event keamanan dalam format JSON terstruktur dengan timestamp UTC
 * untuk dikumpulkan secara terpusat oleh Docker json-file / Fluent Bit / rsyslog.
 */
export function logSecurityEvent(
  input: Omit<SecurityLogEntry, "timestamp" | "source"> & {
    timestamp?: string;
    source?: SecurityLogEntry["source"];
  }
): SecurityLogEntry {
  const entry: SecurityLogEntry = {
    timestamp: input.timestamp ?? new Date().toISOString(),
    source: input.source ?? "lastkey-app",
    event: input.event,
    severity: input.severity,
    outcome: input.outcome,
    actor: input.actor || "anonymous",
    ...(input.role ? { role: input.role } : {}),
    ip: input.ip || "127.0.0.1",
    ...(input.resource ? { resource: input.resource } : {}),
    ...(input.riskId ? { riskId: input.riskId } : {}),
    ...(input.details ? { details: sanitizeDetails(input.details) } : {}),
  };

  const line = JSON.stringify(entry);

  // Kirim ke stdout agar otomatis terkumpul oleh Docker logging driver / Fluent Bit
  if (process.env.LASTKEY_SILENCE_SECURITY_STDOUT !== "1") {
    console.info(line);
  }

  // Opsional: tulis ke berkas JSONL terpusat jika path diset dan filesystem writable
  const logFilePath = process.env.LASTKEY_SECURITY_LOG_FILE?.trim();
  if (logFilePath) {
    try {
      const dir = path.dirname(logFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.appendFileSync(logFilePath, `${line}\n`, "utf8");
    } catch {
      // Abaikan jika dijalankan di container read_only tanpa volume log lokal
    }
  }

  return entry;
}
