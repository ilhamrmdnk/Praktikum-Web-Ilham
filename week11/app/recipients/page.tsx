import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import RecipientsClient from "@/components/RecipientsClient";
import { getRecipientsFromDb } from "@/lib/actions/recipient-actions";
import { getCurrentSession } from "@/lib/auth";

export const metadata: Metadata = {
  title: "Emergency Recipients — LastKey Secure Digital Vault",
  description:
    "Manage emergency trustees and recipients linked to Dead Man's Switch vault compartments in PostgreSQL.",
};

async function RecipientsContent() {
  const session = await getCurrentSession();
  if (!session) {
    redirect("/login?callbackUrl=/recipients");
  }

  const recipients = await getRecipientsFromDb();

  return (
    <RecipientsClient
      key={session?.userId ?? "unauthenticated"}
      initialRecipients={recipients}
      initialSession={session}
    />
  );
}

export default function RecipientsPage() {
  return (
    <Suspense
      fallback={
        <div
          aria-busy="true"
          className="min-h-screen bg-[#090a0f] p-8 text-sm text-zinc-400"
        >
          Memuat daftar penerima darurat…
        </div>
      }
    >
      <RecipientsContent />
    </Suspense>
  );
}
