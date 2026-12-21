import {
  EVALUATABLE_SESSIONS,
  FACILITY_ITEMS,
  RUNDOWN_SESSIONS,
} from '../data/rundown.ts';
import type {
  AdminOverviewData,
  EvaluationSubmission,
  PublicRundownStat,
  SessionAttendanceRecord,
  SessionAttendanceStatus,
  SupabaseEvent,
  SupabaseParticipant,
} from '../types.ts';

export function round1(val: number | null): number | null {
  if (val === null || Number.isNaN(val)) return null;
  return Math.round(val * 10) / 10;
}

export function average(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const sum = nums.reduce((acc, n) => acc + n, 0);
  return round1(sum / nums.length);
}

// Neutralizes spreadsheet formula injection on CSV exports
export function csvCell(value: unknown): string {
  const str = String(value ?? '');
  const trimmed = str.replace(/\r?\n/g, ' ');
  const neutralized = /^[=+\-@\t\r]/.test(trimmed) ? `'${trimmed}` : trimmed;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function buildPublicRundownStats(
  evaluations: EvaluationSubmission[],
  attendanceMap: Record<string, SessionAttendanceRecord>,
  participants: SupabaseParticipant[]
): PublicRundownStat[] {
  const participantIdSet = new Set(participants.map((p) => p.id));

  return RUNDOWN_SESSIONS.map((session) => {
    const counts: Record<SessionAttendanceStatus, number> = {
      present: 0,
      late: 0,
      excused: 0,
      absent: 0,
      unmarked: 0,
    };

    for (const pid of participantIdSet) {
      const rec = attendanceMap[`${session.id}::${pid}`];
      const st: SessionAttendanceStatus = rec?.status ?? 'unmarked';
      counts[st] += 1;
    }

    const ratings: number[] = [];
    if (session.evaluatable) {
      for (const ev of evaluations) {
        const sr = ev.session_ratings?.[session.id];
        if (sr && sr.attended && sr.rating >= 1 && sr.rating <= 5) {
          ratings.push(sr.rating);
        }
      }
    }

    return {
      session_id: session.id,
      attendance_counts: counts,
      evaluation_count: ratings.length,
      avg_rating: average(ratings),
    };
  });
}

export function buildOverviewData(params: {
  event: SupabaseEvent | null;
  participants: SupabaseParticipant[];
  evaluations: EvaluationSubmission[];
  attendanceMap: Record<string, SessionAttendanceRecord>;
  supabaseTables: AdminOverviewData['supabaseTables'];
  lastSyncedAt: string;
}): AdminOverviewData {
  const { event, participants, attendanceMap, supabaseTables, lastSyncedAt } = params;
  const evaluations = [...params.evaluations].sort((a, b) =>
    (b.updated_at || '').localeCompare(a.updated_at || '')
  );

  const ikhwan = participants.filter((p) => p.role_label?.toUpperCase() === 'IKHWAN').length;
  const akhwat = participants.filter((p) => p.role_label?.toUpperCase() === 'AKHWAT').length;
  const mainPresent = participants.filter((p) => p.status === 'present').length;
  const mainAbsent = participants.length - mainPresent;
  const qrCount = participants.filter(
    (p) => p.checked_in_method === 'qr' && p.status === 'present'
  ).length;
  const manualCount = participants.filter(
    (p) => p.checked_in_method === 'manual' && p.status === 'present'
  ).length;

  const evalCount = evaluations.length;
  const responseRate =
    participants.length > 0 ? Math.round((evalCount / participants.length) * 1000) / 10 : 0;

  const overallRatings = evaluations
    .map((e) => e.overall_rating)
    .filter((n) => n >= 1 && n <= 5);
  const allFacilityScores: number[] = [];
  const allSessionScores: number[] = [];

  for (const e of evaluations) {
    for (const fi of FACILITY_ITEMS) {
      const f = e.facility_ratings?.[fi.id];
      if (f && f.rating >= 1 && f.rating <= 5) allFacilityScores.push(f.rating);
    }
    for (const s of EVALUATABLE_SESSIONS) {
      const sr = e.session_ratings?.[s.id];
      if (sr && sr.attended && sr.rating >= 1 && sr.rating <= 5) {
        allSessionScores.push(sr.rating);
      }
    }
  }

  let promoters = 0;
  let passives = 0;
  let detractors = 0;
  for (const e of evaluations) {
    if (e.nps_score >= 9) promoters += 1;
    else if (e.nps_score >= 7) passives += 1;
    else detractors += 1;
  }
  const npsScore =
    evalCount > 0 ? Math.round(((promoters - detractors) / evalCount) * 100) : null;

  const sessionAnalytics = RUNDOWN_SESSIONS.map((s) => {
    const overall: number[] = [];
    const ikhwanScores: number[] = [];
    const akhwatScores: number[] = [];
    let attendedViaEval = 0;
    let favoriteVotes = 0;

    if (s.evaluatable) {
      for (const ev of evaluations) {
        if (ev.favorite_session_id === s.id) favoriteVotes += 1;
        const sr = ev.session_ratings?.[s.id];
        if (sr && sr.attended) {
          attendedViaEval += 1;
          if (sr.rating >= 1 && sr.rating <= 5) {
            overall.push(sr.rating);
            if (ev.role_label?.toUpperCase() === 'IKHWAN') ikhwanScores.push(sr.rating);
            else if (ev.role_label?.toUpperCase() === 'AKHWAT') akhwatScores.push(sr.rating);
          }
        }
      }
    }

    const statusCounts: Record<SessionAttendanceStatus, number> = {
      present: 0,
      late: 0,
      excused: 0,
      absent: 0,
      unmarked: 0,
    };
    for (const p of participants) {
      const rec = attendanceMap[`${s.id}::${p.id}`];
      const st: SessionAttendanceStatus = rec?.status ?? 'unmarked';
      statusCounts[st] += 1;
    }

    return {
      id: s.id,
      day: s.day,
      time: s.time,
      label: s.shortTitle || s.activity,
      fullTitle: s.activity,
      category: s.category,
      evaluatable: s.evaluatable,
      avgOverall: average(overall),
      avgIkhwan: average(ikhwanScores),
      avgAkhwat: average(akhwatScores),
      ratingCount: overall.length,
      attendedCount: statusCounts.present + statusCounts.late || attendedViaEval,
      attendanceStatusCounts: statusCounts,
      favoriteVotes,
    };
  });

  const facilityAnalytics = FACILITY_ITEMS.map((fi) => {
    const all: number[] = [];
    const ik: number[] = [];
    const ak: number[] = [];
    for (const ev of evaluations) {
      const entry = ev.facility_ratings?.[fi.id];
      if (entry && entry.rating >= 1 && entry.rating <= 5) {
        all.push(entry.rating);
        if (ev.role_label?.toUpperCase() === 'IKHWAN') ik.push(entry.rating);
        else if (ev.role_label?.toUpperCase() === 'AKHWAT') ak.push(entry.rating);
      }
    }
    return {
      id: fi.id,
      label: fi.label,
      description: fi.description,
      avgOverall: average(all),
      avgIkhwan: average(ik),
      avgAkhwat: average(ak),
      count: all.length,
    };
  });

  const groupMap = new Map<
    string,
    {
      group_name: string;
      role_label: string;
      total: number;
      mainPresent: number;
      ratings: number[];
      evaluationsCount: number;
    }
  >();

  for (const p of participants) {
    const g = p.group_name || 'Tanpa Kelas';
    if (!groupMap.has(g)) {
      groupMap.set(g, {
        group_name: g,
        role_label: p.role_label || '',
        total: 0,
        mainPresent: 0,
        ratings: [],
        evaluationsCount: 0,
      });
    }
    const bucket = groupMap.get(g)!;
    bucket.total += 1;
    if (p.status === 'present') bucket.mainPresent += 1;
  }

  for (const ev of evaluations) {
    const g = ev.group_name || 'Tanpa Kelas';
    const bucket = groupMap.get(g);
    if (bucket) {
      bucket.evaluationsCount += 1;
      bucket.ratings.push(ev.overall_rating);
    }
  }

  const groupAnalytics = Array.from(groupMap.values())
    .map((b) => ({
      group_name: b.group_name,
      role_label: b.role_label,
      total: b.total,
      mainPresent: b.mainPresent,
      evaluationsCount: b.evaluationsCount,
      avgRating: average(b.ratings),
      responseRate:
        b.total > 0 ? Math.round((b.evaluationsCount / b.total) * 1000) / 10 : 0,
    }))
    .sort((a, b) => a.group_name.localeCompare(b.group_name));

  return {
    event,
    lastSyncedAt,
    supabaseTables,
    totals: {
      participants: participants.length,
      ikhwan,
      akhwat,
      mainPresent,
      mainAbsent,
      qrCount,
      manualCount,
      evaluationsCount: evalCount,
      responseRate,
      avgOverallRating: average(overallRatings),
      avgFacilityRating: average(allFacilityScores),
      avgSessionRating: average(allSessionScores),
      npsScore,
      promoters,
      passives,
      detractors,
    },
    sessionAnalytics,
    facilityAnalytics,
    groupAnalytics,
    evaluations,
    attendanceMap,
    participants,
  };
}

export function generateEvaluationsCsv(evaluations: EvaluationSubmission[]): string {
  const sessionCols = EVALUATABLE_SESSIONS.map(
    (s) => `${s.time} ${s.shortTitle || s.activity}`
  );
  const facilityCols = FACILITY_ITEMS.map((f) => `Fasilitas: ${f.label}`);

  const headers = [
    'Kode Peserta',
    'Nama Peserta',
    'Kelas/Kelompok',
    'Kategori',
    'Status Presensi Utama',
    'Metode Check-in',
    'Rating Keseluruhan (1-5)',
    'NPS (0-10)',
    'Sesi Paling Berkesan',
    'Kesan Selama Acara',
    'Saran & Perbaikan',
    'Pesan untuk Panitia/Teman',
    'Komitmen 30-Days Quranic Habit',
    ...sessionCols,
    ...facilityCols,
    'Waktu Kirim',
  ];

  const sessionLabelMap = new Map(
    RUNDOWN_SESSIONS.map((s) => [s.id, s.shortTitle || s.activity])
  );

  const rows = evaluations.map((e) => {
    const sVals = EVALUATABLE_SESSIONS.map((s) => {
      const sr = e.session_ratings?.[s.id];
      return sr && sr.attended ? sr.rating : 'Tidak Hadir';
    });
    const fVals = FACILITY_ITEMS.map((f) => e.facility_ratings?.[f.id]?.rating ?? '');

    return [
      e.participant_code,
      e.participant_name,
      e.group_name,
      e.role_label,
      e.main_checkin_status === 'present' ? 'Hadir' : 'Belum Hadir',
      e.main_checkin_method,
      e.overall_rating,
      e.nps_score,
      sessionLabelMap.get(e.favorite_session_id) || e.favorite_session_id,
      e.impression_text,
      e.suggestion_text,
      e.message_text,
      e.habit_commitment,
      ...sVals,
      ...fVals,
      e.updated_at,
    ]
      .map(csvCell)
      .join(',');
  });

  return `\uFEFF${headers.map(csvCell).join(',')}\r\n${rows.join('\r\n')}`;
}

export function generateAttendanceCsv(
  participants: SupabaseParticipant[],
  attendanceMap: Record<string, SessionAttendanceRecord>,
  sessionIdParam?: string
): { content: string; filename: string } {
  const validIds = new Set(RUNDOWN_SESSIONS.map((s) => s.id));
  const targetSessions =
    sessionIdParam && validIds.has(sessionIdParam)
      ? RUNDOWN_SESSIONS.filter((s) => s.id === sessionIdParam)
      : RUNDOWN_SESSIONS;

  const statusLabel: Record<SessionAttendanceStatus, string> = {
    present: 'Hadir',
    late: 'Terlambat',
    excused: 'Izin',
    absent: 'Tidak Hadir',
    unmarked: '-',
  };

  const headers = [
    'No Urut',
    'Kode Peserta',
    'Nama Peserta',
    'Kelas/Kelompok',
    'Kategori',
    'Presensi Utama Supabase',
    'Metode Check-in',
    ...targetSessions.map((s) => `H${s.day} ${s.time} ${s.shortTitle || s.activity}`),
  ];

  const rows = participants.map((p) => {
    const attCols = targetSessions.map((s) => {
      const rec = attendanceMap[`${s.id}::${p.id}`];
      return statusLabel[rec?.status ?? 'unmarked'];
    });
    return [
      p.order_number,
      p.code,
      p.name,
      p.group_name,
      p.role_label,
      p.status === 'present' ? 'Hadir' : 'Belum Hadir',
      p.checked_in_method,
      ...attCols,
    ]
      .map(csvCell)
      .join(',');
  });

  const filename =
    targetSessions.length === 1
      ? `presensi-${targetSessions[0].id}.csv`
      : 'rekap-presensi-rundown-tahfizh-camp-2026.csv';

  return {
    content: `\uFEFF${headers.map(csvCell).join(',')}\r\n${rows.join('\r\n')}`,
    filename,
  };
}
