import { ambilCuaca } from "@/lib/eksternal/cuaca";

function formatJamWib(waktuIso: string): string {
  const match = /T(\d{2}:\d{2})/.exec(waktuIso);
  if (match) {
    return match[1];
  }
  const date = new Date(waktuIso);
  if (!Number.isNaN(date.getTime())) {
    return date.toLocaleTimeString("id-ID", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }
  return waktuIso;
}

/**
 * KartuCuaca (components/KartuCuaca.tsx)
 *
 * Server Component async yang membaca suhu terkini dari Open-Meteo melalui `ambilCuaca()`.
 * Tidak di-cache dan selalu dipasang di dalam `<Suspense>` tersendiri agar kegagalan atau
 * keterlambatan layanan eksternal hanya menghasilkan kondisi sebagian tanpa menahan katalog.
 */
export default async function KartuCuaca() {
  const cuaca = await ambilCuaca();

  if (!cuaca) {
    return (
      <p
        role="status"
        className="rounded-xl border border-amber-500/40 bg-amber-950/30 px-4 py-2.5 text-xs text-amber-300"
      >
        Data suhu kampus belum tersedia. Katalog tetap dapat digunakan.
      </p>
    );
  }

  const jam = formatJamWib(cuaca.waktu);

  return (
    <p
      role="status"
      className="rounded-xl border border-emerald-500/25 bg-emerald-950/20 px-4 py-2.5 text-xs text-emerald-300"
    >
      Suhu di sekitar kampus: <strong className="font-semibold text-emerald-200">{cuaca.suhuC} °C</strong>{" "}
      (data pukul {jam} WIB, sumber Open-Meteo)
    </p>
  );
}
