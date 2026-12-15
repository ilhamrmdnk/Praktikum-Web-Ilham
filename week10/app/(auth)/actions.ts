"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { isAPIError } from "better-auth/api";
import { z } from "zod";
import { auth } from "@/lib/auth";

export interface HasilAksiAuth {
  pesan?: string;
}

const SkemaDaftar = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Nama minimal 2 karakter.")
    .max(80, "Nama maksimal 80 karakter."),
  email: z.string().trim().toLowerCase().email("Format email tidak valid."),
  password: z
    .string()
    .min(8, "Kata sandi minimal 8 karakter.")
    .max(128, "Kata sandi maksimal 128 karakter."),
});

const SkemaMasuk = SkemaDaftar.pick({
  email: true,
  password: true,
});

export async function daftar(
  _sebelumnya: HasilAksiAuth,
  formData: FormData
): Promise<HasilAksiAuth> {
  const hasil = SkemaDaftar.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!hasil.success) {
    return {
      pesan: hasil.error.issues[0]?.message ?? "Data pendaftaran tidak valid.",
    };
  }

  try {
    await auth.api.signUpEmail({
      body: {
        name: hasil.data.name,
        email: hasil.data.email,
        password: hasil.data.password,
      },
      headers: await headers(),
    });
  } catch (err) {
    if (isAPIError(err)) {
      return { pesan: "Pendaftaran gagal. Gunakan email lain." };
    }
    return { pesan: "Pendaftaran gagal. Silakan coba lagi." };
  }

  redirect("/dasbor");
}

export async function masuk(
  _sebelumnya: HasilAksiAuth,
  formData: FormData
): Promise<HasilAksiAuth> {
  const hasil = SkemaMasuk.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!hasil.success) {
    return { pesan: "Email atau kata sandi salah." };
  }

  try {
    await auth.api.signInEmail({
      body: {
        email: hasil.data.email,
        password: hasil.data.password,
      },
      headers: await headers(),
    });
  } catch (err) {
    if (isAPIError(err)) {
      return { pesan: "Email atau kata sandi salah." };
    }
    return { pesan: "Email atau kata sandi salah." };
  }

  redirect("/dasbor");
}

export async function keluar(): Promise<void> {
  await auth.api.signOut({
    headers: await headers(),
  });

  redirect("/masuk");
}
