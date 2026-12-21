import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BarChart3,
  CalendarCheck2,
  ClipboardList,
  Database,
  Lock,
  LogOut,
  MessageSquareQuote,
  RefreshCw,
} from 'lucide-react';
import {
  fetchAdminOverview,
  getAdminAuthStatus,
  loginAdmin,
  logoutAdmin,
  setupAdminPassword,
  type ConnectionMode,
} from '../lib/dataClient.ts';
import type { AdminOverviewData, AuthStatusResponse } from '../types.ts';
import { AdminAttendanceTab } from './AdminAttendanceTab.tsx';
import { AdminEvaluationsTab } from './AdminEvaluationsTab.tsx';
import { AdminSupabaseTab } from './AdminSupabaseTab.tsx';

type AdminTab = 'overview' | 'attendance' | 'evaluations' | 'wall' | 'supabase';

interface AdminDashboardProps {
  token: string | null;
  onTokenChange: (token: string | null) => void;
}

const ATTENDANCE_COLORS = {
  qr: '#102380',
  manual: '#00A1E9',
  absent: '#D97706',
};

export function AdminDashboard({ token, onTokenChange }: AdminDashboardProps) {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [connectionMode, setConnectionMode] = useState<ConnectionMode | null>(null);
  const [authLoadError, setAuthLoadError] = useState<string | null>(null);
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [chartRoleFilter, setChartRoleFilter] = useState<'all' | 'compare'>('compare');

  const checkAuthStatus = useCallback(async (): Promise<AuthStatusResponse | null> => {
    setAuthLoadError(null);
    try {
      const status = await getAdminAuthStatus(token, true);
      setConnectionMode(status.mode);
      setAuthStatus({
        configured: status.configured,
        source: status.source,
        authenticated: status.authenticated,
      });
      if (token && !status.authenticated) {
        onTokenChange(null);
      }
      return status;
    } catch (err) {
      setAuthLoadError(
        err instanceof Error
          ? err.message
          : 'Tidak dapat memeriksa status koneksi admin.'
      );
      return null;
    }
  }, [token, onTokenChange]);

  useEffect(() => {
    void checkAuthStatus();
  }, [checkAuthStatus]);

  const fetchOverview = useCallback(
    async (refreshSupabase = false) => {
      if (!token) return;
      setLoadingData(true);
      setDataError(null);
      try {
        const payload = await fetchAdminOverview(token, refreshSupabase);
        setOverview(payload);
      } catch (err) {
        if (err instanceof Error && err.message === 'UNAUTHORIZED') {
          onTokenChange(null);
          setAuthError('Sesi admin berakhir. Silakan masuk kembali.');
          return;
        }
        setDataError(err instanceof Error ? err.message : 'Gagal memuat data.');
      } finally {
        setLoadingData(false);
      }
    },
    [token, onTokenChange]
  );

  useEffect(() => {
    if (token) {
      void fetchOverview(false);
    }
  }, [token, fetchOverview]);

  async function handleSetup(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    if (passwordInput.trim().length < 4) {
      setAuthError('Password admin minimal 4 karakter.');
      return;
    }
    if (passwordInput !== confirmPassword) {
      setAuthError('Konfirmasi password tidak cocok.');
      return;
    }
    setAuthBusy(true);
    try {
      const result = await setupAdminPassword(passwordInput);
      setConnectionMode(result.mode);
      setPasswordInput('');
      setConfirmPassword('');
      setAuthLoadError(null);
      onTokenChange(result.token);
      setAuthStatus({ configured: true, source: result.source, authenticated: true });
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Gagal menyimpan password.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      if (authStatus === null) {
        const latest = await checkAuthStatus();
        if (latest && !latest.configured) {
          setAuthError('Password admin belum dibuat di browser ini. Silakan buat password baru.');
          setAuthBusy(false);
          return;
        }
      }

      const result = await loginAdmin(passwordInput);
      setConnectionMode(result.mode);
      setPasswordInput('');
      setAuthLoadError(null);
      onTokenChange(result.token);
      setAuthStatus({
        configured: true,
        source: result.source,
        authenticated: true,
      });
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Gagal masuk ke dashboard.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    await logoutAdmin(token);
    onTokenChange(null);
    setOverview(null);
  }

  const evaluatableChartData = useMemo(() => {
    if (!overview) return [];
    return overview.sessionAnalytics
      .filter((s) => s.evaluatable)
      .map((s) => ({
        name: s.label.length > 18 ? `${s.label.slice(0, 17)}…` : s.label,
        fullTitle: s.fullTitle,
        day: s.day,
        Semua: s.avgOverall ?? 0,
        Ikhwan: s.avgIkhwan ?? 0,
        Akhwat: s.avgAkhwat ?? 0,
        votes: s.favoriteVotes,
      }));
  }, [overview]);

  const facilityChartData = useMemo(() => {
    if (!overview) return [];
    return overview.facilityAnalytics.map((f) => ({
      name: f.label.length > 26 ? `${f.label.slice(0, 25)}…` : f.label,
      fullLabel: f.label,
      Semua: f.avgOverall ?? 0,
      Ikhwan: f.avgIkhwan ?? 0,
      Akhwat: f.avgAkhwat ?? 0,
    }));
  }, [overview]);

  const groupChartData = useMemo(() => {
    if (!overview) return [];
    return overview.groupAnalytics.map((g) => ({
      name: g.group_name
        .replace(' bin ', ' b. ')
        .replace(' binti ', ' bt. ')
        .replace('As Shiddiq', 'A.S.')
        .slice(0, 18),
      fullName: g.group_name,
      Peserta: g.total,
      Hadir: g.mainPresent,
      Evaluasi: g.evaluationsCount,
    }));
  }, [overview]);

  const pieData = useMemo(() => {
    if (!overview) return [];
    return [
      { name: 'Hadir (QR)', value: overview.totals.qrCount, color: ATTENDANCE_COLORS.qr },
      { name: 'Hadir (Manual)', value: overview.totals.manualCount, color: ATTENDANCE_COLORS.manual },
      { name: 'Belum Hadir', value: overview.totals.mainAbsent, color: ATTENDANCE_COLORS.absent },
    ].filter((d) => d.value > 0);
  }, [overview]);

  const topFavorites = useMemo(() => {
    if (!overview) return [];
    return overview.sessionAnalytics
      .filter((s) => s.evaluatable && s.favoriteVotes > 0)
      .sort((a, b) => b.favoriteVotes - a.favoriteVotes)
      .slice(0, 5);
  }, [overview]);

  const lowestFacilities = useMemo(() => {
    if (!overview) return [];
    return overview.facilityAnalytics
      .filter((f) => f.avgOverall !== null)
      .sort((a, b) => (a.avgOverall ?? 5) - (b.avgOverall ?? 5))
      .slice(0, 3);
  }, [overview]);

  // Auth Gate (Setup on first run, Login afterwards)
  if (!token) {
    const needsSetup = authStatus !== null && !authStatus.configured;
    return (
      <div className="max-w-md mx-auto py-16 px-4">
        <div className="bg-white border border-[#E5DEC9] rounded-2xl p-8 space-y-6">
          <div className="flex items-center justify-between gap-4 border-b border-[#EFE8D5] pb-5">
            <img
              src="/assets/brand/logo-emblem.png"
              alt="Memberi Arti itu Attaufiq"
              referrerPolicy="no-referrer"
              className="h-14 w-auto object-contain"
            />
            <div className="w-10 h-10 rounded-full bg-[#EEF2FF] text-[#102380] flex items-center justify-center shrink-0">
              <Lock className="w-4 h-4" />
            </div>
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-bold text-[#102380]">
              {needsSetup ? 'Buat Password Dashboard Admin' : 'Masuk Dashboard Admin'}
            </h1>
            <p className="text-sm text-[#5E6786] leading-relaxed">
              {needsSetup
                ? connectionMode === 'direct'
                  ? 'Mode Cloud Langsung Supabase aktif. Buat password admin untuk browser ini agar dapat mengelola presensi sesi dan melihat hasil evaluasi yang tersinkronisasi di Supabase.'
                  : 'Akses dashboard panitia belum diamankan. Tetapkan password admin pertama untuk mengelola presensi sesi dan melihat hasil evaluasi peserta.'
                : 'Masukkan password panitia untuk mengakses rekap evaluasi, presensi 61 sesi rundown, dan integrasi Supabase.'}
            </p>
          </div>

          <form onSubmit={needsSetup ? handleSetup : handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="admin-password"
                className="block text-xs font-semibold text-[#1E274E]"
              >
                {needsSetup ? 'Password Admin Baru' : 'Password Admin'}
              </label>
              <input
                id="admin-password"
                type="password"
                required
                minLength={4}
                autoComplete={needsSetup ? 'new-password' : 'current-password'}
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Minimal 4 karakter"
                className="w-full h-10 px-3 text-sm bg-[#FCF9F2] border border-[#D9D0BA] rounded-lg text-[#101942] focus:outline-none focus:border-[#102380] focus:bg-white"
              />
            </div>

            {needsSetup && (
              <div className="space-y-1.5">
                <label
                  htmlFor="admin-password-confirm"
                  className="block text-xs font-semibold text-[#1E274E]"
                >
                  Konfirmasi Password
                </label>
                <input
                  id="admin-password-confirm"
                  type="password"
                  required
                  minLength={4}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Ketik ulang password"
                  className="w-full h-10 px-3 text-sm bg-[#FCF9F2] border border-[#D9D0BA] rounded-lg text-[#101942] focus:outline-none focus:border-[#102380] focus:bg-white"
                />
              </div>
            )}

            {authLoadError && (
              <div
                role="alert"
                className="text-xs text-[#92400E] bg-[#FFFBEB] border border-[#FCD34D] rounded-lg px-3 py-2.5 space-y-1.5"
              >
                <p>{authLoadError}</p>
                <button
                  type="button"
                  onClick={() => void checkAuthStatus()}
                  className="font-semibold underline text-[#102380] cursor-pointer"
                >
                  Coba periksa ulang koneksi
                </button>
              </div>
            )}

            {authError && (
              <div
                role="alert"
                className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3 py-2"
              >
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={authBusy}
              className="w-full h-11 rounded-full bg-[#102380] text-white text-sm font-semibold hover:bg-[#0B1A63] disabled:opacity-60 transition-colors cursor-pointer"
            >
              {authBusy
                ? 'Memproses...'
                : needsSetup
                ? 'Simpan & Buka Dashboard'
                : 'Masuk Dashboard'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: AdminTab; label: string; icon: typeof BarChart3 }> = [
    { id: 'overview', label: 'Ringkasan', icon: BarChart3 },
    { id: 'attendance', label: 'Presensi Sesi', icon: CalendarCheck2 },
    { id: 'evaluations', label: 'Data Evaluasi', icon: ClipboardList },
    { id: 'wall', label: 'Kesan & Pesan', icon: MessageSquareQuote },
    { id: 'supabase', label: 'Integrasi Supabase', icon: Database },
  ];

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* Sidebar Navigation (240px on desktop) */}
        <aside className="w-full lg:w-60 shrink-0 bg-white border border-[#E5DEC9] rounded-xl p-3 space-y-1 lg:sticky lg:top-20">
          <div className="px-3 py-2 text-xs font-semibold text-[#5E6786] border-b border-[#EFE8D5] mb-2">
            Panel Panitia
          </div>
          <nav className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#EEF2FF] text-[#102380]'
                      : 'text-[#4E587A] hover:bg-[#F3ECD9] hover:text-[#101942]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="pt-3 mt-2 border-t border-[#EFE8D5] hidden lg:block space-y-1">
            <button
              type="button"
              disabled={loadingData}
              onClick={() => fetchOverview(true)}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[#4E587A] hover:bg-[#F3ECD9] hover:text-[#101942] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
              Muat Ulang Data
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Keluar Admin
            </button>
          </div>
        </aside>

        {/* Main Content Viewport */}
        <div className="flex-1 min-w-0 w-full space-y-6">
          {dataError && (
            <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] rounded-xl px-4 py-3 text-sm">
              {dataError}
            </div>
          )}

          {!overview ? (
            loadingData || !dataError ? (
              <div className="bg-white border border-[#E5DEC9] rounded-xl p-10 text-center text-sm text-[#5E6786]">
                Memuat analitik peserta dan presensi dari Supabase...
              </div>
            ) : (
              <div className="bg-white border border-[#E5DEC9] rounded-xl p-10 text-center space-y-4">
                <p className="text-sm text-[#5E6786] max-w-lg mx-auto leading-relaxed">
                  Data dashboard belum dapat dimuat. Setelah menambahkan variabel lingkungan di
                  Vercel dan melakukan <span className="font-semibold text-[#101942]">Redeploy</span>,
                  klik tombol di bawah ini untuk mencoba kembali.
                </p>
                <button
                  type="button"
                  onClick={() => void fetchOverview(true)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#102380] text-white text-xs font-semibold hover:bg-[#0B1A63] cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Coba Muat Ulang
                </button>
              </div>
            )
          ) : activeTab === 'overview' ? (
            <div className="space-y-6">
              {/* Top Heading */}
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-[#101942]">
                    Ringkasan Evaluasi &amp; Presensi
                  </h1>
                  <p className="text-xs text-[#5E6786] mt-1">
                    {overview.event?.title || 'Tahfizh Camp 2026'}
                    <span aria-hidden="true" className="mx-2">
                      ·
                    </span>
                    {overview.event?.organization || 'SMP-SMA Islam Attaufiq Plus Tahfizh'}
                  </p>
                </div>
                <div className="flex items-center gap-2 lg:hidden">
                  <button
                    type="button"
                    onClick={() => fetchOverview(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D9D0BA] bg-white text-xs font-medium text-[#101942]"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
                    Sinkron
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#FECACA] bg-white text-xs font-medium text-[#B91C1C]"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Keluar
                  </button>
                </div>
              </div>

              {/* 4-column KPI strip */}
              <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-white border border-[#E5DEC9] rounded-xl p-5 space-y-1.5">
                  <div className="text-xs text-[#5E6786]">Total Peserta Supabase</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-[#101942]">
                    {overview.totals.participants}
                  </div>
                  <div className="text-xs text-[#5E6786] tabular-nums">
                    {overview.totals.ikhwan} Ikhwan · {overview.totals.akhwat} Akhwat
                  </div>
                </div>

                <div className="bg-white border border-[#E5DEC9] rounded-xl p-5 space-y-1.5">
                  <div className="text-xs text-[#5E6786]">Presensi Utama Check-in</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-[#102380]">
                    {overview.totals.mainPresent}
                    <span className="text-sm font-normal text-[#5E6786]">
                      /{overview.totals.participants}
                    </span>
                  </div>
                  <div className="text-xs text-[#5E6786] tabular-nums">
                    {overview.totals.qrCount} QR · {overview.totals.manualCount} Manual ·{' '}
                    {overview.totals.mainAbsent} Belum
                  </div>
                </div>

                <div className="bg-white border border-[#E5DEC9] rounded-xl p-5 space-y-1.5">
                  <div className="text-xs text-[#5E6786]">Evaluasi Masuk</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-[#101942]">
                    {overview.totals.evaluationsCount}
                  </div>
                  <div className="text-xs text-[#5E6786] tabular-nums">
                    Tingkat partisipasi {overview.totals.responseRate.toFixed(1)}%
                  </div>
                </div>

                <div className="bg-white border border-[#E5DEC9] rounded-xl p-5 space-y-1.5">
                  <div className="text-xs text-[#5E6786]">Rata-Rata Kepuasan</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-[#102380]">
                    {overview.totals.avgOverallRating !== null
                      ? `${overview.totals.avgOverallRating.toFixed(1)}/5`
                      : '—'}
                  </div>
                  <div className="text-xs text-[#5E6786] tabular-nums">
                    {overview.totals.npsScore !== null
                      ? `NPS ${overview.totals.npsScore > 0 ? `+${overview.totals.npsScore}` : overview.totals.npsScore}`
                      : 'Menunggu respon pertama'}
                  </div>
                </div>
              </div>

              {/* Row 2: Materi Chart + Attendance Donut */}
              <div className="grid xl:grid-cols-12 gap-5 items-stretch">
                <div className="xl:col-span-8 bg-white border border-[#E5DEC9] rounded-xl p-5 flex flex-col gap-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-[#101942]">
                        Penilaian Rata-Rata per Sesi Materi &amp; Kegiatan
                      </h2>
                      <p className="text-xs text-[#5E6786]">
                        Skala 1–5 untuk 15 sesi inti rundown Tahfizh Camp
                      </p>
                    </div>
                    <div className="flex items-center gap-1 p-1 bg-[#F3ECD9] rounded-lg">
                      <button
                        type="button"
                        onClick={() => setChartRoleFilter('compare')}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                          chartRoleFilter === 'compare'
                            ? 'bg-white text-[#101942] shadow-xs'
                            : 'text-[#4E587A]'
                        }`}
                      >
                        Ikhwan vs Akhwat
                      </button>
                      <button
                        type="button"
                        onClick={() => setChartRoleFilter('all')}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                          chartRoleFilter === 'all'
                            ? 'bg-white text-[#101942] shadow-xs'
                            : 'text-[#4E587A]'
                        }`}
                      >
                        Gabungan
                      </button>
                    </div>
                  </div>

                  {overview.totals.evaluationsCount === 0 ? (
                    <div className="flex-1 min-h-[260px] flex items-center justify-center text-xs text-[#5E6786] border border-dashed border-[#D9D0BA] rounded-lg p-6 text-center">
                      Grafik nilai materi akan muncul otomatis begitu peserta pertama mengirim
                      formulir evaluasi.
                    </div>
                  ) : (
                    <div className="h-[300px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={evaluatableChartData}
                          margin={{ top: 8, right: 12, left: -16, bottom: 56 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#EAE3D0" vertical={false} />
                          <XAxis
                            dataKey="name"
                            angle={-35}
                            textAnchor="end"
                            interval={0}
                            tick={{ fontSize: 10, fill: '#4E587A' }}
                            height={72}
                          />
                          <YAxis
                            domain={[0, 5]}
                            ticks={[0, 1, 2, 3, 4, 5]}
                            tick={{ fontSize: 11, fill: '#5E6786' }}
                          />
                          <Tooltip
                            contentStyle={{
                              borderRadius: '8px',
                              border: '1px solid #E5DEC9',
                              fontSize: '12px',
                            }}
                          />
                          {chartRoleFilter === 'compare' ? (
                            <>
                              <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                              <Bar dataKey="Ikhwan" fill="#102380" radius={[3, 3, 0, 0]} />
                              <Bar dataKey="Akhwat" fill="#00A1E9" radius={[3, 3, 0, 0]} />
                            </>
                          ) : (
                            <Bar dataKey="Semua" fill="#102380" radius={[3, 3, 0, 0]} />
                          )}
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>

                {/* Attendance Donut */}
                <div className="xl:col-span-4 bg-white border border-[#E5DEC9] rounded-xl p-5 flex flex-col gap-4">
                  <div>
                    <h2 className="text-sm font-bold text-[#101942]">
                      Komposisi Presensi Utama
                    </h2>
                    <p className="text-xs text-[#5E6786]">
                      Langsung dari tabel participants Supabase
                    </p>
                  </div>
                  <div className="h-[220px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={pieData}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={56}
                          outerRadius={84}
                          paddingAngle={2}
                        >
                          {pieData.map((entry) => (
                            <Cell key={entry.name} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          contentStyle={{
                            borderRadius: '8px',
                            border: '1px solid #E5DEC9',
                            fontSize: '12px',
                          }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="space-y-2 border-t border-[#EFE8D5] pt-3 text-xs">
                    {pieData.map((item) => (
                      <div key={item.name} className="flex items-center justify-between">
                        <div className="flex items-center gap-2 text-[#2E385A]">
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: item.color }}
                          />
                          <span>{item.name}</span>
                        </div>
                        <span className="font-mono font-semibold tabular-nums text-[#101942]">
                          {item.value} (
                          {overview.totals.participants > 0
                            ? ((item.value / overview.totals.participants) * 100).toFixed(1)
                            : '0'}
                          %)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Row 3: Facility Scores + Class Participation */}
              <div className="grid xl:grid-cols-12 gap-5 items-stretch">
                <div className="xl:col-span-6 bg-white border border-[#E5DEC9] rounded-xl p-5 flex flex-col gap-4">
                  <div>
                    <h2 className="text-sm font-bold text-[#101942]">
                      Evaluasi Fasilitas &amp; Pelayanan
                    </h2>
                    <p className="text-xs text-[#5E6786]">
                      Rata-rata keseluruhan: {overview.totals.avgFacilityRating ?? '—'}/5
                    </p>
                  </div>
                  {overview.totals.evaluationsCount === 0 ? (
                    <div className="flex-1 min-h-[240px] flex items-center justify-center text-xs text-[#5E6786] border border-dashed border-[#D9D0BA] rounded-lg p-6 text-center">
                      Belum ada data penilaian fasilitas.
                    </div>
                  ) : (
                    <div className="h-[280px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={facilityChartData}
                          layout="vertical"
                          margin={{ top: 4, right: 16, left: 16, bottom: 4 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#EAE3D0" horizontal={false} />
                          <XAxis type="number" domain={[0, 5]} tick={{ fontSize: 11, fill: '#5E6786' }} />
                          <YAxis
                            type="category"
                            dataKey="name"
                            width={145}
                            tick={{ fontSize: 10, fill: '#2E385A' }}
                          />
                          <Tooltip
                            contentStyle={{
                              borderRadius: '8px',
                              border: '1px solid #E5DEC9',
                              fontSize: '12px',
                            }}
                          />
                          <Bar dataKey="Semua" fill="#102380" radius={[0, 3, 3, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>

                <div className="xl:col-span-6 bg-white border border-[#E5DEC9] rounded-xl p-5 flex flex-col gap-4">
                  <div>
                    <h2 className="text-sm font-bold text-[#101942]">
                      Kehadiran &amp; Partisipasi Evaluasi per Kelas
                    </h2>
                    <p className="text-xs text-[#5E6786]">
                      {overview.groupAnalytics.length} kelas/kelompok SMP–SMA Attaufiq
                    </p>
                  </div>
                  <div className="h-[280px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={groupChartData}
                        margin={{ top: 8, right: 8, left: -16, bottom: 52 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#EAE3D0" vertical={false} />
                        <XAxis
                          dataKey="name"
                          angle={-35}
                          textAnchor="end"
                          interval={0}
                          tick={{ fontSize: 9.5, fill: '#4E587A' }}
                          height={66}
                        />
                        <YAxis tick={{ fontSize: 11, fill: '#5E6786' }} />
                        <Tooltip
                          contentStyle={{
                            borderRadius: '8px',
                            border: '1px solid #E5DEC9',
                            fontSize: '12px',
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }} />
                        <Bar dataKey="Hadir" fill="#102380" radius={[3, 3, 0, 0]} />
                        <Bar dataKey="Evaluasi" fill="#D97706" radius={[3, 3, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Row 4: Highlights & Per-Class Breakdown Table */}
              <div className="grid xl:grid-cols-12 gap-5 items-stretch">
                <div className="xl:col-span-5 space-y-5">
                  <div className="bg-white border border-[#E5DEC9] rounded-xl p-5 space-y-3">
                    <h3 className="text-sm font-bold text-[#101942]">
                      Sesi Paling Berkesan (Pilihan Peserta)
                    </h3>
                    {topFavorites.length === 0 ? (
                      <p className="text-xs text-[#5E6786]">Belum ada vote sesi favorit.</p>
                    ) : (
                      <div className="divide-y divide-[#F2ECDB] text-xs">
                        {topFavorites.map((s) => (
                          <div key={s.id} className="py-2.5 flex items-center justify-between gap-3">
                            <span className="font-medium text-[#101942]">{s.label}</span>
                            <span className="font-mono tabular-nums text-[#102380] font-semibold whitespace-nowrap">
                              {s.favoriteVotes} suara
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-white border border-[#E5DEC9] rounded-xl p-5 space-y-3">
                    <h3 className="text-sm font-bold text-[#101942]">
                      Prioritas Peningkatan Fasilitas
                    </h3>
                    {lowestFacilities.length === 0 ? (
                      <p className="text-xs text-[#5E6786]">Belum ada data penilaian fasilitas.</p>
                    ) : (
                      <div className="divide-y divide-[#F2ECDB] text-xs">
                        {lowestFacilities.map((f) => (
                          <div key={f.id} className="py-2.5 flex items-center justify-between gap-3">
                            <span className="font-medium text-[#101942]">{f.label}</span>
                            <span className="font-mono tabular-nums text-[#B45309] font-semibold whitespace-nowrap">
                              {f.avgOverall?.toFixed(1)}/5
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="xl:col-span-7 bg-white border border-[#E5DEC9] rounded-xl overflow-hidden flex flex-col">
                  <div className="px-5 py-4 border-b border-[#EFE8D5]">
                    <h3 className="text-sm font-bold text-[#101942]">
                      Rekap Presensi &amp; Evaluasi per Kelas
                    </h3>
                  </div>
                  <div className="overflow-x-auto flex-1">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-[#F8F2E4] border-b border-[#EAE3D0] text-[#4E587A]">
                        <tr>
                          <th className="py-2.5 px-4 font-semibold">Kelas</th>
                          <th className="py-2.5 px-3 font-semibold">Kat.</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Peserta</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Hadir Utama</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Evaluasi</th>
                          <th className="py-2.5 px-4 font-semibold text-right">Skor</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F2ECDB]">
                        {overview.groupAnalytics.map((g) => (
                          <tr key={g.group_name} className="hover:bg-[#FBF6EA]">
                            <td className="py-2.5 px-4 font-medium text-[#101942]">
                              {g.group_name}
                            </td>
                            <td className="py-2.5 px-3 text-[#5E6786]">{g.role_label}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#1E274E]">
                              {g.total}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#102380] font-medium">
                              {g.mainPresent}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#1E274E]">
                              {g.evaluationsCount} ({g.responseRate.toFixed(0)}%)
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-[#101942]">
                              {g.avgRating !== null ? `${g.avgRating.toFixed(1)}` : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          ) : activeTab === 'attendance' ? (
            <AdminAttendanceTab
              data={overview}
              token={token}
              onDataUpdated={() => fetchOverview(false)}
            />
          ) : activeTab === 'evaluations' ? (
            <AdminEvaluationsTab
              data={overview}
              token={token}
              mode="table"
              onDataUpdated={() => fetchOverview(false)}
            />
          ) : activeTab === 'wall' ? (
            <AdminEvaluationsTab
              data={overview}
              token={token}
              mode="wall"
              onDataUpdated={() => fetchOverview(false)}
            />
          ) : (
            <AdminSupabaseTab
              data={overview}
              authStatus={authStatus || { configured: true, source: 'claimed', authenticated: true }}
              token={token}
              onRefreshSupabase={() => fetchOverview(true)}
            />
          )}
        </div>
      </div>
    </div>
  );
}
