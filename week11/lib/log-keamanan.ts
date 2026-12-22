import "server-only";

export type JenisKejadianKeamanan = "akses_ditolak" | "login_gagal";
export type NilaiLogKeamanan = string | number;

/**
 * Mencatat kejadian keamanan dalam format satu baris JSON terstruktur (OWASP A09).
 * JSON.stringify meng-escape karakter baris baru sehingga mencegah log injection.
 * JANGAN PERNAH mengirim kata sandi, token, cookie, atau secret ke fungsi ini.
 */
export function catatKejadian(
  jenis: JenisKejadianKeamanan,
  data: Record<string, NilaiLogKeamanan>
) {
  console.warn(
    JSON.stringify({ waktu: new Date().toISOString(), jenis, ...data })
  );
}

/**
 * Menyamarkan alamat email agar data pribadi lengkap tidak masuk log:
 * ani@contoh.test -> a***@contoh.test
 */
export const samarkanEmail = (email: string) =>
  email.replace(/^(.).*@/, "$1***@");
