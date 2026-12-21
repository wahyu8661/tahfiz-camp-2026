import { useMemo, useState } from 'react';
import { Download, Search, Trash2, X } from 'lucide-react';
import {
  EVALUATABLE_SESSIONS,
  FACILITY_ITEMS,
  RUNDOWN_SESSIONS,
} from '../data/rundown.ts';
import { deleteEvaluation, downloadEvaluationsCsv } from '../lib/dataClient.ts';
import type { AdminOverviewData, EvaluationSubmission } from '../types.ts';

interface AdminEvaluationsTabProps {
  data: AdminOverviewData;
  token: string;
  mode: 'table' | 'wall';
  onDataUpdated: () => Promise<void>;
}

const sessionTitleMap = new Map(
  RUNDOWN_SESSIONS.map((s) => [s.id, s.shortTitle || s.activity])
);

function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Jakarta',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function AdminEvaluationsTab({
  data,
  token,
  mode,
  onDataUpdated,
}: AdminEvaluationsTabProps) {
  const [searchText, setSearchText] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'IKHWAN' | 'AKHWAT'>('ALL');
  const [groupFilter, setGroupFilter] = useState<string>('ALL');
  const [selectedEval, setSelectedEval] = useState<EvaluationSubmission | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const groups = useMemo(() => {
    return Array.from(
      new Set(data.evaluations.map((e) => e.group_name).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));
  }, [data.evaluations]);

  const filtered = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return data.evaluations.filter((e) => {
      if (roleFilter !== 'ALL' && e.role_label?.toUpperCase() !== roleFilter) return false;
      if (groupFilter !== 'ALL' && e.group_name !== groupFilter) return false;
      if (q) {
        const hay = `${e.participant_name} ${e.participant_code} ${e.group_name} ${e.impression_text} ${e.suggestion_text} ${e.message_text} ${e.habit_commitment}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [data.evaluations, roleFilter, groupFilter, searchText]);

  async function handleExportCsv() {
    try {
      await downloadEvaluationsCsv(token, data.evaluations);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengekspor CSV.');
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    setErrorMsg(null);
    try {
      await deleteEvaluation(token, id);
      if (selectedEval?.id === id) setSelectedEval(null);
      await onDataUpdated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus data.');
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="bg-white border border-[#E5DEC9] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#101942]">
              {mode === 'table' ? 'Data Evaluasi Peserta' : 'Dinding Kesan & Pesan Peserta'}
            </h2>
            <p className="text-xs text-[#5E6786]">
              {data.evaluations.length} dari {data.totals.participants} peserta telah mengirim
              evaluasi ({data.totals.responseRate.toFixed(1)}%).
            </p>
          </div>
          {mode === 'table' && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#102380] text-white text-xs font-medium hover:bg-[#0B1A63] cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Unduh CSV Evaluasi
            </button>
          )}
        </div>

        <div className="grid sm:grid-cols-12 gap-2.5">
          <div className="sm:col-span-6 relative">
            <Search className="w-4 h-4 text-[#6B7491] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Cari nama, kode, kesan, saran, atau komitmen..."
              className="w-full h-9 pl-9 pr-3 text-xs bg-[#FCF9F2] border border-[#D9D0BA] rounded-lg text-[#101942] placeholder:text-[#6B7491] focus:outline-none focus:border-[#102380] focus:bg-white"
            />
          </div>
          <div className="sm:col-span-3">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as 'ALL' | 'IKHWAN' | 'AKHWAT')}
              className="w-full h-9 px-2.5 text-xs bg-[#FCF9F2] border border-[#D9D0BA] rounded-lg text-[#101942]"
            >
              <option value="ALL">Ikhwan &amp; Akhwat</option>
              <option value="IKHWAN">Ikhwan</option>
              <option value="AKHWAT">Akhwat</option>
            </select>
          </div>
          <div className="sm:col-span-3">
            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              className="w-full h-9 px-2.5 text-xs bg-[#FCF9F2] border border-[#D9D0BA] rounded-lg text-[#101942]"
            >
              <option value="ALL">Semua Kelas</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-4 py-3">
          {errorMsg}
        </div>
      )}

      {/* Empty State */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-[#E5DEC9] rounded-xl p-12 text-center space-y-2">
          <p className="text-sm font-medium text-[#101942]">
            {data.evaluations.length === 0
              ? 'Belum ada evaluasi peserta yang masuk'
              : 'Tidak ada hasil yang cocok dengan pencarian Anda'}
          </p>
          <p className="text-xs text-[#5E6786] max-w-md mx-auto">
            {data.evaluations.length === 0
              ? 'Bagikan halaman Form Evaluasi kepada peserta Tahfizh Camp. Setiap tanggapan yang dikirim akan langsung tampil secara real-time di sini.'
              : 'Coba ubah kata kunci pencarian atau filter kelas/kategori.'}
          </p>
        </div>
      ) : mode === 'wall' ? (
        /* Editorial Quote Wall */
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filtered.map((ev) => (
            <article
              key={ev.id}
              className="bg-white border border-[#E5DEC9] rounded-xl p-6 flex flex-col justify-between gap-5"
            >
              <div className="space-y-4">
                <div className="flex items-center justify-between text-xs text-[#5E6786]">
                  <span className="font-mono tabular-nums text-[#102380] font-semibold">
                    {ev.overall_rating}/5 · NPS {ev.nps_score}
                  </span>
                  <span>
                    {sessionTitleMap.get(ev.favorite_session_id) || 'Tahfizh Camp'}
                  </span>
                </div>
                <blockquote className="text-[14px] leading-relaxed text-[#182147]">
                  &ldquo;{ev.impression_text}&rdquo;
                </blockquote>
                {ev.message_text && (
                  <p className="text-xs leading-relaxed text-[#4E587A] border-t border-[#EFE8D5] pt-3">
                    <span className="font-semibold text-[#101942]">Pesan:</span>{' '}
                    {ev.message_text}
                  </p>
                )}
                {ev.habit_commitment && (
                  <p className="text-xs leading-relaxed text-[#102380] bg-[#F5F7FF] rounded-lg px-3 py-2">
                    <span className="font-semibold">Komitmen 30 Hari:</span>{' '}
                    {ev.habit_commitment}
                  </p>
                )}
              </div>

              <div className="border-t border-[#EFE8D5] pt-3 text-xs">
                <div className="font-semibold text-[#101942]">{ev.participant_name}</div>
                <div className="text-[#5E6786] mt-0.5">
                  {ev.group_name} · {ev.role_label}
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        /* Data Grid Table */
        <div className="bg-white border border-[#E5DEC9] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-[#F8F2E4] border-b border-[#EAE3D0] text-[#4E587A]">
                <tr>
                  <th className="py-3 px-4 font-semibold whitespace-nowrap">Kode</th>
                  <th className="py-3 px-3 font-semibold min-w-[180px]">Peserta</th>
                  <th className="py-3 px-3 font-semibold whitespace-nowrap">Kelas</th>
                  <th className="py-3 px-3 font-semibold whitespace-nowrap text-right">
                    Skor Umum
                  </th>
                  <th className="py-3 px-3 font-semibold whitespace-nowrap text-right">NPS</th>
                  <th className="py-3 px-3 font-semibold min-w-[170px]">Sesi Favorit</th>
                  <th className="py-3 px-3 font-semibold min-w-[240px]">Ringkasan Kesan</th>
                  <th className="py-3 px-3 font-semibold whitespace-nowrap">Waktu</th>
                  <th className="py-3 px-4 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECDB]">
                {filtered.map((ev) => (
                  <tr
                    key={ev.id}
                    onClick={() => setSelectedEval(ev)}
                    className="hover:bg-[#FBF6EA] transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4 font-mono tabular-nums text-[#1E274E] whitespace-nowrap">
                      {ev.participant_code}
                    </td>
                    <td className="py-3 px-3 font-medium text-[#101942]">
                      {ev.participant_name}
                    </td>
                    <td className="py-3 px-3 text-[#4E587A] whitespace-nowrap">
                      {ev.group_name} · {ev.role_label}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[#102380]">
                      {ev.overall_rating}/5
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-[#1E274E]">
                      {ev.nps_score}
                    </td>
                    <td className="py-3 px-3 text-[#2E385A]">
                      {sessionTitleMap.get(ev.favorite_session_id) || '—'}
                    </td>
                    <td className="py-3 px-3 text-[#4E587A] max-w-[280px] truncate">
                      {ev.impression_text}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-[#5E6786] whitespace-nowrap">
                      {formatDate(ev.updated_at)}
                    </td>
                    <td
                      className="py-3 px-4 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        disabled={deletingId === ev.id}
                        onClick={() => handleDelete(ev.id)}
                        aria-label={`Hapus evaluasi ${ev.participant_name}`}
                        className="inline-flex items-center justify-center p-1.5 rounded text-[#6B7491] hover:text-[#DC2626] hover:bg-[#FEF2F2] transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Detail Modal / Side Panel */}
      {selectedEval && (
        <div
          className="fixed inset-0 z-50 bg-black/35 flex justify-end"
          onClick={() => setSelectedEval(null)}
        >
          <div
            className="w-full max-w-xl bg-white h-full overflow-y-auto shadow-xl p-6 space-y-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#EFE8D5] pb-4">
              <div>
                <h3 className="text-lg font-bold text-[#101942]">
                  {selectedEval.participant_name}
                </h3>
                <div className="text-xs text-[#5E6786] mt-1 font-mono tabular-nums">
                  {selectedEval.participant_code} · {selectedEval.group_name} ·{' '}
                  {selectedEval.role_label}
                </div>
                <div className="text-xs text-[#4E587A] mt-1">
                  Presensi utama:{' '}
                  <span className="font-medium">
                    {selectedEval.main_checkin_status === 'present'
                      ? `Hadir (${selectedEval.main_checkin_method})`
                      : 'Belum Hadir'}
                  </span>{' '}
                  · Dikirim {formatDate(selectedEval.updated_at)} WIB
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEval(null)}
                aria-label="Tutup detail"
                className="p-2 rounded-lg text-[#5E6786] hover:bg-[#F3ECD9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-4 text-sm border-b border-[#EFE8D5] pb-4">
              <div>
                <div className="text-xs text-[#5E6786]">Skor Acara</div>
                <div className="font-mono font-bold text-lg text-[#102380] tabular-nums">
                  {selectedEval.overall_rating}/5
                </div>
              </div>
              <div>
                <div className="text-xs text-[#5E6786]">NPS</div>
                <div className="font-mono font-bold text-lg text-[#101942] tabular-nums">
                  {selectedEval.nps_score}/10
                </div>
              </div>
              <div>
                <div className="text-xs text-[#5E6786]">Sesi Favorit</div>
                <div className="text-xs font-semibold text-[#101942] mt-1">
                  {sessionTitleMap.get(selectedEval.favorite_session_id) || '—'}
                </div>
              </div>
            </div>

            <div className="space-y-4 text-sm">
              <div>
                <div className="text-xs font-semibold text-[#5E6786] mb-1">Kesan</div>
                <p className="text-[#182147] leading-relaxed">{selectedEval.impression_text}</p>
              </div>
              {selectedEval.suggestion_text && (
                <div>
                  <div className="text-xs font-semibold text-[#5E6786] mb-1">Saran Perbaikan</div>
                  <p className="text-[#182147] leading-relaxed">{selectedEval.suggestion_text}</p>
                </div>
              )}
              {selectedEval.message_text && (
                <div>
                  <div className="text-xs font-semibold text-[#5E6786] mb-1">
                    Pesan untuk Panitia / OSIS / Teman
                  </div>
                  <p className="text-[#182147] leading-relaxed">{selectedEval.message_text}</p>
                </div>
              )}
              {selectedEval.habit_commitment && (
                <div>
                  <div className="text-xs font-semibold text-[#5E6786] mb-1">
                    Komitmen 30-Days Qur&apos;anic Habit
                  </div>
                  <p className="text-[#102380] font-medium">{selectedEval.habit_commitment}</p>
                </div>
              )}
            </div>

            <div className="space-y-2 border-t border-[#EFE8D5] pt-4">
              <h4 className="text-xs font-semibold text-[#4E587A]">Rincian Nilai Materi &amp; Sesi</h4>
              <div className="divide-y divide-[#F2ECDB] text-xs">
                {EVALUATABLE_SESSIONS.map((s) => {
                  const sr = selectedEval.session_ratings[s.id];
                  return (
                    <div key={s.id} className="py-2 flex items-start justify-between gap-3">
                      <div>
                        <div className="font-medium text-[#101942]">
                          H{s.day} · {s.shortTitle || s.activity}
                        </div>
                        {sr?.note && <div className="text-[#5E6786] mt-0.5">{sr.note}</div>}
                      </div>
                      <span className="font-mono tabular-nums shrink-0 font-semibold text-[#102380]">
                        {sr?.attended ? `${sr.rating}/5` : 'Absen'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2 border-t border-[#EFE8D5] pt-4">
              <h4 className="text-xs font-semibold text-[#4E587A]">Rincian Nilai Fasilitas</h4>
              <div className="divide-y divide-[#F2ECDB] text-xs">
                {FACILITY_ITEMS.map((fi) => {
                  const fr = selectedEval.facility_ratings[fi.id];
                  return (
                    <div key={fi.id} className="py-2 flex items-start justify-between gap-3">
                      <div>
                        <div className="font-medium text-[#101942]">{fi.label}</div>
                        {fr?.note && <div className="text-[#5E6786] mt-0.5">{fr.note}</div>}
                      </div>
                      <span className="font-mono tabular-nums shrink-0 font-semibold text-[#102380]">
                        {fr?.rating ? `${fr.rating}/5` : '—'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
