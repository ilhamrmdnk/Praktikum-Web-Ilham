import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSignedVaultReleaseBundle } from "@/lib/vault-release";
import {
  authorizeVaultAccess,
  guardToProblemResponse,
} from "@/lib/dal/auth-guard";
import {
  createProblemResponse,
  internalServerProblem,
  notFoundProblem,
  parseJsonBody,
  parseVaultIdParam,
  validationProblem,
} from "@/lib/api/problem-details";

const releaseRequestSchema = z.object({
  recipientPublicKeyPem: z
    .string({ error: "recipientPublicKeyPem wajib berupa string PEM." })
    .trim()
    .min(64, "Format kunci publik X25519 PEM terlalu pendek.")
    .refine(
      (v) => v.includes("-----BEGIN PUBLIC KEY-----") && v.includes("-----END PUBLIC KEY-----"),
      { message: "recipientPublicKeyPem harus berupa kunci publik X25519 berformat SPKI PEM." }
    ),
});

interface RouteContext {
  params: Promise<{
    id: string;
  }>;
}

/**
 * POST /api/v1/vaults/[id]/release-package
 * Menghasilkan Signed & Asymmetrically Wrapped Vault Release Bundle (Ed25519 + X25519 + AES-256-GCM)
 * untuk Emergency Recipient dari kompartemen Vault terkait.
 */
export async function POST(request: NextRequest, context: RouteContext) {
  const instance = request.nextUrl.pathname;

  const idResult = await parseVaultIdParam(context.params, instance);
  if (!idResult.ok) {
    return idResult.response;
  }
  const vaultId = idResult.id;

  const access = await authorizeVaultAccess(vaultId, "write", request);
  if (!access.ok) {
    return guardToProblemResponse(access, instance);
  }

  const bodyResult = await parseJsonBody(request, instance);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const parsed = releaseRequestSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return validationProblem(parsed.error, instance);
  }

  try {
    const bundle = await createSignedVaultReleaseBundle({
      vaultId,
      recipientPublicKeyPem: parsed.data.recipientPublicKeyPem,
    });

    if (!bundle) {
      return notFoundProblem(
        instance,
        `Vault dengan ID '${vaultId}' tidak ditemukan.`
      );
    }

    return NextResponse.json({ data: bundle }, { status: 200 });
  } catch (error) {
      if (error instanceof Error && error.message.includes("REVOKED")) {
        return createProblemResponse({
          type: "https://lastkey.local/problems/revoked-key",
          title: "Compromised or Revoked Cryptographic Key",
          status: 422,
          detail:
            "Kunci kriptografi yang digunakan telah dicabut (REVOKED) akibat kompromi dan ditolak secara fail-closed.",
          instance,
        });
      }
      if (
      error instanceof Error &&
      (error.message.includes("Expected X25519") ||
        error.message.includes("DECODER") ||
        error.message.includes("asymmetric") ||
        error.message.includes("PEM"))
    ) {
      return createProblemResponse({
        type: "https://lastkey.local/problems/validation-error",
        title: "Unprocessable Content",
        status: 422,
        detail: "Kunci publik yang dikirim bukan kunci X25519 SPKI PEM yang valid.",
        instance,
      });
    }
    console.error(`[API POST /api/v1/vaults/${vaultId}/release-package] Error:`, error);
    return internalServerProblem(
      instance,
      "Gagal membentuk paket pelepasan kriptografi Vault."
    );
  }
}
