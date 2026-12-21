import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Search } from 'lucide-react';
import {
  CATEGORY_LABELS,
  RUNDOWN_DAYS,
  RUNDOWN_SESSIONS,
} from '../data/rundown.ts';
import { fetchRundownStats } from '../lib/dataClient.ts';
import type { PublicRundownStat, SessionCategory } from '../types.ts';

export function RundownExplorer() {
  const [selectedDay, setSelectedDay] = useState<number>(0);
  const [selectedCategory, setSelectedCategory] = useState<SessionCategory | 'all'>('all');
  const [roleView, setRoleView] = useState<'both' | 'ikhwan' | 'akhwat'>('both');
  const [searchText, setSearchText] = useState('');
  const [onlyEvaluatable, setOnlyEvaluatable] = useState(false);

  const [statsMap, setStatsMap] = useState<Record<string, PublicRundownStat>>({});
  const [totalParticipants, setTotalParticipants] = useState(0);

  useEffect(() => {
    let active = true;
    fetchRundownStats()
      .then((data) => {
        if (!active) return;
        setTotalParticipants(data.totalParticipants);
        const next: Record<string, PublicRundownStat> = {};
        for (const st of data.stats) {
          next[st.session_id] = st;
        }
        setStatsMap(next);
      })
      .catch(() => {
        // Ignore silent aggregate fetch error
      });
    return () => {
      active = false;
    };
  }, []);

  const filteredSessions = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return RUNDOWN_SESSIONS.filter((s) => {
      if (selectedDay !== 0 && s.day !== selectedDay) return false;
      if (selectedCategory !== 'all' && s.category !== selectedCategory) return false;
      if (onlyEvaluatable && !s.evaluatable) return false;
      if (q) {
        const hay = `${s.activity} ${s.officerIkhwan} ${s.officerAkhwat} ${s.venueIkhwan} ${s.venueAkhwat} ${s.time}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [selectedDay, selectedCategory, searchText, onlyEvaluatable]);

  const groupedByDay = useMemo(() => {
    return RUNDOWN_DAYS.filter((d) => selectedDay === 0 || d.dayNumber === selectedDay)
      .map((day) => ({
        day,
        sessions: filteredSessions.filter((s) => s.day === day.dayNumber),
      }))
      .filter((g) => g.sessions.length > 0);
  }, [filteredSessions, selectedDay]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8">
      {/* Header */}
      <div className="border-b border-[#E5DEC9] pb-6 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-2">
          <div className="text-xs font-medium text-[#102380]">
            SMP-SMA Islam Attaufiq Plus Tahfizh
            <span aria-hidden="true" className="mx-2 text-[#BFB69F]">
              ·
            </span>
            <span className="text-[#5E6786]">61 Agenda · 4 Hari</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#101942]">
            Jadwal Kegiatan Tahfizh Camp 2026–2027
          </h1>
          <p className="text-sm text-[#4E587A] max-w-2xl">
            Disusun lengkap dari dokumen jadwal resmi beserta penanggung jawab Ikhwan/Akhwat,
            lokasi pelaksanaan, dan ringkasan kehadiran tiap sesi.
          </p>
        </div>

        <a
          href="/assets/aistudio/JADWAL_TAHFIZH_CAMP_26-27-1_c533b64a.pdf"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#D9D0BA] bg-white text-sm font-medium text-[#101942] hover:bg-[#F3ECD9] transition-colors whitespace-nowrap shrink-0 self-start md:self-auto"
        >
          Buka PDF Jadwal Asli
          <ExternalLink className="w-4 h-4 text-[#5E6786]" />
        </a>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white border border-[#E5DEC9] rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Day selector */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3ECD9] rounded-lg">
            <button
              type="button"
              onClick={() => setSelectedDay(0)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                selectedDay === 0
                  ? 'bg-white text-[#101942] shadow-xs'
                  : 'text-[#4E587A] hover:text-[#101942]'
              }`}
            >
              Semua Hari
            </button>
            {RUNDOWN_DAYS.map((day) => (
              <button
                key={day.dayNumber}
                type="button"
                onClick={() => setSelectedDay(day.dayNumber)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  selectedDay === day.dayNumber
                    ? 'bg-white text-[#101942] shadow-xs'
                    : 'text-[#4E587A] hover:text-[#101942]'
                }`}
              >
                {day.shortLabel}
              </button>
            ))}
          </div>

          {/* Role view selector */}
          <div className="flex items-center gap-1 p-1 bg-[#F3ECD9] rounded-lg">
            {(
              [
                ['both', 'Ikhwan & Akhwat'],
                ['ikhwan', 'Ikhwan'],
                ['akhwat', 'Akhwat'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setRoleView(val)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  roleView === val
                    ? 'bg-white text-[#101942] shadow-xs'
                    : 'text-[#4E587A] hover:text-[#101942]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid sm:grid-cols-12 gap-3 items-center">
          <div className="sm:col-span-5 relative">
            <Search className="w-4 h-4 text-[#6B7491] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Cari kegiatan, lokasi, atau penanggung jawab..."
              className="w-full h-9 pl-9 pr-3 text-sm bg-[#FCF9F2] border border-[#D9D0BA] rounded-lg text-[#101942] placeholder:text-[#6B7491] focus:outline-none focus:border-[#102380] focus:bg-white transition-colors"
            />
          </div>
          <div className="sm:col-span-3">
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value as SessionCategory | 'all')}
              className="w-full h-9 px-3 text-sm bg-[#FCF9F2] border border-[#D9D0BA] rounded-lg text-[#101942] focus:outline-none focus:border-[#102380] focus:bg-white transition-colors"
            >
              <option value="all">Semua Kategori</option>
              {(Object.keys(CATEGORY_LABELS) as SessionCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>
          </div>
          <label className="sm:col-span-4 flex items-center gap-2 text-xs text-[#2E385A] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={onlyEvaluatable}
              onChange={(e) => setOnlyEvaluatable(e.target.checked)}
              className="w-4 h-4 rounded border-[#D2C9B2] accent-[#102380]"
            />
            <span>Hanya tampilkan 15 sesi yang dievaluasi</span>
          </label>
        </div>
      </div>

      {/* Timetable grouped by day */}
      {groupedByDay.length === 0 ? (
        <div className="bg-white border border-[#E5DEC9] rounded-xl p-10 text-center text-sm text-[#5E6786]">
          Tidak ada kegiatan yang sesuai filter pencarian Anda.
        </div>
      ) : (
        <div className="space-y-8">
          {groupedByDay.map(({ day, sessions }) => (
            <section
              key={day.dayNumber}
              className="bg-white border border-[#E5DEC9] rounded-xl overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-[#E5DEC9] bg-[#F8F2E4] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-[#101942]">{day.label}</h2>
                  <div className="text-xs text-[#5E6786] mt-0.5">
                    {day.dateHijri}
                    <span aria-hidden="true" className="mx-1.5">
                      ·
                    </span>
                    Piket: {day.piketLeaders}
                  </div>
                </div>
                <div className="text-xs font-mono tabular-nums text-[#5E6786]">
                  {sessions.length} sesi
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[#EAE3D0] text-xs font-semibold text-[#4E587A] bg-white">
                      <th className="py-3 px-4 whitespace-nowrap w-[112px]">Waktu</th>
                      <th className="py-3 px-4 min-w-[240px]">Kegiatan</th>
                      {(roleView === 'both' || roleView === 'ikhwan') && (
                        <>
                          <th className="py-3 px-4 min-w-[180px]">Petugas Ikhwan</th>
                          <th className="py-3 px-4 min-w-[120px]">Lokasi Ikhwan</th>
                        </>
                      )}
                      {(roleView === 'both' || roleView === 'akhwat') && (
                        <>
                          <th className="py-3 px-4 min-w-[180px]">Petugas Akhwat</th>
                          <th className="py-3 px-4 min-w-[120px]">Lokasi Akhwat</th>
                        </>
                      )}
                      <th className="py-3 px-4 text-right whitespace-nowrap w-[110px]">
                        Presensi
                      </th>
                      <th className="py-3 px-4 text-right whitespace-nowrap w-[92px]">Skor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2ECDB]">
                    {sessions.map((s) => {
                      const st = statsMap[s.id];
                      const presentTotal = st
                        ? st.attendance_counts.present + st.attendance_counts.late
                        : 0;
                      return (
                        <tr
                          key={s.id}
                          className={`hover:bg-[#FBF6EA] transition-colors ${
                            s.evaluatable ? 'bg-white' : 'bg-[#FFFCF5]'
                          }`}
                        >
                          <td className="py-3 px-4 align-top font-mono text-xs tabular-nums text-[#1E274E] whitespace-nowrap">
                            {s.time}
                          </td>
                          <td className="py-3 px-4 align-top">
                            <div className="font-medium text-[#101942] leading-snug">
                              {s.activity}
                            </div>
                            <div className="text-xs text-[#5E6786] mt-0.5">
                              {CATEGORY_LABELS[s.category]}
                              {s.evaluatable && (
                                <>
                                  <span aria-hidden="true" className="mx-1.5">
                                    ·
                                  </span>
                                  <span className="text-[#102380] font-medium">
                                    Masuk form evaluasi
                                  </span>
                                </>
                              )}
                            </div>
                          </td>
                          {(roleView === 'both' || roleView === 'ikhwan') && (
                            <>
                              <td className="py-3 px-4 align-top text-xs text-[#4E587A] leading-relaxed">
                                {s.officerIkhwan}
                              </td>
                              <td className="py-3 px-4 align-top text-xs text-[#1E274E]">
                                {s.venueIkhwan}
                              </td>
                            </>
                          )}
                          {(roleView === 'both' || roleView === 'akhwat') && (
                            <>
                              <td className="py-3 px-4 align-top text-xs text-[#4E587A] leading-relaxed">
                                {s.officerAkhwat}
                              </td>
                              <td className="py-3 px-4 align-top text-xs text-[#1E274E]">
                                {s.venueAkhwat}
                              </td>
                            </>
                          )}
                          <td className="py-3 px-4 align-top text-right font-mono text-xs tabular-nums text-[#4E587A] whitespace-nowrap">
                            {presentTotal > 0 ? (
                              <span className="text-[#101942] font-medium">
                                {presentTotal}/{totalParticipants}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-3 px-4 align-top text-right font-mono text-xs tabular-nums whitespace-nowrap">
                            {s.evaluatable && st?.avg_rating !== null && st?.avg_rating !== undefined ? (
                              <span className="text-[#102380] font-semibold">
                                {st.avg_rating.toFixed(1)}/5
                              </span>
                            ) : (
                              <span className="text-[#8F96AB]">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
