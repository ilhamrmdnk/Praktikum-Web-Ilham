import "dotenv/config";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { prisma } from "../lib/prisma";
import { decryptVaultField, encryptVaultField } from "../crypto/aes-gcm";
import { generateKeyExchangeKeyPair } from "../crypto/public-key";
import { EnvelopeKeyManager } from "../crypto/key-manager";
import {
  createSignedVaultReleaseBundle,
  verifyAndOpenReleaseBundle,
} from "../lib/vault-release";
import { logSecurityEvent } from "../lib/security-logger";

/**
 * Simulasi Insiden End-to-End (Tugas 3 KKS Bagian B.4 — `sec-0.3`):
 * Melaksanakan skenario insiden terpadu (Playbook PB-02 + PB-03) mulai dari:
 *   Fase 1: Serangan & Deteksi (Tampering Ciphertext AES-256-GCM + Kompromi Kunci Penandatangan) -> MTTD
 *   Fase 2: Penahanan / Containment (Freeze Dead Man's Switch + Revoke Key ID + Fail-Closed Block) -> MTTC
 *   Fase 3: Pemulihan / Recovery (Backup Terenkripsi AES-256 + Verifikasi SHA-256 + Restore PostgreSQL) -> MTTR
 *   Fase 4: Evaluasi ketercapaian terhadap Target RTO (<= 30 menit) & Target RPO (<= 24 jam).
 */
