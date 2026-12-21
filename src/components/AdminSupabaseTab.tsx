import { useState } from 'react';
import { Check, Copy, RefreshCw } from 'lucide-react';
import { SUPABASE_SQL_MIGRATION } from '../data/rundown.ts';
import { changeAdminPassword, getCachedConnectionMode } from '../lib/dataClient.ts';
import type { AdminOverviewData, AuthStatusResponse } from '../types.ts';

interface AdminSupabaseTabProps {
  data: AdminOverviewData;
  authStatus: AuthStatusResponse;
  token: string;
  onRefreshSupabase: () => Promise<void>;
}

export function AdminSupabaseTab({
  data,
  authStatus,
  token,
  onRefreshSupabase,
}: AdminSupabaseTabProps) {
  const [refreshing, setRefreshing] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [pwFeedback, setPwFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [pwSaving, setPwSaving] = useState(false);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await onRefreshSupabase();
    } finally {
      setRefreshing(false);
    }
  }

  async function handleCopySql() {
    try {
      await navigator.clipboard.writeText(SUPABASE_SQL_MIGRATION);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 2000);
    } catch {
      // Clipboard fallback omitted safely
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwFeedback(null);
    if (newPassword.trim().length < 4) {
      setPwFeedback({ type: 'err', text: 'Password baru minimal 4 karakter.' });
      return;
    }
    setPwSaving(true);
    try {
      await changeAdminPassword(token, newPassword);
      setNewPassword('');
      setPwFeedback({ type: 'ok', text: 'Password admin berhasil diperbarui.' });
    } catch (err) {
      setPwFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengganti password.',
      });
    } finally {
      setPwSaving(false);
    }
  }

  const connectionMode = getCachedConnectionMode();

  const tableRows = [
    {
      name: 'events',
      connected: data.supabaseTables.events,
      info: data.event ? `1 acara aktif: ${data.event.title}` : 'Belum terbaca',
      required: true,
    },
    {
      name: 'participants',
      connected: data.supabaseTables.participants,
      info: `${data.totals.participants} peserta (${data.totals.ikhwan} Ikhwan · ${data.totals.akhwat} Akhwat)`,
      required: true,
    },
    {
      name: 'evaluations',
      connected: data.supabaseTables.evaluations,
      info: data.supabaseTables.evaluations
        ? 'Tersedia di Supabase — sinkronisasi otomatis aktif'
        : 'Opsional — saat ini tersimpan lokal di server (jalankan SQL di bawah untuk sinkron cloud)',
      required: false,
    },
    {
      name: 'session_attendance',
      connected: data.supabaseTables.session_attendance,
      info: data.supabaseTables.session_attendance
        ? 'Tersedia di Supabase — sinkronisasi otomatis aktif'
        : 'Opsional — saat ini tersimpan lokal di server (jalankan SQL di bawah untuk sinkron cloud)',
      required: false,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="bg-white border border-[#E5DEC9] rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-[#101942]">Integrasi Database Supabase</h2>
            <p className="text-xs text-[#5E6786] mt-0.5">
              {connectionMode === 'direct'
                ? 'Mode Cloud Langsung Supabase (Static Hosting)'
                : 'Mode Server API + Cloud Supabase'}
              <span aria-hidden="true" className="mx-2 text-[#BFB69F]">
                ·
              </span>
              Terakhir disinkronkan:{' '}
              <span className="font-mono tabular-nums text-[#1E274E]">
                {new Intl.DateTimeFormat('id-ID', {
                  day: '2-digit',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                  timeZone: 'Asia/Jakarta',
                }).format(new Date(data.lastSyncedAt))}{' '}
                WIB
              </span>
            </p>
          </div>
          <button
            type="button"
            disabled={refreshing}
            onClick={handleRefresh}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#102380] text-white text-xs font-medium hover:bg-[#0B1A63] disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Menyinkronkan...' : 'Sinkronkan Ulang dari Supabase'}
          </button>
        </div>

        <div className="overflow-x-auto border border-[#EAE3D0] rounded-lg">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#F8F2E4] border-b border-[#EAE3D0] text-[#4E587A]">
              <tr>
                <th className="py-2.5 px-4 font-semibold">Tabel</th>
                <th className="py-2.5 px-4 font-semibold">Status</th>
                <th className="py-2.5 px-4 font-semibold">Keterangan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2ECDB]">
              {tableRows.map((row) => (
                <tr key={row.name}>
                  <td className="py-3 px-4 font-mono text-[#101942] font-medium">
                    public.{row.name}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <span
                      className={
                        row.connected
                          ? 'text-[#15803D] font-semibold'
                          : row.required
                          ? 'text-[#DC2626] font-semibold'
                          : 'text-[#64748B] font-medium'
                      }
                    >
                      {row.connected ? 'Terhubung' : row.required ? 'Gagal Terhubung' : 'Belum Dibuat'}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-[#4E587A]">{row.info}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid lg:grid-cols-12 gap-6 items-stretch">
        {/* Attached Flowchart Preview */}
        <div className="lg:col-span-5 bg-white border border-[#E5DEC9] rounded-xl p-5 flex flex-col gap-3">
          <div>
            <h3 className="text-sm font-bold text-[#101942]">Skema Relasi Presensi Supabase</h3>
            <p className="text-xs text-[#5E6786] mt-0.5">
              Diagram referensi tabel <span className="font-mono">participants</span> dan{' '}
              <span className="font-mono">events</span> dari proyek presensi sebelumnya.
            </p>
          </div>
          <div className="rounded-lg overflow-hidden border border-[#EAE3D0] bg-[#141414] flex-1 flex items-center justify-center">
            <img
              src="/assets/aistudio/image_cb2c1dee.png"
              alt="Diagram skema tabel Supabase participants dan events"
              referrerPolicy="no-referrer"
              className="w-full h-auto object-contain"
            />
          </div>
        </div>

        {/* Optional SQL Migration for Cloud Mirroring */}
        <div className="lg:col-span-7 bg-white border border-[#E5DEC9] rounded-xl p-5 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-[#101942]">
                SQL Opsional: Simpan Evaluasi &amp; Presensi Sesi di Cloud Supabase
              </h3>
              <p className="text-xs text-[#5E6786] mt-0.5">
                Salin dan jalankan di Supabase SQL Editor agar seluruh evaluasi dan presensi 61
                sesi ikut tersimpan permanen di proyek Supabase Anda.
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopySql}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#D9D0BA] bg-white text-xs font-medium text-[#101942] hover:bg-[#F3ECD9] cursor-pointer whitespace-nowrap shrink-0"
            >
              {copiedSql ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#102380]" />
                  Tersalin
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Salin SQL
                </>
              )}
            </button>
          </div>
          <pre className="flex-1 bg-[#0B1A63] text-[#EEF2FF] text-[11px] font-mono leading-relaxed p-4 rounded-lg overflow-auto max-h-80">
            <code>{SUPABASE_SQL_MIGRATION}</code>
          </pre>
        </div>
      </div>

      {/* Admin Password Management */}
      <div className="bg-white border border-[#E5DEC9] rounded-xl p-6 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-[#101942]">Keamanan Akses Admin</h3>
          <p className="text-xs text-[#5E6786] mt-0.5">
            {authStatus.source === 'env'
              ? 'Password admin saat ini diatur melalui variabel lingkungan ADMIN_PASSCODE di panel Secrets.'
              : connectionMode === 'direct'
              ? 'Password admin disimpan sebagai hash terenkripsi di browser ini, sedangkan seluruh data evaluasi & presensi tersinkronisasi terpusat di Supabase.'
              : 'Password admin disimpan secara terenkripsi di server. Anda dapat menggantinya di bawah ini.'}
          </p>
        </div>

        {authStatus.source !== 'env' && (
          <form onSubmit={handleChangePassword} className="flex flex-wrap items-center gap-3">
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Password admin baru (min. 4 karakter)"
              className="h-9 px-3 text-xs bg-[#FCF9F2] border border-[#D9D0BA] rounded-lg w-72 text-[#101942] focus:outline-none focus:border-[#102380] focus:bg-white"
            />
            <button
              type="submit"
              disabled={pwSaving}
              className="px-4 py-2 rounded-lg bg-[#101942] text-white text-xs font-medium hover:bg-[#1E274E] disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              {pwSaving ? 'Menyimpan...' : 'Perbarui Password'}
            </button>
            {pwFeedback && (
              <span
                className={`text-xs font-medium ${
                  pwFeedback.type === 'ok' ? 'text-[#15803D]' : 'text-[#DC2626]'
                }`}
              >
                {pwFeedback.text}
              </span>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
