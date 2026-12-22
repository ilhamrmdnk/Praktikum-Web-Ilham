import type { Metadata } from "next";
import FormMasuk from "./form-masuk";

export const metadata: Metadata = {
  title: "Masuk — LastKey",
  description: "Masuk ke akun LastKey menggunakan email dan kata sandi (Better Auth).",
};

export default function HalamanMasuk() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#090a0f] px-4 py-12 text-zinc-100">
      <div className="w-full max-w-md space-y-6 rounded-2xl border border-zinc-800/80 bg-zinc-900/50 p-6 shadow-xl sm:p-8">
        <div className="space-y-1.5">
          <p className="font-mono text-[11px] uppercase tracking-wider text-emerald-400">
            LastKey • Better Auth
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">
            Masuk ke Dasbor
          </h1>
          <p className="text-xs text-zinc-400">
            Gunakan email dan kata sandi terdaftar untuk mengakses item milik Anda.
          </p>
        </div>

        <FormMasuk />
      </div>
    </main>
  );
}