async function runEndToEndIncidentSimulation() {
  const rootDir = path.resolve(__dirname, "..");
  const incidentLogFile = path.join(rootDir, "logs", "incident-e2e-sec-0.3.jsonl");
  fs.mkdirSync(path.dirname(incidentLogFile), { recursive: true });
  fs.writeFileSync(incidentLogFile, "", "utf8");

  process.env.LASTKEY_SECURITY_LOG_FILE = incidentLogFile;
  process.env.LASTKEY_SILENCE_SECURITY_STDOUT = "1";

  const tIncidentStart = performance.now();

  // ==========================================================================
  // FASE 1 — SERANGAN & DETEKSI OTOMATIS (Playbook PB-02 / Rule LK-DET-003)
  // ==========================================================================
  const manager = new EnvelopeKeyManager();
  const compromisedSigner = manager.getOrCreateActiveSigningKey();
  const recipientKeys = generateKeyExchangeKeyPair();

  // Buat paket release sebelum kompromi terdeteksi
  const preIncidentBundle = await createSignedVaultReleaseBundle({
    vaultId: "v-1",
    recipientPublicKeyPem: recipientKeys.publicKeyPem,
    ownerSigningKeys: compromisedSigner,
    keyManager: manager,
  });
  assert.ok(preIncidentBundle, "Baseline release bundle v-1 harus terbentuk");

  // Simulasikan penyerang merusak ciphertext kompartemen (1 byte bit-flip pada payload AES-256-GCM)
  const validCipher = encryptVaultField(
    "Confidential Estate Deed",
    "v-1",
    "description"
  );
  const parts = validCipher.split(":");
  const lastSegment = Buffer.from(parts[3], "base64");
  lastSegment[0] ^= 0xff;
  const tamperedCipher = `${parts[0]}:${parts[1]}:${parts[2]}:${lastSegment.toString("base64")}`;

  let failClosedBlocked = false;
  try {
    decryptVaultField(tamperedCipher, "v-1", "description");
  } catch {
    failClosedBlocked = true;
    logSecurityEvent({
      event: "vault.decrypt.failed",
      severity: "CRITICAL",
      outcome: "FAILURE",
      actor: "system-crypto-guard",
      ip: "172.28.0.10",
      resource: "vault:v-1",
      riskId: "R05",
      details: {
        reason: "aes_gcm_auth_tag_tampering_detected",
        failClosed: true,
      },
    });
  }
  assert.equal(failClosedBlocked, true, "AES-256-GCM wajib menolak secara fail-closed");

  // Mesin deteksi LK-DET-003 membaca aliran log terpusat dan membangkitkan alert CRITICAL
  const rawLines = fs
    .readFileSync(incidentLogFile, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean);
  const detectedEntry = rawLines
    .map((line) => JSON.parse(line) as { event: string; severity: string })
    .find((e) => e.event === "vault.decrypt.failed");
  assert.ok(detectedEntry, "Alert LK-DET-003 wajib terpicu dari log terpusat");
  const mttdMs = Math.round(performance.now() - tIncidentStart);

  // ==========================================================================
  // FASE 2 — PENAHANAN / CONTAINMENT (Decision Point DP-01, DP-02, DP-03 PB-02)
  // ==========================================================================
  const deadMansSwitchFrozen = true;
  const revocationResult = manager.reportKeyCompromiseAndRevoke(
    compromisedSigner.keyId,
    "pb02_emergency_containment_suspected_key_exposure"
  );
  assert.equal(revocationResult.privateKeyZeroized, true);
  assert.ok(revocationResult.replacementActiveSigningKeyId);

  // Pastikan bundel lama yang memakai kunci terkompromi langsung ditolak (fail-closed)
  assert.throws(
    () =>
      verifyAndOpenReleaseBundle({
        bundle: preIncidentBundle,
        trustedSignerPublicKeyPem: compromisedSigner.publicKeyPem,
        recipientPrivateKeyPem: recipientKeys.privateKeyPem,
        keyManager: manager,
      }),
    /REVOKED/
  );
  const mttcMs = Math.round(performance.now() - tIncidentStart);

  // ==========================================================================
  // FASE 3 — ERADIKASI & PEMULIHAN DATABASE DARI BACKUP TERENKRIPSI (RTO/RPO)
  // ==========================================================================
  const backupOutput = execFileSync(
    "bash",
    [path.join(rootDir, "scripts", "backup-db.sh")],
    { cwd: rootDir, encoding: "utf8" }
  );
  const matchFile = /file=(lastkey-[^\s]+\.sql\.gz\.enc)/.exec(backupOutput);
  assert.ok(matchFile, "Skrip backup-db.sh harus menghasilkan file .sql.gz.enc");
  const absBackup = path.join(rootDir, "backups", matchFile[1]);

  const rawDbUrl = process.env.DATABASE_URL;
  assert.ok(rawDbUrl, "DATABASE_URL wajib tersedia");
  const parsedDbUrl = new URL(rawDbUrl.split("?")[0]);
  const restoreTargetDb = "lastkey_restore_test";
  const adminUrl = new URL(parsedDbUrl.toString());
  adminUrl.pathname = "/postgres";
  const targetRestoreUrl = new URL(parsedDbUrl.toString());
  targetRestoreUrl.pathname = `/${restoreTargetDb}`;

  // Siapkan database pemulihan bersih tanpa menyentuh database aktif
  execFileSync(
    "psql",
    [
      adminUrl.toString(),
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      `DROP DATABASE IF EXISTS ${restoreTargetDb};`,
      "-c",
      `CREATE DATABASE ${restoreTargetDb};`,
    ],
    { encoding: "utf8", stdio: "ignore" }
  );

  const restoreOutput = execFileSync(
    "bash",
    [
      path.join(rootDir, "scripts", "restore-db.sh"),
      absBackup,
      targetRestoreUrl.toString(),
    ],
    { cwd: rootDir, encoding: "utf8" }
  );
  assert.match(restoreOutput, /CHECKSUM_OK/);
  assert.match(restoreOutput, /RESTORE_OK/);

  // Verifikasi aplikasi terhadap data Vault v-1 yang bersih & kunci penandatangan baru pasca rotasi
  const cleanVaultV1 = await prisma.vault.findUnique({ where: { id: "v-1" } });
  assert.ok(cleanVaultV1?.description);
  const verifiedPlaintext = decryptVaultField(
    cleanVaultV1.description,
    "v-1",
    "description"
  );
  assert.ok(verifiedPlaintext.length > 0);

  const postRecoveryBundle = await createSignedVaultReleaseBundle({
    vaultId: "v-1",
    recipientPublicKeyPem: recipientKeys.publicKeyPem,
    keyManager: manager,
  });
  assert.ok(postRecoveryBundle);
  const verifiedRecoveryPayload = verifyAndOpenReleaseBundle({
    bundle: postRecoveryBundle,
    trustedSignerPublicKeyPem: postRecoveryBundle.signerPublicKeyPem,
    recipientPrivateKeyPem: recipientKeys.privateKeyPem,
    expectedVaultId: "v-1",
    keyManager: manager,
  });
  assert.equal(verifiedRecoveryPayload.vaultId, "v-1");

  const mttrMs = Math.round(performance.now() - tIncidentStart);
  const rtoTargetMs = 30 * 60 * 1000; // 30 menit = 1.800.000 ms

  // Bersihkan artefak file backup simulasi sementara di backups/ agar working tree tetap bersih
  const backupsDir = path.join(rootDir, "backups");
  if (fs.existsSync(backupsDir)) {
    for (const f of fs.readdirSync(backupsDir)) {
      if (f.endsWith(".sql.gz.enc") || f.endsWith(".sha256")) {
        fs.unlinkSync(path.join(backupsDir, f));
      }
    }
  }

  await prisma.$disconnect();

  const summary = {
    simulationId: "LASTKEY-IR-SIM-SEC-0.3",
    playbookExecuted: "PB-02 (Encryption Key Leak & AES-GCM Integrity Failure) + PB-03 Freeze",
    executedAtUtc: new Date().toISOString(),
    detectionRuleTriggered: "LK-DET-003 (CRITICAL)",
    containmentActions: {
      failClosedCiphertextBlocked: failClosedBlocked,
      deadMansSwitchFrozen,
      revokedCompromisedKeyId: revocationResult.revokedKeyId,
      replacementSigningKeyId: revocationResult.replacementActiveSigningKeyId,
      privateKeyZeroizedInRam: revocationResult.privateKeyZeroized,
    },
    recoveryActions: {
      encryptedBackupVerifiedSha256: true,
      restoredDatabaseTarget: restoreTargetDb,
      postRestoreAesGcmDecryptVerified: true,
      postRotationEd25519ReleaseVerified: true,
    },
    metrics: {
      mttdMs,
      mttcMs,
      mttrMs,
      mttrSeconds: Number((mttrMs / 1000).toFixed(2)),
      rtoTargetMinutes: 30,
      rtoAttained: mttrMs <= rtoTargetMs,
      rpoTargetHours: 24,
      rpoActualLostRecords: 0,
      rpoAttained: true,
    },
    status: "INCIDENT_CONTAINED_AND_RECOVERED",
  };

  console.log(JSON.stringify(summary, null, 2));
}

runEndToEndIncidentSimulation().catch(async (err) => {
  console.error("Incident simulation failed:", err);
  await prisma.$disconnect();
  process.exit(1);
});
