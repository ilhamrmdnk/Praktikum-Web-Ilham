"use client";

import { useActionState } from "react";
import { buatItem, type HasilAksiItem } from "./actions";

const stateAwal: HasilAksiItem = {};

export default function FormBuatItem() {
  const [state, aksi, sedangMemproses] = useActionState(buatItem, stateAwal);

  return (
    <form
      action={aksi}
      className="space-y-4 rounded-2xl border border-zinc-800/80 bg-zinc-900/40 p-5"
    >
      <div className="space-y-1">
        <h2 className="text-sm font-semibold text-zinc-100">Tambah Item Baru</h2>
        <p className="text-xs text-zinc-400">
          Kepemilikan item (`pemilikId`) ditetapkan otomatis dari sesi aktif di server.
        </p>
      </div>

      {state.pesan && (
        <p
          role={state.berhasil ? "status" : "alert"}
          className={`rounded-xl border px-3.5 py-2 text-xs ${
            state.berhasil
              ? "border-emerald-500/30 bg-emerald-950/30 text-emerald-300"
              : "border-rose-500/30 bg-rose-950/30 text-rose-300"
          }`}
        >
          {state.pesan}
        </p>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor="nama" className="block text-xs font-medium text-zinc-300">
            Nama Item
          </label>
          <input
            id="nama"
            name="nama"
            type="text"
            required
            minLength={2}
            maxLength={100}
            placeholder="Contoh: Arsip Kunci Cadangan"
            className="w-full rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:border-emerald-500/60 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="kategori" className="block text-xs font-medium text-zinc-300">
            Kategori
          </label>
          <input
            id="kategori"
            name="kategori"
            type="text"
            defaultValue="Dokumen"
            maxLength={50}
            className="w-full rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:border-emerald-500/60 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
          />
        </div>
      </div>

      <div className="space-y-1">
        <label htmlFor="catatan" className="block text-xs font-medium text-zinc-300">
          Catatan (opsional)
        </label>
        <input
          id="catatan"
          name="catatan"
          type="text"
          maxLength={250}
          placeholder="Keterangan singkat item"
          className="w-full rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:border-emerald-500/60 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
        />
      </div>

      <button
        type="submit"
        disabled={sedangMemproses}
        className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-60"
      >
        {sedangMemproses ? "Menyimpan…" : "Simpan Item"}
      </button>
    </form>
  );
}
