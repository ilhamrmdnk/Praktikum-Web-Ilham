import { Suspense } from "react";
import type { Metadata } from "next";
import LoginClient from "@/components/LoginClient";
import { getCurrentSession } from "@/lib/auth";

export const metadata: Metadata = {
  title: "Security & Access Control — LastKey",
  description:
    "RBAC session authentication, bcrypt credential verification, and authorization matrix for LastKey sec-0.2.",
};

async function LoginContent() {
  const session = await getCurrentSession();
  return <LoginClient initialSession={session} />;
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div
          aria-busy="true"
          className="min-h-screen bg-[#090a0f] p-8 text-sm text-zinc-400"
        >
          Memuat halaman autentikasi…
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
