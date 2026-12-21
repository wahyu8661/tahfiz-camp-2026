import { useMemo, useState } from 'react';
import { Download, RefreshCw, Search, CheckCheck } from 'lucide-react';
import {
  CATEGORY_LABELS,
  RUNDOWN_DAYS,
  RUNDOWN_SESSIONS,
} from '../data/rundown.ts';
import {
  bulkUpdateSessionAttendance,
  downloadAttendanceCsv,
  updateSessionAttendance,
} from '../lib/dataClient.ts';
import type {
  AdminOverviewData,
  SessionAttendanceRecord,
  SessionAttendanceStatus,
} from '../types.ts';

interface AdminAttendanceTabProps {
  data: AdminOverviewData;
  token: string;
  onDataUpdated: () => Promise<void>;
}

const STATUS_OPTIONS: Array<{
  value: SessionAttendanceStatus;
  label: string;
  activeClass: string;
}> = [
  {
    value: 'present',
    label: 'Hadir',
    activeClass: 'bg-[#102380] text-white border-[#102380]',
  },
  {
    value: 'late',
    label: 'Telat',
    activeClass: 'bg-[#D97706] text-white border-[#D97706]',
  },
  {
    value: 'excused',
    label: 'Izin',
    activeClass: 'bg-[#2563EB] text-white border-[#2563EB]',
  },
  {
    value: 'absent',
    label: 'Absen',
    activeClass: 'bg-[#DC2626] text-white border-[#DC2626]',
  },
  {
    value: 'unmarked',
    label: '—',
    activeClass: 'bg-[#EFE8D5] text-[#2E385A] border-[#CFC5AE]',
  },
];

const SOURCE_LABELS: Record<SessionAttendanceRecord['source'], string> = {
  manual: 'Manual Admin',
  supabase_sync: 'Sinkron Supabase',
  evaluation: 'Otomatis Evaluasi',
};

