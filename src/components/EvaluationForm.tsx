import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  KeyRound,
  LogOut,
  UserCheck,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  EVALUATABLE_SESSIONS,
  FACILITY_ITEMS,
  RUNDOWN_DAYS,
} from '../data/rundown.ts';
import type {
  EvaluationSubmission,
  FacilityRatingEntry,
  PublicParticipantSummary,
  SessionRatingEntry,
} from '../types.ts';
import {
  submitEvaluation,
  verifyParticipantCode,
} from '../lib/dataClient.ts';
import { NpsScale, StarRating } from './RatingControl.tsx';

interface EvaluationFormProps {
  onSubmitted: () => void;
  onNavigate?: (view: 'form' | 'rundown' | 'admin') => void;
  eventTitle?: string;
  organization?: string;
  totalParticipants: number;
  mainPresentCount: number;
  evaluationsCount: number;
}

interface ReceiptState {
  id: string;
  participant_name: string;
  participant_code: string;
  submitted_at: string;
  updated: boolean;
  autoAttendanceMarked: number;
}

const DAY_NAMES: Record<number, string> = {
  1: 'Ahad',
  2: 'Senin',
  3: 'Selasa',
  4: 'Rabu',
};

function createEmptySessionRatings(): Record<string, SessionRatingEntry> {
  const initial: Record<string, SessionRatingEntry> = {};
  for (const s of EVALUATABLE_SESSIONS) {
    initial[s.id] = { attended: true, rating: 0, note: '' };
  }
  return initial;
}

function createEmptyFacilityRatings(): Record<string, FacilityRatingEntry> {
  const initial: Record<string, FacilityRatingEntry> = {};
  for (const f of FACILITY_ITEMS) {
    initial[f.id] = { rating: 0, note: '' };
  }
  return initial;
}

