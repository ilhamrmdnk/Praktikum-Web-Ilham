import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import VaultClient from "@/components/VaultClient";
import KartuCuaca from "@/components/KartuCuaca";
import { daftarVaultPublik } from "@/lib/layanan/vault";
import {
  getVaultsFromDb,
  getRecipientsFromDb,
} from "@/app/actions/lastkey-actions";
import { getCurrentSession } from "@/lib/auth";

export const metadata: Metadata = {
  title: "My Vault — LastKey Secure Digital Vault",
  description:
    "Manage zero-knowledge encrypted compartments and Dead Man's Switch release rules.",
};

async function VaultSessionSection() {
  const session = await getCurrentSession();
  if (!session) {
    redirect("/login?callbackUrl=/vault");
  }

  const [vaults, recipients] = await Promise.all([
    getVaultsFromDb(),
    getRecipientsFromDb(),
  ]);

  return (
    <VaultClient
      key={session?.userId ?? "unauthenticated"}
      initialVaults={vaults}
      initialRecipients={recipients}
      initialSession={session}
    />
  );
}

/**
 * VaultPage (app/vault/page.tsx)
 *
 * Menggabungkan data katalog bersama yang di-cache (`daftarVaultPublik` dengan `"use cache"`,
 * `cacheLife("hours")`, `cacheTag("vault")`), kartu suhu real-time di dalam `<Suspense>` sendiri
 * (`KartuCuaca`), serta data Vault per pengguna di dalam `<Suspense>` terpisah agar tidak
 * terjadi kebocoran cache lintas pengguna.
 */
export default async function VaultPage() {
  const { items: katalogPublik, diambilPada } = await daftarVaultPublik();
  const waktuWib = new Date(diambilPada).toLocaleTimeString("id-ID", {
    timeZone: "Asia/Jakarta",
  });

  return (
    <div className="space-y-6">
      <section
        aria-label="Status Cache Katalog dan Cuaca Kampus"
        className="space-y-3 rounded-2xl border border-zinc-800/80 bg-zinc-900/40 p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-mono text-xs text-zinc-300">
            Data diambil pukul {waktuWib} WIB
          </p>
          <span className="rounded-md border border-zinc-800 bg-zinc-950/70 px-2.5 py-0.5 font-mono text-[11px] text-zinc-400">
            Katalog publik ter-cache: {katalogPublik.length} kompartemen
          </span>
        </div>

        <Suspense
          fallback={
            <p className="rounded-xl border border-zinc-800 bg-zinc-950/50 px-4 py-2.5 text-xs text-zinc-400 animate-pulse">
              Memuat suhu kampus…
            </p>
          }
        >
          <KartuCuaca />
        </Suspense>
      </section>

      <Suspense
        fallback={
          <div
            aria-busy="true"
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
          >
            {[1, 2, 3].map((item) => (
              <div
                key={item}
                className="h-44 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-5 animate-pulse"
              />
            ))}
          </div>
        }
      >
        <VaultSessionSection />
      </Suspense>
    </div>
  );
}
