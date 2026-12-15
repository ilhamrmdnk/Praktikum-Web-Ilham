"use client";

import { useActionState } from "react";
import { hapusItem, type HasilAksiItem } from "./actions";

const stateAwal: HasilAksiItem = {};

export default function FormHapusItem({ id }: { id: number }) {
  const [state, aksi, sedangMemproses] = useActionState(hapusItem, stateAwal);

  return (
    <div className="flex flex-col items-end gap-1">
      <form action={aksi}>
        <input type="hidden" name="id" value={id} />
        <button
          type="submit"
          disabled={sedangMemproses}
          className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-1.5 text-xs font-medium text-rose-300 transition-colors hover:border-rose-400/50 hover:bg-rose-950/60 disabled:opacity-60"
        >
          {sedangMemproses ? "Menghapus…" : "Hapus"}
        </button>
      </form>
      {state.pesan && !state.berhasil && (
        <p role="alert" className="text-[11px] text-rose-400">
          {state.pesan}
        </p>
      )}
    </div>
  );
}