export function AdminAttendanceTab({ data, token, onDataUpdated }: AdminAttendanceTabProps) {
  const [selectedDay, setSelectedDay] = useState<number>(1);
  const [selectedSessionId, setSelectedSessionId] = useState<string>('d1-s05');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'IKHWAN' | 'AKHWAT'>('ALL');
  const [groupFilter, setGroupFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | SessionAttendanceStatus>('ALL');
  const [searchText, setSearchText] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const daySessions = useMemo(
    () => RUNDOWN_SESSIONS.filter((s) => s.day === selectedDay),
    [selectedDay]
  );

  const activeSession = useMemo(
    () =>
      RUNDOWN_SESSIONS.find((s) => s.id === selectedSessionId) ||
      daySessions[0] ||
      RUNDOWN_SESSIONS[0],
    [selectedSessionId, daySessions]
  );

  const groups = useMemo(() => {
    return Array.from(
      new Set(data.participants.map((p) => p.group_name).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));
  }, [data.participants]);

  function handleDayChange(day: number) {
    setSelectedDay(day);
    const first = RUNDOWN_SESSIONS.find((s) => s.day === day);
    if (first) setSelectedSessionId(first.id);
  }

  const sessionCounts = useMemo(() => {
    const counts: Record<SessionAttendanceStatus, number> = {
      present: 0,
      late: 0,
      excused: 0,
      absent: 0,
      unmarked: 0,
    };
    for (const p of data.participants) {
      const rec = data.attendanceMap[`${activeSession.id}::${p.id}`];
      counts[rec?.status ?? 'unmarked'] += 1;
    }
    return counts;
  }, [data.participants, data.attendanceMap, activeSession.id]);

  const filteredParticipants = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return data.participants.filter((p) => {
      if (roleFilter !== 'ALL' && p.role_label?.toUpperCase() !== roleFilter) return false;
      if (groupFilter !== 'ALL' && p.group_name !== groupFilter) return false;
      const rec = data.attendanceMap[`${activeSession.id}::${p.id}`];
      const st: SessionAttendanceStatus = rec?.status ?? 'unmarked';
      if (statusFilter !== 'ALL' && st !== statusFilter) return false;
      if (q) {
        return `${p.name} ${p.code} ${p.group_name}`.toLowerCase().includes(q);
      }
      return true;
    });
  }, [data.participants, data.attendanceMap, activeSession.id, roleFilter, groupFilter, statusFilter, searchText]);

  async function setParticipantStatus(
    participantId: string,
    status: SessionAttendanceStatus
  ) {
    setBusyId(participantId);
    setFeedback(null);
    try {
      await updateSessionAttendance(token, {
        session_id: activeSession.id,
        participant_id: participantId,
        status,
        event_id: data.event?.id || '',
      });
      await onDataUpdated();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memperbarui presensi.',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleBulk(mode: 'sync_main_present' | 'mark_all_present' | 'reset_unmarked') {
    setBulkBusy(true);
    setFeedback(null);
    try {
      const updatedCount = await bulkUpdateSessionAttendance(token, {
        session_id: activeSession.id,
        mode,
        role_filter: roleFilter,
        group_filter: groupFilter,
        participants: data.participants,
        event_id: data.event?.id || '',
      });
      await onDataUpdated();
      setFeedback({
        type: 'ok',
        text: `Berhasil memperbarui ${updatedCount} peserta pada sesi "${activeSession.shortTitle || activeSession.activity}".`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menjalankan aksi massal.',
      });
    } finally {
      setBulkBusy(false);
    }
  }

  async function downloadCsv(sessionOnly: boolean) {
    try {
      await downloadAttendanceCsv(
        token,
        data.participants,
        data.attendanceMap,
        sessionOnly ? activeSession.id : undefined
      );
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengunduh file CSV.',
      });
    }
  }

  return (
    <div className="space-y-6">
      {/* Header & Session Picker */}
      <div className="bg-white border border-[#E5DEC9] rounded-xl p-5 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-[#101942]">Presensi per Sesi Rundown</h2>
            <p className="text-xs text-[#5E6786]">
              Terhubung otomatis dengan {data.participants.length} peserta dari tabel{' '}
              <span className="font-mono text-[#1E274E]">participants</span> di Supabase.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => downloadCsv(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#D9D0BA] bg-white text-xs font-medium text-[#101942] hover:bg-[#F3ECD9] cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              CSV Sesi Ini
            </button>
            <button
              type="button"
              onClick={() => downloadCsv(false)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#D9D0BA] bg-white text-xs font-medium text-[#101942] hover:bg-[#F3ECD9] cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              CSV Semua 61 Sesi
            </button>
          </div>
        </div>

        {/* Day tabs + session dropdown */}
        <div className="grid lg:grid-cols-12 gap-3 items-center">
          <div className="lg:col-span-5 flex flex-wrap gap-1 p-1 bg-[#F3ECD9] rounded-lg">
            {RUNDOWN_DAYS.map((d) => (
              <button
                key={d.dayNumber}
                type="button"
                onClick={() => handleDayChange(d.dayNumber)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  selectedDay === d.dayNumber
                    ? 'bg-white text-[#101942] shadow-xs'
                    : 'text-[#4E587A] hover:text-[#101942]'
                }`}
              >
                Hari {d.dayNumber}
              </button>
            ))}
          </div>

          <div className="lg:col-span-7">
            <select
              value={activeSession.id}
              onChange={(e) => setSelectedSessionId(e.target.value)}
              aria-label="Pilih sesi kegiatan rundown"
              className="w-full h-10 px-3 text-sm bg-[#FCF9F2] border border-[#D9D0BA] rounded-lg text-[#101942] focus:outline-none focus:border-[#102380] focus:bg-white"
            >
              {daySessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.time} — {s.activity} ({CATEGORY_LABELS[s.category]})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Selected session metadata & live counters */}
        <div className="border-t border-[#EFE8D5] pt-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1 text-xs text-[#4E587A]">
            <div className="font-semibold text-sm text-[#101942]">
              {activeSession.time} · {activeSession.activity}
            </div>
            <div>
              Ikhwan: {activeSession.venueIkhwan} ({activeSession.officerIkhwan})
              <span aria-hidden="true" className="mx-2 text-[#BFB69F]">
                ·
              </span>
              Akhwat: {activeSession.venueAkhwat} ({activeSession.officerAkhwat})
            </div>
          </div>

          <div className="grid grid-cols-5 gap-3 sm:gap-5 text-center shrink-0">
            <div>
              <div className="text-[11px] text-[#5E6786]">Hadir</div>
              <div className="text-base font-bold font-mono tabular-nums text-[#102380]">
                {sessionCounts.present}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#5E6786]">Telat</div>
              <div className="text-base font-bold font-mono tabular-nums text-[#D97706]">
                {sessionCounts.late}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#5E6786]">Izin</div>
              <div className="text-base font-bold font-mono tabular-nums text-[#2563EB]">
                {sessionCounts.excused}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#5E6786]">Absen</div>
              <div className="text-base font-bold font-mono tabular-nums text-[#DC2626]">
                {sessionCounts.absent}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#5E6786]">Belum</div>
              <div className="text-base font-bold font-mono tabular-nums text-[#64748B]">
                {sessionCounts.unmarked}
              </div>
            </div>
          </div>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg text-sm border ${
            feedback.type === 'ok'
              ? 'bg-[#EEF2FF] border-[#102380]/25 text-[#102380]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Bulk actions & participant filter toolbar */}
      <div className="bg-white border border-[#E5DEC9] rounded-xl overflow-hidden">
        <div className="p-4 border-b border-[#EFE8D5] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleBulk('sync_main_present')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#102380] text-white text-xs font-medium hover:bg-[#0B1A63] disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${bulkBusy ? 'animate-spin' : ''}`} />
                Sinkronkan dari Presensi Utama Supabase
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleBulk('mark_all_present')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D9D0BA] bg-white text-[#101942] text-xs font-medium hover:bg-[#F3ECD9] disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                <CheckCheck className="w-3.5 h-3.5 text-[#102380]" />
                Tandai Semua Filter Hadir
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleBulk('reset_unmarked')}
                className="inline-flex items-center px-3 py-1.5 rounded-lg border border-[#E5DEC9] bg-white text-[#5E6786] text-xs font-medium hover:text-[#101942] hover:bg-[#FBF6EA] disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                Reset Sesi Ini
              </button>
            </div>
            <div className="text-xs text-[#5E6786] font-mono tabular-nums">
              Menampilkan {filteredParticipants.length} peserta
            </div>
          </div>

          <div className="grid sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-4 relative">
              <Search className="w-4 h-4 text-[#6B7491] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Cari nama atau kode..."
                className="w-full h-9 pl-9 pr-3 text-xs bg-[#FCF9F2] border border-[#D9D0BA] rounded-lg text-[#101942] placeholder:text-[#6B7491] focus:outline-none focus:border-[#102380] focus:bg-white"
              />
            </div>
            <div className="sm:col-span-2">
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
                <option value="ALL">Semua Kelas ({groups.length})</option>
                {groups.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-3">
              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as 'ALL' | SessionAttendanceStatus)
                }
                className="w-full h-9 px-2.5 text-xs bg-[#FCF9F2] border border-[#D9D0BA] rounded-lg text-[#101942]"
              >
                <option value="ALL">Semua Status Sesi</option>
                <option value="present">Hadir</option>
                <option value="late">Terlambat</option>
                <option value="excused">Izin</option>
                <option value="absent">Tidak Hadir</option>
                <option value="unmarked">Belum Dicatat</option>
              </select>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-[#F8F2E4] border-b border-[#EAE3D0] z-10 text-[#4E587A]">
              <tr>
                <th className="py-2.5 px-4 w-12 text-right font-semibold">#</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Kode</th>
                <th className="py-2.5 px-3 font-semibold min-w-[200px]">Nama Peserta</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Kelas</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Presensi Utama</th>
                <th className="py-2.5 px-4 font-semibold min-w-[280px]">Status Sesi Ini</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Sumber</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2ECDB]">
              {filteredParticipants.map((p) => {
                const rec = data.attendanceMap[`${activeSession.id}::${p.id}`];
                const currentStatus: SessionAttendanceStatus = rec?.status ?? 'unmarked';
                const isBusy = busyId === p.id;
                return (
                  <tr key={p.id} className="hover:bg-[#FBF6EA] transition-colors">
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#6B7491]">
                      {p.order_number}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-[#1E274E] whitespace-nowrap">
                      {p.code}
                    </td>
                    <td className="py-2.5 px-3 font-medium text-[#101942]">{p.name}</td>
                    <td className="py-2.5 px-3 text-[#4E587A] whitespace-nowrap">
                      {p.group_name} · {p.role_label}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={
                          p.status === 'present'
                            ? 'text-[#15803D] font-medium'
                            : 'text-[#B45309] font-medium'
                        }
                      >
                        {p.status === 'present'
                          ? `Hadir (${p.checked_in_method?.toUpperCase() || 'OK'})`
                          : 'Belum Hadir'}
                      </span>
                    </td>
                    <td className="py-2 px-4">
                      <div className="inline-flex items-center gap-1">
                        {STATUS_OPTIONS.map((opt) => {
                          const active = currentStatus === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              disabled={isBusy}
                              onClick={() => setParticipantStatus(p.id, opt.value)}
                              className={`px-2 py-1 rounded border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                                active
                                  ? opt.activeClass
                                  : 'bg-white border-[#E5DEC9] text-[#4E587A] hover:border-[#A89F88]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-[#5E6786] whitespace-nowrap">
                      {rec ? SOURCE_LABELS[rec.source] : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
