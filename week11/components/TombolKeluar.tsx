"use client";

import { keluar } from "@/app/(auth)/actions";

export default function TombolKeluar() {
  return (
    <form action={keluar}>
      <button
        type="submit"
        className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-rose-500/40 hover:bg-rose-950/30 hover:text-rose-300 focus:outline-none focus:ring-2 focus:ring-rose-500/40"
      >
        Keluar
      </button>
    </form>
  );
}
