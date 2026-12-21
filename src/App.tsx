import { useCallback, useEffect, useState } from 'react';
import { EvaluationForm } from './components/EvaluationForm.tsx';
import { RundownExplorer } from './components/RundownExplorer.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { fetchEventMeta, type EventMetaResponse } from './lib/dataClient.ts';

type AppView = 'form' | 'rundown' | 'admin';

function GoldWaveUnderline() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 200 12"
      preserveAspectRatio="none"
      className="absolute inset-x-0 -bottom-1 h-2 w-full"
    >
      <path
        d="M2 6.5 C 40 2, 70 9.5, 100 6 C 130 2.5, 160 9, 198 4.5"
        fill="none"
        stroke="#FDD000"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function App() {
  const [view, setView] = useState<AppView>('form');
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [eventMeta, setEventMeta] = useState<EventMetaResponse>({
    event: null,
    connected: false,
    totalParticipants: 0,
    mainPresentCount: 0,
    evaluationsCount: 0,
    lastSyncedAt: null,
  });

  const loadEventMeta = useCallback(async () => {
    try {
      const data = await fetchEventMeta();
      setEventMeta(data);
    } catch {
      // Ignore transient network error on initial load
    }
  }, []);

  useEffect(() => {
    void loadEventMeta();
  }, [loadEventMeta]);

  const navItems: ReadonlyArray<[AppView, string]> = [
    ['form', 'Form Evaluasi'],
    ['rundown', 'Jadwal Rundown'],
    ['admin', 'Dashboard Admin'],
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#FBF6EA] text-[#101942]">
      {/* Attaufiq Royal Navy Header with official white logo & signature gold wave underline */}
      <header className="sticky top-0 z-40 bg-[#102380] border-b border-white/10">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 h-16 md:h-[72px] flex items-center justify-between gap-8">
          {/* Zone 1: Official Attaufiq logo */}
          <button
            type="button"
            onClick={() => setView('form')}
            aria-label="Sekolah Islam Attaufiq — Kembali ke Form Evaluasi"
            className="flex items-center shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#FDD000] rounded"
          >
            <img
              src="/assets/brand/logo-full-white.png"
              alt="Sekolah Islam Attaufiq — PG, TK, SD, SMP, SMA"
              referrerPolicy="no-referrer"
              className="h-9 md:h-10 w-auto object-contain"
            />
          </button>

          {/* Zone 2: Concise single-line navigation links */}
          <nav
            aria-label="Navigasi utama"
            className="hidden md:flex items-center gap-8 text-sm font-medium"
          >
            {navItems.map(([id, label]) => {
              const active = view === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setView(id)}
                  className={`relative px-1 py-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'text-white font-semibold' : 'text-white/80 hover:text-[#FDD000]'
                  }`}
                >
                  {label}
                  {active && <GoldWaveUnderline />}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary Gold CTA button matching attaufiq-website.vercel.app */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setView(view === 'admin' ? 'form' : 'admin')}
              className="px-5 py-2.5 rounded-full text-xs sm:text-sm font-semibold bg-[#FDD000] text-[#102380] hover:bg-[#F5C400] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {view === 'admin' ? 'Buka Form' : 'Masuk Admin'}
            </button>
          </div>
        </div>

        {/* Mobile compact nav row */}
        <nav
          aria-label="Navigasi seluler"
          className="md:hidden flex items-center gap-6 px-4 h-10 border-t border-white/10 bg-[#0B1A63] text-xs font-medium overflow-x-auto"
        >
          {navItems.map(([id, label]) => {
            const active = view === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                className={`relative h-full whitespace-nowrap shrink-0 cursor-pointer border-b-2 transition-colors ${
                  active
                    ? 'border-[#FDD000] text-[#FDD000] font-semibold'
                    : 'border-transparent text-white/80'
                }`}
              >
                {label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="flex-1">
        {view === 'form' && (
          <EvaluationForm
            onSubmitted={loadEventMeta}
            onNavigate={setView}
            eventTitle={eventMeta.event?.title}
            organization={eventMeta.event?.organization}
            totalParticipants={eventMeta.totalParticipants}
            mainPresentCount={eventMeta.mainPresentCount}
            evaluationsCount={eventMeta.evaluationsCount}
          />
        )}
        {view === 'rundown' && <RundownExplorer />}
        {view === 'admin' && (
          <AdminDashboard token={adminToken} onTokenChange={setAdminToken} />
        )}
      </main>

      {/* Attaufiq Navy Footer with official footer logo */}
      <footer className="bg-[#0B1A63] text-white mt-14 border-t border-[#1C35A3]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-8 flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex flex-col sm:flex-row items-center gap-4 text-center sm:text-left">
            <img
              src="/assets/brand/footer-logo.png"
              alt="Sekolah Islam Attaufiq"
              referrerPolicy="no-referrer"
              className="h-10 w-auto object-contain opacity-95"
            />
            <div className="text-xs text-white/80 space-y-0.5 sm:border-l sm:border-white/15 sm:pl-4">
              <div className="font-semibold text-white">
                SMP-SMA Islam Attaufiq Plus Tahfizh
              </div>
              <div>Tahfizh Camp 2026–2027 · 11–14 Rajab 1448 H / 20–23 Desember 2026</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-6 text-xs">
            <a
              href="/assets/aistudio/JADWAL_TAHFIZH_CAMP_26-27-1_c533b64a.pdf"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#FDD000] hover:underline font-medium whitespace-nowrap"
            >
              Dokumen Jadwal Kegiatan (PDF)
            </a>
            <a
              href="https://attaufiq-website.vercel.app/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-white/80 hover:text-white whitespace-nowrap"
            >
              Website Sekolah Attaufiq
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
