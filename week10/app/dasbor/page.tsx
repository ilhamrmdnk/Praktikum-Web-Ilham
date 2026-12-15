import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { sesiWajib } from "@/lib/dal";
import { daftarItemMilik } from "@/lib/layanan/item";
import TombolKeluar from "@/components/TombolKeluar";
import FormBuatItem from "./form-buat-item";
import FormHapusItem from "./form-hapus-item";

export const metadata: Metadata = {
  title: "Dasbor Item — LastKey",
  description: "Kelola item milik Anda dengan proteksi sesi, RBAC, dan anti-IDOR.",
};

async function KontenDasbor() {
  const p = await sesiWajib();
  const items = await daftarItemMilik(p);

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-800/80 bg-zinc-900/40 p-5 sm:p-6">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-400">
              {p.peran}
            </span>
            <span className="font-mono text-xs text-zinc-400">
              {p.email ?? p.id}
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">
            Dasbor {p.name ?? "Pengguna"}
          </h1>
          <p className="text-xs text-zinc-400">
            {p.peran === "ADMIN"
              ? "Mode ADMIN: menampilkan seluruh item lintas pemilik."
              : "Mode PENGGUNA: hanya menampilkan item dalam cakupan kepemilikan Anda."}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Link
            href="/"
            className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
          >
            Beranda
          </Link>
          <TombolKeluar />
        </div>
      </header>

      <FormBuatItem />

      <section aria-label="Daftar Item" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-100">
            Daftar Item ({items.length})
          </h2>
          <span className="font-mono text-xs text-zinc-400">
            Terfilter di DAL &amp; Layanan
          </span>
        </div>

        {items.length === 0 ? (
          <p className="rounded-xl border border-zinc-800/80 bg-zinc-900/30 p-6 text-center text-xs text-zinc-400">
            Belum ada item dalam cakupan akun Anda. Tambahkan item baru menggunakan formulir di atas.
          </p>
        ) : (
          <ul className="space-y-3">
            {items.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-emerald-400">
                      #{item.id}
                    </span>
                    <span className="text-sm font-semibold text-zinc-100">
                      {item.nama}
                    </span>
                    <span className="rounded-md border border-zinc-700 bg-zinc-800/70 px-2 py-0.5 text-[11px] text-zinc-300">
                      {item.kategori}
                    </span>
                  </div>
                  {item.catatan && (
                    <p className="text-xs text-zinc-400">{item.catatan}</p>
                  )}
                  <p className="font-mono text-[11px] text-zinc-500">
                    Pemilik: {item.pemilik?.email ?? item.pemilikId ?? "—"}
                  </p>
                </div>

                <FormHapusItem id={item.id} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function HalamanDasbor() {
  return (
    <main className="min-h-screen bg-[#090a0f] px-4 py-8 text-zinc-100 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-4xl">
        <Suspense
          fallback={
            <div
              aria-busy="true"
              className="space-y-4 rounded-2xl border border-zinc-800/80 bg-zinc-900/40 p-6 animate-pulse"
            >
              <div className="h-6 w-48 rounded bg-zinc-800" />
              <div className="h-4 w-72 rounded bg-zinc-800/70" />
            </div>
          }
        >
          <KontenDasbor />
        </Suspense>
      </div>
    </main>
  );
}