function formatCheckInTime(iso: string | null): string {
  if (!iso) return '—';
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

function isSessionCompleted(entry?: SessionRatingEntry): boolean {
  if (!entry) return false;
  if (!entry.attended) return true;
  return entry.rating >= 1 && entry.rating <= 5;
}

export function EvaluationForm({
  onSubmitted,
  onNavigate,
  eventTitle,
  organization,
  totalParticipants,
  mainPresentCount,
  evaluationsCount,
}: EvaluationFormProps) {
  // Passcode / ID modal state
  const [passcodeInput, setPasscodeInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [selected, setSelected] = useState<PublicParticipantSummary | null>(null);
  const [showPasscodeModal, setShowPasscodeModal] = useState(true);

  // Evaluation form state (initialized at 0 so progress tracks real completion!)
  const [overallRating, setOverallRating] = useState<number>(0);
  const [npsScore, setNpsScore] = useState<number>(-1);
  const [sessionRatings, setSessionRatings] = useState<Record<string, SessionRatingEntry>>(
    createEmptySessionRatings
  );
  const [facilityRatings, setFacilityRatings] = useState<Record<string, FacilityRatingEntry>>(
    createEmptyFacilityRatings
  );
  const [favoriteSessionId, setFavoriteSessionId] = useState<string>(
    EVALUATABLE_SESSIONS[EVALUATABLE_SESSIONS.length - 2]?.id || ''
  );
  const [impressionText, setImpressionText] = useState('');
  const [suggestionText, setSuggestionText] = useState('');
  const [messageText, setMessageText] = useState('');
  const [habitCommitment, setHabitCommitment] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ReceiptState | null>(null);
  const [activeDayFilter, setActiveDayFilter] = useState<number>(1);

  // Per-day progress calculation
  const dayProgress = useMemo(() => {
    return RUNDOWN_DAYS.map((d) => {
      const sessions = EVALUATABLE_SESSIONS.filter((s) => s.day === d.dayNumber);
      const completed = sessions.filter((s) => isSessionCompleted(sessionRatings[s.id])).length;
      const total = sessions.length;
      const pct = total > 0 ? Math.round((completed / total) * 100) : 100;
      return {
        dayNumber: d.dayNumber,
        name: DAY_NAMES[d.dayNumber] || `Hari ${d.dayNumber}`,
        completed,
        total,
        pct,
        isComplete: completed === total,
      };
    });
  }, [sessionRatings]);

  const totalSessionsCompleted = useMemo(
    () => EVALUATABLE_SESSIONS.filter((s) => isSessionCompleted(sessionRatings[s.id])).length,
    [sessionRatings]
  );

  const totalFacilitiesCompleted = useMemo(
    () =>
      FACILITY_ITEMS.filter((f) => {
        const r = facilityRatings[f.id]?.rating ?? 0;
        return r >= 1 && r <= 5;
      }).length,
    [facilityRatings]
  );

  const filteredSessions = useMemo(() => {
    if (activeDayFilter === 0) return EVALUATABLE_SESSIONS;
    return EVALUATABLE_SESSIONS.filter((s) => s.day === activeDayFilter);
  }, [activeDayFilter]);

  function hydrateFromEvaluation(existing: EvaluationSubmission | null) {
    if (!existing) {
      setOverallRating(0);
      setNpsScore(-1);
      setSessionRatings(createEmptySessionRatings());
      setFacilityRatings(createEmptyFacilityRatings());
      setFavoriteSessionId(EVALUATABLE_SESSIONS[EVALUATABLE_SESSIONS.length - 2]?.id || '');
      setImpressionText('');
      setSuggestionText('');
      setMessageText('');
      setHabitCommitment('');
      return;
    }

    const nextSessions = createEmptySessionRatings();
    for (const s of EVALUATABLE_SESSIONS) {
      if (existing.session_ratings[s.id]) {
        nextSessions[s.id] = {
          attended: existing.session_ratings[s.id].attended,
          rating: existing.session_ratings[s.id].rating ?? 0,
          note: existing.session_ratings[s.id].note ?? '',
        };
      }
    }

    const nextFacilities = createEmptyFacilityRatings();
    for (const f of FACILITY_ITEMS) {
      if (existing.facility_ratings[f.id]) {
        nextFacilities[f.id] = {
          rating: existing.facility_ratings[f.id].rating ?? 0,
          note: existing.facility_ratings[f.id].note ?? '',
        };
      }
    }

    setOverallRating(existing.overall_rating || 0);
    setNpsScore(typeof existing.nps_score === 'number' ? existing.nps_score : -1);
    setSessionRatings(nextSessions);
    setFacilityRatings(nextFacilities);
    setFavoriteSessionId(
      existing.favorite_session_id ||
        EVALUATABLE_SESSIONS[EVALUATABLE_SESSIONS.length - 2]?.id ||
        ''
    );
    setImpressionText(existing.impression_text || '');
    setSuggestionText(existing.suggestion_text || '');
    setMessageText(existing.message_text || '');
    setHabitCommitment(existing.habit_commitment || '');
  }

  async function handleVerifyPasscode(e: React.FormEvent) {
    e.preventDefault();
    setVerifyError(null);
    const trimmed = passcodeInput.trim();
    if (trimmed.length < 3) {
      setVerifyError('Masukkan passcode atau ID presensi Anda (contoh: ATQ-100-2FO).');
      return;
    }

    setVerifying(true);
    try {
      const payload = await verifyParticipantCode(trimmed);
      setSelected(payload.participant);
      hydrateFromEvaluation(payload.existingEvaluation ?? null);
      setShowPasscodeModal(false);
      setActiveDayFilter(1);
      setSubmitError(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setVerifyError(
        err instanceof Error ? err.message : 'Gagal memverifikasi passcode/ID.'
      );
    } finally {
      setVerifying(false);
    }
  }

  function updateSession(sessionId: string, patch: Partial<SessionRatingEntry>) {
    setSessionRatings((prev) => ({
      ...prev,
      [sessionId]: {
        ...(prev[sessionId] || { attended: true, rating: 0, note: '' }),
        ...patch,
      },
    }));
  }

  function updateFacility(facilityId: string, patch: Partial<FacilityRatingEntry>) {
    setFacilityRatings((prev) => ({
      ...prev,
      [facilityId]: {
        ...(prev[facilityId] || { rating: 0, note: '' }),
        ...patch,
      },
    }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);

    if (!selected) {
      setShowPasscodeModal(true);
      return;
    }

    // Check if any day still has unrated sessions and guide student directly to that day
    const firstIncompleteDay = dayProgress.find((d) => !d.isComplete);
    if (firstIncompleteDay) {
      const remaining = firstIncompleteDay.total - firstIncompleteDay.completed;
      setActiveDayFilter(firstIncompleteDay.dayNumber);
      setSubmitError(
        `Masih ada ${remaining} sesi pada hari ${firstIncompleteDay.name} yang belum dinilai. Beri bintang (1–5) atau tandai "Tidak Mengikuti" bila berhalangan.`
      );
      document.getElementById('sec-materi')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }

    const firstUnratedFacility = FACILITY_ITEMS.find(
      (f) => (facilityRatings[f.id]?.rating ?? 0) < 1
    );
    if (firstUnratedFacility) {
      setSubmitError(`Mohon beri penilaian untuk fasilitas: ${firstUnratedFacility.label}.`);
      document.getElementById('sec-fasilitas')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }

    if (overallRating < 1 || overallRating > 5) {
      setSubmitError('Mohon berikan Penilaian Keseluruhan Tahfizh Camp (1–5 bintang).');
      document.getElementById('sec-kesan')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }

    if (npsScore < 0 || npsScore > 10) {
      setSubmitError('Mohon pilih tingkat rekomendasi acara (skala 0–10).');
      document.getElementById('sec-kesan')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }

    if (impressionText.trim().length < 5) {
      setSubmitError('Mohon tulis kesan Anda selama Tahfizh Camp minimal 5 karakter.');
      document.getElementById('sec-kesan')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }

    setSubmitting(true);
    try {
      const payload = await submitEvaluation({
        participant_id: selected.id,
        participant_code: selected.code,
        overall_rating: overallRating,
        nps_score: npsScore,
        session_ratings: sessionRatings,
        facility_ratings: facilityRatings,
        favorite_session_id: favoriteSessionId,
        impression_text: impressionText.trim(),
        suggestion_text: suggestionText.trim(),
        message_text: messageText.trim(),
        habit_commitment: habitCommitment.trim(),
      });

      setReceipt(payload);
      onSubmitted();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Terjadi kesalahan saat menyimpan.');
    } finally {
      setSubmitting(false);
    }
  }

  function switchParticipant() {
    setSelected(null);
    setReceipt(null);
    setPasscodeInput('');
    setVerifyError(null);
    setSubmitError(null);
    setShowPasscodeModal(true);
  }

  // Receipt screen after successful submit
  if (receipt) {
    return (
      <section className="max-w-2xl mx-auto py-12 px-4 sm:px-6">
        <div className="bg-white border border-[#E5DEC9] rounded-2xl p-8 space-y-6">
          <div className="flex items-center justify-between gap-4 border-b border-[#EFE8D5] pb-5">
            <img
              src="/assets/brand/logo-emblem.png"
              alt="Memberi Arti itu Attaufiq"
              referrerPolicy="no-referrer"
              className="h-14 w-auto object-contain"
            />
            <div className="w-11 h-11 rounded-full bg-[#102380] text-[#FDD000] flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-6 h-6" />
            </div>
          </div>
          <div className="space-y-2">
            <h1 className="text-2xl font-bold tracking-tight text-[#102380]">
              Jazakumullahu Khairan, Evaluasi Berhasil Tersimpan
            </h1>
            <p className="text-[15px] leading-relaxed text-[#4E587A]">
              {receipt.updated
                ? 'Pembaruan evaluasi Anda telah berhasil disimpan dan langsung memperbarui ringkasan dashboard panitia.'
                : 'Terima kasih atas penilaian, kesan, dan pesan Anda. Data telah otomatis terhubung dengan presensi peserta.'}
            </p>
          </div>

          <dl className="divide-y divide-[#EFE8D5] border-t border-b border-[#EFE8D5] text-sm">
            <div className="py-3 flex justify-between gap-4">
              <dt className="text-[#5E6786]">Nama Peserta</dt>
              <dd className="font-semibold text-[#101942] text-right">{receipt.participant_name}</dd>
            </div>
            <div className="py-3 flex justify-between gap-4">
              <dt className="text-[#5E6786]">Passcode / Kode</dt>
              <dd className="font-mono text-[#102380] font-medium tabular-nums">
                {receipt.participant_code}
              </dd>
            </div>
            <div className="py-3 flex justify-between gap-4">
              <dt className="text-[#5E6786]">Kehadiran Sesi Tercatat Otomatis</dt>
              <dd className="font-mono text-[#102380] font-semibold tabular-nums">
                {receipt.autoAttendanceMarked} sesi
              </dd>
            </div>
            <div className="py-3 flex justify-between gap-4">
              <dt className="text-[#5E6786]">Waktu Pengiriman</dt>
              <dd className="font-mono text-[#4E587A] tabular-nums">
                {formatCheckInTime(receipt.submitted_at)} WIB
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={switchParticipant}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#102380] text-white text-sm font-semibold hover:bg-[#0B1A63] transition-colors cursor-pointer whitespace-nowrap"
            >
              Isi Evaluasi Peserta Lain
              <ArrowRight className="w-4 h-4 text-[#FDD000]" />
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-10 pb-6 relative">
      {/* PASSCODE / ID VERIFICATION POPUP MODAL */}
      {showPasscodeModal && (
        <div
          className="fixed inset-0 z-50 bg-[#0B1A63]/70 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="passcode-modal-title"
        >
          <div className="w-full max-w-md bg-white border border-[#E5DEC9] rounded-2xl shadow-2xl overflow-hidden">
            <div className="bg-[#102380] px-6 py-5 flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <div className="text-xs font-medium text-[#FDD000]">
                  Verifikasi Identitas Peserta
                </div>
                <h2 id="passcode-modal-title" className="text-lg font-bold text-white">
                  Masukkan Passcode / ID Presensi
                </h2>
              </div>
              <div className="w-10 h-10 rounded-full bg-white/10 text-[#FDD000] flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
            </div>

            <form onSubmit={handleVerifyPasscode} className="p-6 space-y-5">
              <div className="flex items-center gap-4">
                <img
                  src="/assets/brand/logo-emblem.png"
                  alt="Memberi Arti itu Attaufiq"
                  referrerPolicy="no-referrer"
                  className="h-12 w-auto object-contain shrink-0"
                />
                <p className="text-xs leading-relaxed text-[#4E587A]">
                  Masukkan kode yang tertera pada kartu presensi kedatangan Anda agar formulir
                  langsung diarahkan ke nama &amp; kelas Anda secara tepat.
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="participant-passcode"
                  className="block text-xs font-semibold text-[#101942]"
                >
                  Passcode / ID Peserta
                </label>
                <input
                  id="participant-passcode"
                  type="text"
                  autoFocus
                  required
                  value={passcodeInput}
                  onChange={(e) => {
                    setPasscodeInput(e.target.value);
                    if (verifyError) setVerifyError(null);
                  }}
                  placeholder="Contoh: ATQ-100-2FO"
                  className="w-full h-12 px-4 text-center text-base font-mono font-semibold tracking-wider uppercase bg-[#FCF9F2] border-2 border-[#D9D0BA] rounded-xl text-[#102380] placeholder:text-[#8F96AB] placeholder:font-normal placeholder:normal-case placeholder:tracking-normal focus:outline-none focus:border-[#102380] focus:bg-white transition-colors"
                />
                <p className="text-[11px] text-[#5E6786] text-center">
                  Dapat menggunakan kode badge (mis. <span className="font-mono">ATQ-100-2FO</span>)
                  maupun ID peserta (<span className="font-mono">pst_...</span>)
                </p>
              </div>

              {verifyError && (
                <div
                  role="alert"
                  className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3 py-2.5 text-center"
                >
                  {verifyError}
                </div>
              )}

              <button
                type="submit"
                disabled={verifying}
                className="w-full h-11 rounded-full bg-[#102380] text-white text-sm font-semibold hover:bg-[#0B1A63] disabled:opacity-60 transition-colors cursor-pointer inline-flex items-center justify-center gap-2"
              >
                {verifying ? 'Memverifikasi...' : 'Lanjutkan ke Form Evaluasi'}
                {!verifying && <ArrowRight className="w-4 h-4 text-[#FDD000]" />}
              </button>

              {onNavigate && (
                <div className="pt-3 border-t border-[#EFE8D5] flex items-center justify-center gap-6 text-xs">
                  <button
                    type="button"
                    onClick={() => onNavigate('rundown')}
                    className="text-[#4E587A] hover:text-[#102380] font-medium cursor-pointer"
                  >
                    Lihat Jadwal Rundown
                  </button>
                  <span aria-hidden="true" className="text-[#D2C9B2]">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('admin')}
                    className="text-[#102380] hover:underline font-semibold cursor-pointer"
                  >
                    Masuk Panel Admin
                  </button>
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* Branded Royal Navy Hero Banner echoing attaufiq-website.vercel.app */}
      <section className="relative overflow-hidden bg-[#102380] text-white">
        <img
          src="/assets/brand/hero-tahfizh.jpg"
          alt="Santri Attaufiq pada kegiatan Tahfizh"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-center opacity-55"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{
            backgroundImage:
              'linear-gradient(105deg, rgba(16,35,128,0.95) 0%, rgba(16,35,128,0.82) 52%, rgba(11,26,99,0.72) 100%)',
          }}
        />
        <svg
          aria-hidden="true"
          viewBox="0 0 1200 320"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 w-full h-full hidden md:block opacity-70"
        >
          <path
            d="M720,330 C820,250 960,185 1190,20"
            fill="none"
            stroke="#FDD000"
            strokeWidth="1.4"
            strokeOpacity="0.65"
          />
          <circle cx="940" cy="192" r="4" fill="#FDD000" />
          <circle cx="1075" cy="96" r="2.8" fill="#00A1E9" />
        </svg>

        <div className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 grid lg:grid-cols-12 gap-8 items-end">
          <div className="lg:col-span-8 space-y-3">
            <div className="text-xs font-medium text-[#FDD000]">
              {organization || 'SMP-SMA Islam Attaufiq Plus Tahfizh'}
              <span aria-hidden="true" className="mx-2 text-white/40">
                ·
              </span>
              <span className="text-white/85">11–14 Rajab 1448 H / 20–23 Desember 2026</span>
            </div>
            <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white leading-[1.12]">
              {selected
                ? `Ahlan wa Sahlan, ${selected.name.split(' ')[0]}`
                : `Evaluasi & Kesan Peserta ${eventTitle || 'Tahfizh Camp 2026'}`}
            </h1>
            <p className="text-[15px] leading-relaxed text-white/85 max-w-2xl">
              {selected
                ? `Selamat mengisi evaluasi ${eventTitle || 'Tahfizh Camp 2026'}. Pastikan progres setiap hari (Ahad, Senin, Selasa, Rabu) terisi lengkap sebelum dikirim.`
                : 'Masukkan passcode/ID presensi kedatangan Anda untuk membuka formulir evaluasi sesuai nama dan kelas Anda.'}
            </p>
          </div>

          <div className="lg:col-span-4 grid grid-cols-3 gap-4 border-t lg:border-t-0 lg:border-l border-white/20 pt-5 lg:pt-0 lg:pl-7">
            <div>
              <div className="text-xs text-white/75">Peserta</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-white mt-0.5">
                {totalParticipants || '—'}
              </div>
            </div>
            <div>
              <div className="text-xs text-white/75">Hadir Utama</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-[#FDD000] mt-0.5">
                {mainPresentCount || '—'}
              </div>
            </div>
            <div>
              <div className="text-xs text-white/75">Terevaluasi</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-[#7DD3FC] mt-0.5">
                {evaluationsCount}
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
        <form onSubmit={handleSubmit} className="space-y-12">
          {/* SECTION 01: VERIFIED IDENTITY */}
          <section id="sec-identitas" className="grid lg:grid-cols-12 gap-6 lg:gap-10">
            <div className="lg:col-span-4 space-y-2">
              <h2 className="text-lg font-bold text-[#101942]">01. Identitas Peserta</h2>
              <p className="text-sm text-[#5E6786] leading-relaxed">
                Identitas dikunci berdasarkan passcode/ID presensi kedatangan agar tidak terjadi
                kesalahan pemilihan nama.
              </p>
            </div>

            <div className="lg:col-span-8">
              {selected ? (
                <div className="bg-white border border-[#102380]/30 rounded-xl p-5 space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-lg bg-[#EEF2FF] text-[#102380] flex items-center justify-center shrink-0 mt-0.5">
                        <UserCheck className="w-5 h-5" />
                      </div>
                      <div className="space-y-1">
                        <div className="font-bold text-[16px] text-[#101942]">
                          {selected.name}
                        </div>
                        <div className="text-xs text-[#4E587A] flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-mono font-semibold text-[#102380]">
                            {selected.code}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{selected.group_name}</span>
                          <span aria-hidden="true">·</span>
                          <span>{selected.role_label}</span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={switchParticipant}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4E587A] hover:text-[#102380] px-3 py-1.5 rounded-lg border border-[#E5DEC9] hover:bg-[#FBF6EA] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Ganti ID
                    </button>
                  </div>

                  <div className="border-t border-[#EFE8D5] pt-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="text-[#4E587A]">
                      Status presensi utama:{' '}
                      <span
                        className={
                          selected.status === 'present'
                            ? 'font-semibold text-[#15803D]'
                            : 'font-semibold text-[#B45309]'
                        }
                      >
                        {selected.status === 'present'
                          ? `Hadir (${selected.checked_in_method?.toUpperCase() || 'TERCATAT'})`
                          : 'Belum check-in utama'}
                      </span>
                      {selected.checked_in_at && (
                        <span className="text-[#5E6786] ml-2 font-mono tabular-nums">
                          {formatCheckInTime(selected.checked_in_at)} WIB
                        </span>
                      )}
                    </div>
                    {selected.has_evaluated && (
                      <span className="text-[#B45309] font-medium">
                        Data evaluasi sebelumnya dimuat — kirim ulang untuk memperbarui.
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="bg-white border border-dashed border-[#D2C9B2] rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="text-sm text-[#4E587A]">
                    Belum ada identitas terverifikasi. Masukkan passcode/ID presensi kedatangan
                    untuk memulai.
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPasscodeModal(true)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#102380] text-white text-xs font-semibold hover:bg-[#0B1A63] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-[#FDD000]" />
                    Masukkan Passcode
                  </button>
                </div>
              )}
            </div>
          </section>

          <hr className="border-[#E5DEC9]" />

          {/* SECTION 02: PENILAIAN MATERI & KEGIATAN RUNDOWN */}
          <section id="sec-materi" className="space-y-6">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-[#101942]">
                  02. Penilaian Materi &amp; Kegiatan
                </h2>
                <p className="text-sm text-[#5E6786] max-w-2xl">
                  Pilih hari untuk menilai setiap sesi. Progres di bawah nama hari menunjukkan
                  sesi yang sudah dinilai atau ditandai tidak mengikuti.
                </p>
              </div>
              <div className="text-xs font-semibold tabular-nums whitespace-nowrap text-[#102380]">
                Total selesai: <span className="font-mono">{totalSessionsCompleted}/{EVALUATABLE_SESSIONS.length}</span> sesi
              </div>
            </div>

            {/* Day selector buttons using FULL DAY NAMES + PROGRESS BAR underneath */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              {dayProgress.map((dp) => {
                const isActive = activeDayFilter === dp.dayNumber;
                return (
                  <button
                    key={dp.dayNumber}
                    type="button"
                    onClick={() => setActiveDayFilter(dp.dayNumber)}
                    className={`text-left px-4 py-3 rounded-xl border transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#102380] border-[#102380] text-white'
                        : 'bg-white border-[#E5DEC9] text-[#101942] hover:border-[#102380]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold">{dp.name}</span>
                      {dp.isComplete && (
                        <Check
                          className={`w-4 h-4 shrink-0 ${
                            isActive ? 'text-[#FDD000]' : 'text-[#15803D]'
                          }`}
                        />
                      )}
                    </div>
                    <div
                      className={`text-[11px] font-mono tabular-nums mt-1 ${
                        isActive
                          ? dp.isComplete
                            ? 'text-[#FDD000]'
                            : 'text-white/80'
                          : dp.isComplete
                          ? 'text-[#15803D] font-semibold'
                          : 'text-[#B45309] font-medium'
                      }`}
                    >
                      {dp.completed}/{dp.total} terisi
                      {dp.completed < dp.total ? ` (${dp.total - dp.completed} belum)` : ''}
                    </div>
                    <div
                      className={`h-1.5 rounded-full mt-2 overflow-hidden ${
                        isActive ? 'bg-white/20' : 'bg-[#EFE8D5]'
                      }`}
                    >
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          isActive
                            ? 'bg-[#FDD000]'
                            : dp.isComplete
                            ? 'bg-[#15803D]'
                            : 'bg-[#102380]'
                        }`}
                        style={{ width: `${dp.pct}%` }}
                      />
                    </div>
                  </button>
                );
              })}

              {/* Semua Hari button */}
              <button
                type="button"
                onClick={() => setActiveDayFilter(0)}
                className={`text-left px-4 py-3 rounded-xl border transition-colors cursor-pointer col-span-2 sm:col-span-1 ${
                  activeDayFilter === 0
                    ? 'bg-[#102380] border-[#102380] text-white'
                    : 'bg-white border-[#E5DEC9] text-[#101942] hover:border-[#102380]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold">Semua Hari</span>
                  {totalSessionsCompleted === EVALUATABLE_SESSIONS.length && (
                    <Check
                      className={`w-4 h-4 shrink-0 ${
                        activeDayFilter === 0 ? 'text-[#FDD000]' : 'text-[#15803D]'
                      }`}
                    />
                  )}
                </div>
                <div
                  className={`text-[11px] font-mono tabular-nums mt-1 ${
                    activeDayFilter === 0 ? 'text-[#FDD000]' : 'text-[#5E6786]'
                  }`}
                >
                  {totalSessionsCompleted}/{EVALUATABLE_SESSIONS.length} terisi
                </div>
                <div
                  className={`h-1.5 rounded-full mt-2 overflow-hidden ${
                    activeDayFilter === 0 ? 'bg-white/20' : 'bg-[#EFE8D5]'
                  }`}
                >
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      activeDayFilter === 0
                        ? 'bg-[#FDD000]'
                        : totalSessionsCompleted === EVALUATABLE_SESSIONS.length
                        ? 'bg-[#15803D]'
                        : 'bg-[#102380]'
                    }`}
                    style={{
                      width: `${Math.round(
                        (totalSessionsCompleted / EVALUATABLE_SESSIONS.length) * 100
                      )}%`,
                    }}
                  />
                </div>
              </button>
            </div>

            {/* Session Rating List */}
            <div className="divide-y divide-[#E5DEC9] bg-white rounded-xl border border-[#E5DEC9] px-5">
              {filteredSessions.map((session) => {
                const entry = sessionRatings[session.id] || {
                  attended: true,
                  rating: 0,
                  note: '',
                };
                const complete = isSessionCompleted(entry);
                const dayName = DAY_NAMES[session.day] || `Hari ${session.day}`;
                return (
                  <div key={session.id} className="py-5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="text-xs text-[#5E6786] flex flex-wrap items-center gap-x-2 tabular-nums">
                          <span className="font-semibold text-[#102380]">{dayName}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[#1E274E]">{session.time}</span>
                          <span aria-hidden="true">·</span>
                          <span>{CATEGORY_LABELS[session.category]}</span>
                          {!complete && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#B45309] font-semibold">Belum dinilai</span>
                            </>
                          )}
                        </div>
                        <h3 className="text-[15px] font-semibold text-[#101942] leading-snug">
                          {session.activity}
                        </h3>
                      </div>

                      <button
                        type="button"
                        onClick={() => updateSession(session.id, { attended: !entry.attended })}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border transition-colors shrink-0 cursor-pointer whitespace-nowrap ${
                          entry.attended
                            ? 'bg-[#EEF2FF] border-[#102380]/30 text-[#102380]'
                            : 'bg-white border-[#D9D0BA] text-[#5E6786] hover:bg-[#FBF6EA]'
                        }`}
                      >
                        {entry.attended ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            Mengikuti
                          </>
                        ) : (
                          'Tidak Mengikuti'
                        )}
                      </button>
                    </div>

                    {entry.attended && (
                      <div className="space-y-2.5 pt-1">
                        <StarRating
                          value={entry.rating}
                          onChange={(rating) => updateSession(session.id, { rating })}
                          size="sm"
                          ariaLabel={`Nilai sesi ${session.activity}`}
                        />
                        <input
                          type="text"
                          maxLength={400}
                          value={entry.note || ''}
                          onChange={(e) => updateSession(session.id, { note: e.target.value })}
                          placeholder="Catatan singkat untuk sesi ini (opsional)"
                          className="w-full h-9 px-3 text-xs bg-[#FCF9F2] border border-[#E5DEC9] rounded-md text-[#101942] placeholder:text-[#6B7491] focus:outline-none focus:border-[#102380] focus:bg-white transition-colors"
                        />
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Step between days smoothly */}
              {activeDayFilter >= 1 && activeDayFilter <= 4 && (
                <div className="py-4 flex items-center justify-between gap-3 text-xs">
                  {activeDayFilter > 1 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveDayFilter(activeDayFilter - 1);
                        document.getElementById('sec-materi')?.scrollIntoView({ behavior: 'smooth' });
                      }}
                      className="inline-flex items-center gap-1.5 font-medium text-[#4E587A] hover:text-[#102380] cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Hari {DAY_NAMES[activeDayFilter - 1]}
                    </button>
                  ) : (
                    <span />
                  )}

                  {activeDayFilter < 4 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveDayFilter(activeDayFilter + 1);
                        document.getElementById('sec-materi')?.scrollIntoView({ behavior: 'smooth' });
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#EEF2FF] text-[#102380] font-semibold hover:bg-[#102380] hover:text-white transition-colors cursor-pointer"
                    >
                      Lanjut ke {DAY_NAMES[activeDayFilter + 1]}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        document
                          .getElementById('sec-fasilitas')
                          ?.scrollIntoView({ behavior: 'smooth' })
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#EEF2FF] text-[#102380] font-semibold hover:bg-[#102380] hover:text-white transition-colors cursor-pointer"
                    >
                      Lanjut ke Fasilitas
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>

          <hr className="border-[#E5DEC9]" />

          {/* SECTION 03: PENILAIAN FASILITAS & PELAYANAN */}
          <section id="sec-fasilitas" className="grid lg:grid-cols-12 gap-6 lg:gap-10">
            <div className="lg:col-span-4 space-y-2">
              <h2 className="text-lg font-bold text-[#101942]">
                03. Fasilitas &amp; Pelayanan
              </h2>
              <p className="text-sm text-[#5E6786] leading-relaxed">
                Evaluasi kenyamanan tempat ibadah, kelas, ruang istirahat, sanitasi, konsumsi,
                serta pendampingan panitia dan OSIS.
              </p>
              <div
                className={`text-xs font-mono font-semibold tabular-nums pt-1 ${
                  totalFacilitiesCompleted === FACILITY_ITEMS.length
                    ? 'text-[#15803D]'
                    : 'text-[#B45309]'
                }`}
              >
                {totalFacilitiesCompleted}/{FACILITY_ITEMS.length} fasilitas terisi
              </div>
            </div>

            <div className="lg:col-span-8 divide-y divide-[#E5DEC9] bg-white rounded-xl border border-[#E5DEC9] px-5">
              {FACILITY_ITEMS.map((item) => {
                const entry = facilityRatings[item.id] || { rating: 0, note: '' };
                return (
                  <div key={item.id} className="py-5 space-y-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-[15px] font-semibold text-[#101942]">{item.label}</h3>
                        {entry.rating < 1 && (
                          <span className="text-[11px] font-semibold text-[#B45309]">
                            Belum dinilai
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#5E6786]">{item.description}</p>
                    </div>
                    <StarRating
                      value={entry.rating}
                      onChange={(rating) => updateFacility(item.id, { rating })}
                      size="sm"
                      ariaLabel={`Nilai fasilitas ${item.label}`}
                    />
                    <input
                      type="text"
                      maxLength={400}
                      value={entry.note || ''}
                      onChange={(e) => updateFacility(item.id, { note: e.target.value })}
                      placeholder="Saran spesifik fasilitas ini (opsional)"
                      className="w-full h-9 px-3 text-xs bg-[#FCF9F2] border border-[#E5DEC9] rounded-md text-[#101942] placeholder:text-[#6B7491] focus:outline-none focus:border-[#102380] focus:bg-white transition-colors"
                    />
                  </div>
                );
              })}
            </div>
          </section>

          <hr className="border-[#E5DEC9]" />

          {/* SECTION 04: KESAN, PESAN & KOMITMEN 30 HARI */}
          <section id="sec-kesan" className="grid lg:grid-cols-12 gap-6 lg:gap-10">
            <div className="lg:col-span-4 space-y-2">
              <h2 className="text-lg font-bold text-[#101942]">
                04. Kesan, Pesan &amp; Komitmen
              </h2>
              <p className="text-sm text-[#5E6786] leading-relaxed">
                Bagikan pengalaman paling berkesan dan harapanmu agar Tahfizh Camp berikutnya lebih
                bermakna.
              </p>
            </div>

            <div className="lg:col-span-8 bg-white rounded-xl border border-[#E5DEC9] p-6 space-y-6">
              <div className="space-y-2">
                <label className="block text-sm font-semibold text-[#101942]">
                  Penilaian Keseluruhan Tahfizh Camp 2026–2027{' '}
                  <span className="text-[#B91C1C]">*</span>
                </label>
                <StarRating
                  value={overallRating}
                  onChange={setOverallRating}
                  size="md"
                  ariaLabel="Penilaian keseluruhan acara"
                />
              </div>

              <div className="space-y-2">
                <label className="block text-sm font-semibold text-[#101942]">
                  Seberapa besar kemungkinan kamu merekomendasikan Tahfizh Camp ini?{' '}
                  <span className="text-[#B91C1C]">*</span>
                </label>
                <NpsScale value={npsScore} onChange={setNpsScore} />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="favorite-session"
                  className="block text-sm font-semibold text-[#101942]"
                >
                  Sesi Paling Berkesan
                </label>
                <select
                  id="favorite-session"
                  value={favoriteSessionId}
                  onChange={(e) => setFavoriteSessionId(e.target.value)}
                  className="w-full h-10 px-3 text-sm bg-[#FCF9F2] border border-[#D9D0BA] rounded-lg text-[#101942] focus:outline-none focus:border-[#102380] focus:bg-white transition-colors"
                >
                  {EVALUATABLE_SESSIONS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {DAY_NAMES[s.day]} · {s.time} — {s.shortTitle || s.activity}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="impression-text"
                  className="block text-sm font-semibold text-[#101942]"
                >
                  Kesan Selama Mengikuti Tahfizh Camp <span className="text-[#B91C1C]">*</span>
                </label>
                <textarea
                  id="impression-text"
                  rows={4}
                  required
                  minLength={5}
                  maxLength={1500}
                  value={impressionText}
                  onChange={(e) => setImpressionText(e.target.value)}
                  placeholder="Ceritakan pengalaman, momen, atau pelajaran paling berkesan selama 4 hari..."
                  className="w-full p-3 text-sm bg-[#FCF9F2] border border-[#D9D0BA] rounded-lg text-[#101942] placeholder:text-[#6B7491] focus:outline-none focus:border-[#102380] focus:bg-white transition-colors"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="suggestion-text"
                    className="block text-sm font-semibold text-[#101942]"
                  >
                    Saran &amp; Masukan Perbaikan
                  </label>
                  <textarea
                    id="suggestion-text"
                    rows={3}
                    maxLength={1500}
                    value={suggestionText}
                    onChange={(e) => setSuggestionText(e.target.value)}
                    placeholder="Apa yang perlu ditingkatkan untuk acara berikutnya?"
                    className="w-full p-3 text-sm bg-[#FCF9F2] border border-[#D9D0BA] rounded-lg text-[#101942] placeholder:text-[#6B7491] focus:outline-none focus:border-[#102380] focus:bg-white transition-colors"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="message-text"
                    className="block text-sm font-semibold text-[#101942]"
                  >
                    Pesan untuk Ayah/Bunda, OSIS &amp; Teman
                  </label>
                  <textarea
                    id="message-text"
                    rows={3}
                    maxLength={1500}
                    value={messageText}
                    onChange={(e) => setMessageText(e.target.value)}
                    placeholder="Sampaikan apresiasi, ucapan terima kasih, atau salam..."
                    className="w-full p-3 text-sm bg-[#FCF9F2] border border-[#D9D0BA] rounded-lg text-[#101942] placeholder:text-[#6B7491] focus:outline-none focus:border-[#102380] focus:bg-white transition-colors"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="habit-commitment"
                  className="block text-sm font-semibold text-[#101942]"
                >
                  Komitmen 30-Days Qur&apos;anic Habit
                </label>
                <input
                  id="habit-commitment"
                  type="text"
                  maxLength={1000}
                  value={habitCommitment}
                  onChange={(e) => setHabitCommitment(e.target.value)}
                  placeholder="Contoh: Murojaah 1 juz/hari dan tilawah 1 lembar setelah Subuh"
                  className="w-full h-10 px-3 text-sm bg-[#FCF9F2] border border-[#D9D0BA] rounded-lg text-[#101942] placeholder:text-[#6B7491] focus:outline-none focus:border-[#102380] focus:bg-white transition-colors"
                />
              </div>

              {submitError && (
                <div
                  role="alert"
                  className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-4 py-3"
                >
                  {submitError}
                </div>
              )}

              <div className="pt-2 flex flex-wrap items-center justify-between gap-4 border-t border-[#EFE8D5]">
                <button
                  type="button"
                  onClick={() =>
                    document.getElementById('sec-identitas')?.scrollIntoView({ behavior: 'smooth' })
                  }
                  className="inline-flex items-center gap-1.5 text-sm text-[#4E587A] hover:text-[#102380] cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Kembali ke Identitas
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 px-7 py-2.5 rounded-full bg-[#102380] text-white text-sm font-semibold hover:bg-[#0B1A63] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {submitting ? 'Menyimpan Evaluasi...' : 'Kirim Evaluasi'}
                  <ArrowRight className="w-4 h-4 text-[#FDD000]" />
                </button>
              </div>
            </div>
          </section>
        </form>
      </div>
    </div>
  );
}
