import type { Metadata } from "next";
import FormDaftar from "./form-daftar";

export const metadata: Metadata = {
  title: "Daftar — LastKey",
  description: "Buat akun baru pada LastKey dengan peran default PENGGUNA.",
};

export default function HalamanDaftar() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#090a0f] px-4 py-12 text-zinc-100">
      <div className="w-full max-w-md space-y-6 rounded-2xl border border-zinc-800/80 bg-zinc-900/50 p-6 shadow-xl sm:p-8">
        <div className="space-y-1.5">
          <p className="font-mono text-[11px] uppercase tracking-wider text-emerald-400">
            LastKey • Better Auth
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">
            Daftar Akun Baru
          </h1>
          <p className="text-xs text-zinc-400">
            Akun baru otomatis diberi peran PENGGUNA dan kata sandi di-hash dengan scrypt.
          </p>
        </div>

        <FormDaftar />
      </div>
    </main>
  );
}
