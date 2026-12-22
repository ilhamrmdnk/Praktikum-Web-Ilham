"use client";

import { useActionState } from "react";
import Link from "next/link";
import { daftar, type HasilAksiAuth } from "../actions";

const stateAwal: HasilAksiAuth = {};

export default function FormDaftar() {
  const [state, aksi, sedangMemproses] = useActionState(daftar, stateAwal);

  return (
    <form action={aksi} className="space-y-4">
      {state.pesan && (
        <p
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-300"
        >
          {state.pesan}
        </p>
      )}

      <div className="space-y-1.5">
        <label htmlFor="name" className="block text-xs font-medium text-zinc-300">
          Nama Lengkap
        </label>
        <input
          id="name"
          name="name"
          type="text"
          required
          minLength={2}
          maxLength={80}
          autoComplete="name"
          placeholder="Nama lengkap Anda"
          className="w-full rounded-xl border border-zinc-800 bg-zinc-950/70 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-500 focus:border-emerald-500/60 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
        />
      </div>

      <div className="space-y-1.5">
        <label htmlFor="email" className="block text-xs font-medium text-zinc-300">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="nama@contoh.test"
          className="w-full rounded-xl border border-zinc-800 bg-zinc-950/70 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-500 focus:border-emerald-500/60 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
        />
      </div>

      <div className="space-y-1.5">
        <label htmlFor="password" className="block text-xs font-medium text-zinc-300">
          Kata Sandi
        </label>
        <input
          id="password"
          name="password"
          type="password"
          required
          minLength={8}
          maxLength={128}
          autoComplete="new-password"
          placeholder="8–128 karakter"
          className="w-full rounded-xl border border-zinc-800 bg-zinc-950/70 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-500 focus:border-emerald-500/60 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
        />
      </div>

      <button
        type="submit"
        disabled={sedangMemproses}
        className="w-full rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-60"
      >
        {sedangMemproses ? "Mendaftarkan…" : "Daftar Akun"}
      </button>

      <p className="text-center text-xs text-zinc-400">
        Sudah punya akun?{" "}
        <Link href="/masuk" className="font-medium text-emerald-400 hover:text-emerald-300">
          Masuk di sini
        </Link>
      </p>
    </form>
  );
}
