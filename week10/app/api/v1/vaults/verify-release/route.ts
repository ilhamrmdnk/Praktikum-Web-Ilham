import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  verifyAndOpenReleaseBundle,
  type SignedVaultReleaseBundle,
} from "@/lib/vault-release";
import {
  createProblemResponse,
  parseJsonBody,
  validationProblem,
} from "@/lib/api/problem-details";
import { logSecurityEvent } from "@/lib/security-logger";

const verifyReleaseSchema = z.object({
  bundle: z.object({
    envelope: z.object({
      version: z.literal("lastkey-release-v1"),
      vaultId: z.string().min(1),
      recipientId: z.string().min(1),
      recipientEmail: z.string().email(),
      recipientKeyId: z.string().min(8),
      signerKeyId: z.string().min(8),
      issuedAt: z.string().min(1),
      wrappedKey: z.object({
        algorithm: z.literal("X25519-HKDF-SHA256-AES256GCM"),
        ephemeralPublicKeyPem: z.string().min(32),
        saltBase64: z.string().min(16),
        wrappedDekPayload: z.string().min(16),
      }),
      encryptedPayload: z.string().min(16),
    }),
    signatureAlgorithm: z.literal("Ed25519"),
    signatureBase64: z.string().min(16),
    signerPublicKeyPem: z.string().min(32),
  }),
  trustedSignerPublicKeyPem: z.string().min(32),
  recipientPrivateKeyPem: z.string().min(32),
  expectedVaultId: z.string().min(1).optional(),
});

/**
 * POST /api/v1/vaults/verify-release
 * Memverifikasi keaslian tanda tangan digital Ed25519, status pencabutan kunci (`kid`),
 * serta membuka DEK X25519 + payload AES-256-GCM secara fail-closed.
 */
export async function POST(request: NextRequest) {
  const instance = request.nextUrl.pathname;

  const bodyResult = await parseJsonBody(request, instance);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const parsed = verifyReleaseSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return validationProblem(parsed.error, instance);
  }

  try {
    const opened = verifyAndOpenReleaseBundle({
      bundle: parsed.data.bundle as SignedVaultReleaseBundle,
      trustedSignerPublicKeyPem: parsed.data.trustedSignerPublicKeyPem,
      recipientPrivateKeyPem: parsed.data.recipientPrivateKeyPem,
      expectedVaultId: parsed.data.expectedVaultId,
    });

    logSecurityEvent({
      event: "vault.release.verified_opened",
      severity: "INFO",
      outcome: "SUCCESS",
      actor: opened.recipient.email,
      role: "RECIPIENT",
      ip: "api-v1",
      resource: `vault:${opened.vaultId}`,
      riskId: "R02",
      details: {
        signerKeyId: parsed.data.bundle.envelope.signerKeyId,
        recipientKeyId: parsed.data.bundle.envelope.recipientKeyId,
      },
    });

    return NextResponse.json(
      {
        data: {
          verified: true,
          signerKeyId: parsed.data.bundle.envelope.signerKeyId,
          recipientKeyId: parsed.data.bundle.envelope.recipientKeyId,
          payload: opened,
        },
      },
      { status: 200 }
    );
  } catch (error) {
    const reason =
      error instanceof Error ? error.message : "Release verification failed";

    logSecurityEvent({
      event: "vault.release.verification_failed",
      severity: "HIGH",
      outcome: "DENIED",
      actor: parsed.data.bundle.envelope.recipientEmail,
      ip: "api-v1",
      resource: `vault:${parsed.data.bundle.envelope.vaultId}`,
      riskId: "R05",
      details: {
        signerKeyId: parsed.data.bundle.envelope.signerKeyId,
        failureClass: reason.includes("REVOKED")
          ? "revoked_key"
          : reason.includes("signature")
            ? "invalid_signature"
            : "key_exchange_or_aad_failure",
      },
    });

    return createProblemResponse({
      type: "https://lastkey.local/problems/crypto-verification-failed",
      title: "Cryptographic Verification Failed",
      status: 422,
      detail:
        "Verifikasi kriptografi paket release gagal secara fail-closed (tanda tangan tidak sah, kunci telah dicabut/REVOKED, atau kunci dekripsi salah).",
      instance,
    });
  }
}
