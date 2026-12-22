import "server-only";
import { logSecurityEvent } from "@/lib/security-logger";

export type JenisKejadianAudit =
  | "akses_ditolak"
  | "login_gagal"
  | "mutasi_item"
  | "perubahan_peran";

export interface DetailKejadianAudit {
  userId?: string;
  itemId?: number | string;
  rute?: string;
  [kunci: string]: string | number | boolean | null | undefined;
}

/**
 * Mencatat kejadian keamanan terstruktur (OWASP A09) untuk audit akses ditolak,
 * percobaan IDOR, atau perubahan sensitif tanpa menyimpan kredensial/cookie.
 */
export function catatKejadian(
  kejadian: JenisKejadianAudit,
  detail: DetailKejadianAudit
): void {
  const detailsBersih: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(detail)) {
    if (v !== undefined) {
      detailsBersih[k] = v;
    }
  }

  logSecurityEvent({
    event: `audit.${kejadian}`,
    severity: kejadian === "akses_ditolak" ? "HIGH" : "MEDIUM",
    outcome: kejadian === "akses_ditolak" ? "DENIED" : "SUCCESS",
    actor: detail.userId ?? "anonymous",
    ip: "server",
    resource: detail.rute ?? "unknown",
    riskId: kejadian === "akses_ditolak" ? "R02" : "R01",
    details: detailsBersih,
  });
}
