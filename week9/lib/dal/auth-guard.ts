import type { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  getSessionFromRequest,
  type SessionUser,
  type UserRole,
} from "@/lib/auth";
import {
  forbiddenProblem,
  notFoundProblem,
  unauthorizedProblem,
  type ProblemDetails,
} from "@/lib/api/problem-details";
import { logSecurityEvent } from "@/lib/security-logger";

export type AuthGuardFailure = {
  ok: false;
  status: 401 | 403 | 404;
  reason: string;
};

export type AuthGuardResult<T> = { ok: true; data: T } | AuthGuardFailure;

function resolveClientIp(request?: Request): string {
  return (
    request?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "server-dal"
  );
}

/**
 * Mengonversi kegagalan guard DAL menjadi respons RFC 9457 (`application/problem+json`)
 * tanpa membocorkan detail sensitif internal.
 */
export function guardToProblemResponse(
  failure: AuthGuardFailure,
  instance: string
): NextResponse<ProblemDetails> {
  if (failure.status === 401) {
    return unauthorizedProblem(instance, failure.reason);
  }
  if (failure.status === 403) {
    return forbiddenProblem(instance, failure.reason);
  }
  return notFoundProblem(instance, failure.reason);
}

/**
 * Data Access Layer (DAL) Guard — Memverifikasi sesi aktif di sisi server.
 * Digunakan bersama oleh Server Components, Server Actions, dan Route Handlers
 * sehingga proteksi tidak pernah hanya bergantung pada proxy/UI.
 */
export async function requireSession(
  resource: string,
  request?: Request
): Promise<AuthGuardResult<SessionUser>> {
  const session = await getSessionFromRequest(request);
  if (!session) {
    logSecurityEvent({
      event: "dal.auth.unauthenticated",
      severity: "MEDIUM",
      outcome: "DENIED",
      actor: "anonymous",
      ip: resolveClientIp(request),
      resource,
      riskId: "R01",
    });
    return {
      ok: false,
      status: 401,
      reason: "Autentikasi diperlukan untuk mengakses resource ini.",
    };
  }
  return { ok: true, data: session };
}

/**
 * Memastikan aktor yang login memiliki peran yang diizinkan (RBAC).
 */
export async function requireRole(
  allowedRoles: UserRole[],
  resource: string,
  request?: Request
): Promise<AuthGuardResult<SessionUser>> {
  const auth = await requireSession(resource, request);
  if (!auth.ok) return auth;

  if (!allowedRoles.includes(auth.data.role)) {
    logSecurityEvent({
      event: "dal.auth.forbidden_role",
      severity: "HIGH",
      outcome: "DENIED",
      actor: auth.data.email,
      role: auth.data.role,
      ip: resolveClientIp(request),
      resource,
      riskId: "R02",
      details: { requiredRoles: allowedRoles.join(",") },
    });
    return {
      ok: false,
      status: 403,
      reason: `Peran '${auth.data.role}' tidak memiliki izin untuk mengakses atau mengubah resource ini.`,
    };
  }

  return auth;
}

/**
 * Pemeriksaan kepemilikan Vault (Anti-IDOR) terpusat di Data Access Layer.
 * - OWNER: hanya boleh mengakses Vault dengan `vault.ownerId === session.userId`.
 * - RECIPIENT: hanya boleh membaca (read-only) Vault yang ditugaskan ke emailnya.
 */
export async function authorizeVaultAccess(
  vaultId: string,
  mode: "read" | "write",
  request?: Request
): Promise<AuthGuardResult<{ session: SessionUser; vaultId: string }>> {
  const resource = `vault:${vaultId}`;
  const auth =
    mode === "write"
      ? await requireRole(["OWNER"], resource, request)
      : await requireSession(resource, request);
  if (!auth.ok) return auth;

  const vault = await prisma.vault.findUnique({
    where: { id: vaultId },
    select: {
      id: true,
      ownerId: true,
      recipient: { select: { email: true } },
    },
  });

  if (!vault) {
    logSecurityEvent({
      event: "api.vault.not_found",
      severity: "LOW",
      outcome: "FAILURE",
      actor: auth.data.email,
      role: auth.data.role,
      ip: resolveClientIp(request),
      resource,
      riskId: "R02",
      details: { vaultId },
    });
    return {
      ok: false,
      status: 404,
      reason: `Vault dengan ID '${vaultId}' tidak ditemukan.`,
    };
  }

  const isOwner =
    auth.data.role === "OWNER" && vault.ownerId === auth.data.userId;
  const isAssignedRecipient =
    mode === "read" &&
    auth.data.role === "RECIPIENT" &&
    vault.recipient?.email.toLowerCase() === auth.data.email.toLowerCase();

  if (!isOwner && !isAssignedRecipient) {
    logSecurityEvent({
      event: "vault.access.denied",
      severity: "HIGH",
      outcome: "DENIED",
      actor: auth.data.email,
      role: auth.data.role,
      ip: resolveClientIp(request),
      resource,
      riskId: "R02",
      details: { mode, reason: "anti_idor_ownership_mismatch" },
    });
    return {
      ok: false,
      status: 403,
      reason:
        "Anda tidak memiliki izin untuk mengakses atau mengubah Vault milik pengguna lain.",
    };
  }

  return { ok: true, data: { session: auth.data, vaultId: vault.id } };
}
