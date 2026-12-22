import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";

interface KatalogDetailProps {
  params: Promise<{ id: string }>;
}

async function KontenKatalog({ id }: { id: string }) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    notFound();
  }

  const item = await prisma.item.findUnique({
    where: { id: numericId },
    select: {
      id: true,
      nama: true,
      kategori: true,
      deskripsi: true,
      tersedia: true,
    },
  });

  if (!item) {
    notFound();
  }

  return (
    <article className="space-y-4 rounded-2xl border border-zinc-800/80 bg-zinc-900/40 p-6">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs text-emerald-400">#{item.id}</span>
        <span className="rounded-md border border-zinc-700 bg-zinc-800/70 px-2 py-0.5 text-[11px] text-zinc-300">
          {item.kategori}
        </span>
        <span className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-zinc-300">
          {item.tersedia ? "Tersedia" : "Tidak tersedia"}
        </span>
      </div>

      <h1 className="text-2xl font-bold tracking-tight text-zinc-100">
        {item.nama}
      </h1>

      {/* AMAN: React meng-escape teks; baris baru diatur oleh CSS */}
      <p className="mt-2 whitespace-pre-line text-sm text-zinc-300">
        {item.deskripsi ?? ""}
      </p>

      <div className="pt-4">
        <Link
          href="/dasbor"
          className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:border-zinc-700 hover:text-white"
        >
          &larr; Kembali ke Dasbor
        </Link>
      </div>
    </article>
  );
}

export default async function HalamanDetailKatalog({
  params,
}: KatalogDetailProps) {
  const { id } = await params;

  return (
    <main className="min-h-screen bg-[#090a0f] px-4 py-10 text-zinc-100 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-3xl">
        <Suspense
          fallback={
            <div
              aria-busy="true"
              className="space-y-3 rounded-2xl border border-zinc-800/80 bg-zinc-900/40 p-6 animate-pulse"
            >
              <div className="h-6 w-48 rounded bg-zinc-800" />
              <div className="h-4 w-72 rounded bg-zinc-800/70" />
            </div>
          }
        >
          <KontenKatalog id={id} />
        </Suspense>
      </div>
    </main>
  );
}
