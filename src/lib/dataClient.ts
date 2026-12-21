import { EVALUATABLE_SESSIONS, FACILITY_ITEMS } from '../data/rundown.ts';
import type {
  AdminOverviewData,
  AuthStatusResponse,
  EvaluationSubmission,
  PublicParticipantSummary,
  PublicRundownStat,
  SessionAttendanceRecord,
  SessionAttendanceStatus,
  SupabaseEvent,
  SupabaseParticipant,
} from '../types.ts';
import {
  buildOverviewData,
  buildPublicRundownStats,
  generateAttendanceCsv,
  generateEvaluationsCsv,
} from './analytics.ts';

export type ConnectionMode = 'server' | 'direct';

export interface EventMetaResponse {
  event: SupabaseEvent | null;
  connected: boolean;
  totalParticipants: number;
  mainPresentCount: number;
  evaluationsCount: number;
  lastSyncedAt: string | null;
}

export interface SubmitEvaluationInput {
  participant_id: string;
  participant_code: string;
  overall_rating: number;
  nps_score: number;
  session_ratings: EvaluationSubmission['session_ratings'];
  facility_ratings: EvaluationSubmission['facility_ratings'];
  favorite_session_id: string;
  impression_text: string;
  suggestion_text: string;
  message_text: string;
  habit_commitment: string;
}

export interface SubmitEvaluationResult {
  id: string;
  participant_name: string;
  participant_code: string;
  submitted_at: string;
  updated: boolean;
  autoAttendanceMarked: number;
}

const LOCAL_AUTH_KEY = 'attaufiq_admin_auth_v1';
const LOCAL_TOKEN_PREFIX = 'direct_';

let detectedMode: ConnectionMode | null = null;
let modePromise: Promise<ConnectionMode> | null = null;
const directSessions = new Set<string>();

function getDirectSupabaseConfig(): { baseUrl: string; apiKey: string } | null {
  const rawUrl = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
  const apiKey = String(
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
      import.meta.env.VITE_SUPABASE_ANON_KEY ||
      ''
  ).trim();
  if (!rawUrl || !apiKey) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    let clean = parsed.toString().replace(/\/+$/, '');
    if (!clean.endsWith('/rest/v1')) clean = `${clean}/rest/v1`;
    return { baseUrl: clean, apiKey };
  } catch {
    return null;
  }
}

async function isJsonResponse(res: Response): Promise<boolean> {
  const ct = res.headers.get('content-type') || '';
  return ct.toLowerCase().includes('application/json');
}

export async function detectConnectionMode(forceRecheck = false): Promise<ConnectionMode> {
  if (!forceRecheck && detectedMode) return detectedMode;
  if (!forceRecheck && modePromise) return modePromise;

  modePromise = (async () => {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const res = await fetch('/api/admin/auth-status', { signal: controller.signal });
      clearTimeout(timeout);
      if (res.ok && (await isJsonResponse(res))) {
        detectedMode = 'server';
        return 'server';
      }
    } catch {
      // Backend server unavailable -> fall back seamlessly to direct Supabase mode
    }
    detectedMode = 'direct';
    return 'direct';
  })();

  const result = await modePromise;
  modePromise = null;
  return result;
}

export function getCachedConnectionMode(): ConnectionMode | null {
  return detectedMode;
}

async function sbFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const cfg = getDirectSupabaseConfig();
  if (!cfg) {
    throw new Error(
      'Konfigurasi Supabase belum tersedia di hosting ini. Tambahkan VITE_SUPABASE_URL dan VITE_SUPABASE_PUBLISHABLE_KEY di Vercel → Settings → Environment Variables, lalu lakukan Redeploy.'
    );
  }
  const safePath = path.startsWith('/') ? path : `/${path}`;
  return fetch(`${cfg.baseUrl}${safePath}`, {
    ...init,
    headers: {
      apikey: cfg.apiKey,
      Authorization: `Bearer ${cfg.apiKey}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
}

// Browser-local Web Crypto salted SHA-256 hash for direct/static mode admin access
async function sha256Hex(input: string): Promise<string> {
  const enc = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', enc);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function readConfiguredDirectAuth(): { salt: string; hash: string } | null {
  const salt = String(import.meta.env.VITE_ADMIN_PASSCODE_SALT || '').trim();
  const hash = String(import.meta.env.VITE_ADMIN_PASSCODE_HASH || '').trim().toLowerCase();
  if (salt && hash) {
    return { salt, hash };
  }
  return null;
}

function readLocalAuth(): { salt: string; hash: string; created_at: string } | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_AUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { salt?: string; hash?: string; created_at?: string };
    if (parsed.salt && parsed.hash) {
      return { salt: parsed.salt, hash: parsed.hash, created_at: parsed.created_at || '' };
    }
    return null;
  } catch {
    return null;
  }
}

function randomHex(bytes = 16): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// Direct Supabase data cache
let directCache: {
  event: SupabaseEvent | null;
  participants: SupabaseParticipant[];
  evaluations: EvaluationSubmission[];
  attendanceMap: Record<string, SessionAttendanceRecord>;
  supabaseTables: AdminOverviewData['supabaseTables'];
  fetchedAt: number;
} = {
  event: null,
  participants: [],
  evaluations: [],
  attendanceMap: {},
  supabaseTables: {
    events: false,
    participants: false,
    evaluations: false,
    session_attendance: false,
  },
  fetchedAt: 0,
};

const DIRECT_CACHE_TTL_MS = 15_000;

async function loadDirectSupabase(forceRefresh = false) {
  if (!forceRefresh && directCache.fetchedAt > 0 && Date.now() - directCache.fetchedAt < DIRECT_CACHE_TTL_MS) {
    return directCache;
  }

  const [evRes, partRes, evalRes, attRes] = await Promise.all([
    sbFetch('/events?select=*&order=created_at.desc&limit=5'),
    sbFetch('/participants?select=*&order=order_number.asc&limit=1000'),
    sbFetch('/evaluations?select=*&limit=2000'),
    sbFetch('/session_attendance?select=*&limit=20000'),
  ]);

  let event = directCache.event;
  let participants = directCache.participants;
  let evaluations = directCache.evaluations;
  const attendanceMap: Record<string, SessionAttendanceRecord> = {};

  if (evRes.ok) {
    const arr = (await evRes.json()) as SupabaseEvent[];
    if (Array.isArray(arr) && arr.length > 0) event = arr[0];
  }
  if (partRes.ok) {
    const arr = (await partRes.json()) as SupabaseParticipant[];
    if (Array.isArray(arr)) {
      participants = arr.sort((a, b) => (a.order_number ?? 9999) - (b.order_number ?? 9999));
    }
  }
  if (evalRes.ok) {
    const arr = (await evalRes.json()) as EvaluationSubmission[];
    if (Array.isArray(arr)) evaluations = arr;
  }
  if (attRes.ok) {
    const arr = (await attRes.json()) as Array<{
      session_id: string;
      participant_id: string;
      status: SessionAttendanceStatus;
      note?: string;
      source?: SessionAttendanceRecord['source'];
      updated_at?: string;
    }>;
    if (Array.isArray(arr)) {
      for (const r of arr) {
        attendanceMap[`${r.session_id}::${r.participant_id}`] = {
          session_id: r.session_id,
          participant_id: r.participant_id,
          status: r.status,
          note: r.note || '',
          source: r.source || 'manual',
          updated_at: r.updated_at || new Date().toISOString(),
        };
      }
    }
  }

  directCache = {
    event,
    participants,
    evaluations,
    attendanceMap: attRes.ok ? attendanceMap : directCache.attendanceMap,
    supabaseTables: {
      events: evRes.ok,
      participants: partRes.ok,
      evaluations: evalRes.ok,
      session_attendance: attRes.ok,
    },
    fetchedAt: Date.now(),
  };

  return directCache;
}

function triggerCsvDownload(content: string, filename: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---------------- PUBLIC API ----------------

export async function fetchEventMeta(): Promise<EventMetaResponse> {
  const mode = await detectConnectionMode();
  if (mode === 'server') {
    const res = await fetch('/api/event');
    if (res.ok && (await isJsonResponse(res))) {
      return (await res.json()) as EventMetaResponse;
    }
  }

  const live = await loadDirectSupabase(false);
  return {
    event: live.event,
    connected: live.supabaseTables.events && live.supabaseTables.participants,
    totalParticipants: live.participants.length,
    mainPresentCount: live.participants.filter((p) => p.status === 'present').length,
    evaluationsCount: live.evaluations.length,
    lastSyncedAt: live.fetchedAt ? new Date(live.fetchedAt).toISOString() : null,
  };
}

export async function fetchRundownStats(): Promise<{
  totalParticipants: number;
  mainPresentCount: number;
  evaluationsCount: number;
  stats: PublicRundownStat[];
}> {
  const mode = await detectConnectionMode();
  if (mode === 'server') {
    const res = await fetch('/api/rundown/stats');
    if (res.ok && (await isJsonResponse(res))) {
      return (await res.json()) as {
        totalParticipants: number;
        mainPresentCount: number;
        evaluationsCount: number;
        stats: PublicRundownStat[];
      };
    }
  }

  const live = await loadDirectSupabase(false);
  return {
    totalParticipants: live.participants.length,
    mainPresentCount: live.participants.filter((p) => p.status === 'present').length,
    evaluationsCount: live.evaluations.length,
    stats: buildPublicRundownStats(live.evaluations, live.attendanceMap, live.participants),
  };
}

export async function verifyParticipantCode(code: string): Promise<{
  participant: PublicParticipantSummary;
  existingEvaluation: EvaluationSubmission | null;
}> {
  const mode = await detectConnectionMode();
  if (mode === 'server') {
    const res = await fetch('/api/participants/verify-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    if (await isJsonResponse(res)) {
      const payload = (await res.json()) as {
        participant?: PublicParticipantSummary;
        existingEvaluation?: EvaluationSubmission | null;
        error?: string;
      };
      if (!res.ok || !payload.participant) {
        throw new Error(payload.error || 'Passcode/ID tidak ditemukan.');
      }
      return {
        participant: payload.participant,
        existingEvaluation: payload.existingEvaluation ?? null,
      };
    }
  }

  const raw = code.trim().toLowerCase();
  const compact = raw.replace(/[\s\-_]/g, '');
  const live = await loadDirectSupabase(directCache.participants.length === 0);
  const participant = live.participants.find((p) => {
    const pId = (p.id || '').toLowerCase();
    const pCode = (p.code || '').toLowerCase();
    const pCodeCompact = pCode.replace(/[\s\-_]/g, '');
    return pId === raw || pCode === raw || (compact.length >= 4 && pCodeCompact === compact);
  });

  if (!participant) {
    throw new Error(
      'Passcode/ID tidak ditemukan di data presensi. Periksa kembali kode pada kartu kedatangan Anda (contoh: ATQ-100-2FO).'
    );
  }

  const existing = live.evaluations.find((e) => e.participant_id === participant.id) || null;
  return {
    participant: {
      id: participant.id,
      event_id: participant.event_id,
      code: participant.code,
      name: participant.name,
      group_name: participant.group_name,
      role_label: participant.role_label,
      order_number: participant.order_number,
      status: participant.status,
      checked_in_at: participant.checked_in_at,
      checked_in_method: participant.checked_in_method,
      has_evaluated: Boolean(existing),
    },
    existingEvaluation: existing,
  };
}

export async function submitEvaluation(
  input: SubmitEvaluationInput
): Promise<SubmitEvaluationResult> {
  const mode = await detectConnectionMode();
  if (mode === 'server') {
    const res = await fetch('/api/evaluations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (await isJsonResponse(res)) {
      const payload = (await res.json()) as Partial<SubmitEvaluationResult> & { error?: string };
      if (!res.ok) throw new Error(payload.error || 'Gagal mengirim evaluasi.');
      return {
        id: payload.id || '',
        participant_name: payload.participant_name || '',
        participant_code: payload.participant_code || '',
        submitted_at: payload.submitted_at || new Date().toISOString(),
        updated: Boolean(payload.updated),
        autoAttendanceMarked: payload.autoAttendanceMarked ?? 0,
      };
    }
  }

  // Direct Supabase write
  const live = await loadDirectSupabase(true);
  const participant = live.participants.find((p) => p.id === input.participant_id);
  if (!participant) {
    throw new Error('Data peserta tidak ditemukan di database Supabase.');
  }

  for (const s of EVALUATABLE_SESSIONS) {
    const sr = input.session_ratings[s.id];
    if (!sr) throw new Error(`Mohon lengkapi sesi: ${s.shortTitle || s.activity}.`);
    if (sr.attended && (sr.rating < 1 || sr.rating > 5)) {
      throw new Error(`Mohon beri bintang (1–5) untuk sesi: ${s.shortTitle || s.activity}.`);
    }
  }
  for (const f of FACILITY_ITEMS) {
    const fr = input.facility_ratings[f.id];
    if (!fr || fr.rating < 1 || fr.rating > 5) {
      throw new Error(`Mohon lengkapi penilaian fasilitas: ${f.label}.`);
    }
  }

  const existing = live.evaluations.find((e) => e.participant_id === participant.id);
  const nowIso = new Date().toISOString();
  const row: EvaluationSubmission = {
    id: existing ? existing.id : `evl_${randomHex(6)}`,
    event_id: participant.event_id || live.event?.id || '',
    participant_id: participant.id,
    participant_code: participant.code,
    participant_name: participant.name,
    group_name: participant.group_name,
    role_label: participant.role_label,
    main_checkin_status: participant.status,
    main_checkin_method: participant.checked_in_method,
    overall_rating: input.overall_rating,
    nps_score: input.nps_score,
    session_ratings: input.session_ratings,
    facility_ratings: input.facility_ratings,
    favorite_session_id: input.favorite_session_id,
    impression_text: input.impression_text.trim(),
    suggestion_text: input.suggestion_text.trim(),
    message_text: input.message_text.trim(),
    habit_commitment: input.habit_commitment.trim(),
    submitted_at: existing ? existing.submitted_at : nowIso,
    updated_at: nowIso,
  };

  const evalRes = await sbFetch('/evaluations?on_conflict=participant_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(row),
  });
  if (!evalRes.ok) {
    const errText = await evalRes.text().catch(() => '');
    console.error('[supabase] evaluation upsert failed:', errText);
    throw new Error('Gagal menyimpan evaluasi ke Supabase. Pastikan izin tabel (RLS) mengizinkan penulisan.');
  }

  // Auto-mark attended sessions in session_attendance (only unmarked slots)
  const attPayloads: Array<{
    id: string;
    event_id: string;
    session_id: string;
    participant_id: string;
    status: SessionAttendanceStatus;
    note: string;
    source: SessionAttendanceRecord['source'];
    updated_at: string;
  }> = [];

  for (const [sid, val] of Object.entries(input.session_ratings)) {
    if (!val.attended) continue;
    const key = `${sid}::${participant.id}`;
    const prev = live.attendanceMap[key];
    if (!prev || prev.status === 'unmarked') {
      attPayloads.push({
        id: `${sid}__${participant.id}`,
        event_id: row.event_id,
        session_id: sid,
        participant_id: participant.id,
        status: 'present',
        note: 'Tercatat otomatis dari pengisian evaluasi peserta',
        source: 'evaluation',
        updated_at: nowIso,
      });
    }
  }

  if (attPayloads.length > 0 && live.supabaseTables.session_attendance) {
    await sbFetch('/session_attendance?on_conflict=session_id,participant_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(attPayloads),
    }).catch(() => {});
  }

  directCache.fetchedAt = 0; // force fresh next read
  return {
    id: row.id,
    participant_name: row.participant_name,
    participant_code: row.participant_code,
    submitted_at: row.submitted_at,
    updated: Boolean(existing),
    autoAttendanceMarked: attPayloads.length,
  };
}

// ---------------- ADMIN AUTH ----------------

export async function getAdminAuthStatus(
  token: string | null,
  forceRecheck = false
): Promise<AuthStatusResponse & { mode: ConnectionMode }> {
  const mode = await detectConnectionMode(forceRecheck);
  if (mode === 'server') {
    const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await fetch('/api/admin/auth-status', { headers });
    if (res.ok && (await isJsonResponse(res))) {
      const data = (await res.json()) as AuthStatusResponse;
      return { ...data, mode: 'server' };
    }
    detectedMode = 'direct';
  }

  const localStored = readLocalAuth();
  const envConfigured = readConfiguredDirectAuth();
  const authenticated = Boolean(
    token && token.startsWith(LOCAL_TOKEN_PREFIX) && directSessions.has(token)
  );
  return {
    configured: Boolean(localStored || envConfigured),
    source: localStored ? 'claimed' : envConfigured ? 'claimed' : 'none',
    authenticated,
    mode: 'direct',
  };
}

export async function setupAdminPassword(password: string): Promise<{
  token: string;
  source: 'claimed';
  mode: ConnectionMode;
}> {
  const mode = await detectConnectionMode();
  if (mode === 'server') {
    const res = await fetch('/api/admin/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    if (await isJsonResponse(res)) {
      const payload = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !payload.token) {
        throw new Error(payload.error || 'Gagal menyiapkan password admin.');
      }
      return { token: payload.token, source: 'claimed', mode: 'server' };
    }
    detectedMode = 'direct';
  }

  const salt = randomHex(16);
  const hash = await sha256Hex(`${salt}:${password}`);
  window.localStorage.setItem(
    LOCAL_AUTH_KEY,
    JSON.stringify({ salt, hash, created_at: new Date().toISOString() })
  );
  const token = `${LOCAL_TOKEN_PREFIX}${randomHex(24)}`;
  directSessions.add(token);
  return { token, source: 'claimed', mode: 'direct' };
}

export async function loginAdmin(password: string): Promise<{
  token: string;
  source: 'env' | 'claimed';
  mode: ConnectionMode;
}> {
  const mode = await detectConnectionMode();
  if (mode === 'server') {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    if (await isJsonResponse(res)) {
      const payload = (await res.json()) as {
        token?: string;
        source?: 'env' | 'claimed';
        error?: string;
      };
      if (!res.ok || !payload.token) {
        throw new Error(payload.error || 'Password admin salah.');
      }
      return {
        token: payload.token,
        source: payload.source || 'claimed',
        mode: 'server',
      };
    }
    detectedMode = 'direct';
  }

  const stored = readLocalAuth() || readConfiguredDirectAuth();
  if (!stored) {
    throw new Error('Password admin belum dibuat. Silakan atur password baru terlebih dahulu.');
  }
  const candidate = await sha256Hex(`${stored.salt}:${password}`);
  if (candidate !== stored.hash) {
    throw new Error('Password admin tidak sesuai.');
  }
  const token = `${LOCAL_TOKEN_PREFIX}${randomHex(24)}`;
  directSessions.add(token);
  return { token, source: 'claimed', mode: 'direct' };
}

export async function logoutAdmin(token: string | null): Promise<void> {
  if (!token) return;
  if (token.startsWith(LOCAL_TOKEN_PREFIX)) {
    directSessions.delete(token);
    return;
  }
  await fetch('/api/admin/logout', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => {});
}

export async function changeAdminPassword(token: string, newPassword: string): Promise<void> {
  if (token.startsWith(LOCAL_TOKEN_PREFIX)) {
    const salt = randomHex(16);
    const hash = await sha256Hex(`${salt}:${newPassword}`);
    window.localStorage.setItem(
      LOCAL_AUTH_KEY,
      JSON.stringify({ salt, hash, created_at: new Date().toISOString() })
    );
    return;
  }

  const res = await fetch('/api/admin/change-password', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ password: newPassword }),
  });
  const payload = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(payload.error || 'Gagal memperbarui password admin.');
}

// ---------------- PROTECTED ADMIN DATA OPS ----------------

export async function fetchAdminOverview(
  token: string,
  refreshSupabase = false
): Promise<AdminOverviewData> {
  if (!token.startsWith(LOCAL_TOKEN_PREFIX)) {
    const qs = refreshSupabase ? '?refresh=1' : '';
    const res = await fetch(`/api/admin/overview${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401) {
      const err = new Error('UNAUTHORIZED');
      throw err;
    }
    if (res.ok && (await isJsonResponse(res))) {
      return (await res.json()) as AdminOverviewData;
    }
  }

  const live = await loadDirectSupabase(refreshSupabase);
  return buildOverviewData({
    event: live.event,
    participants: live.participants,
    evaluations: live.evaluations,
    attendanceMap: live.attendanceMap,
    supabaseTables: live.supabaseTables,
    lastSyncedAt: new Date(live.fetchedAt || Date.now()).toISOString(),
  });
}

export async function updateSessionAttendance(
  token: string,
  params: {
    session_id: string;
    participant_id: string;
    status: SessionAttendanceStatus;
    event_id: string;
    note?: string;
  }
): Promise<void> {
  if (!token.startsWith(LOCAL_TOKEN_PREFIX)) {
    const res = await fetch('/api/admin/attendance', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        session_id: params.session_id,
        participant_id: params.participant_id,
        status: params.status,
        note: params.note || '',
      }),
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || 'Gagal memperbarui presensi.');
    }
    return;
  }

  const row = {
    id: `${params.session_id}__${params.participant_id}`,
    event_id: params.event_id,
    session_id: params.session_id,
    participant_id: params.participant_id,
    status: params.status,
    note: (params.note || '').trim(),
    source: 'manual' as const,
    updated_at: new Date().toISOString(),
  };

  const res = await sbFetch('/session_attendance?on_conflict=session_id,participant_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(row),
  });
  if (!res.ok) {
    throw new Error('Gagal menyimpan presensi ke tabel session_attendance Supabase.');
  }
  directCache.fetchedAt = 0;
}

export async function bulkUpdateSessionAttendance(
  token: string,
  params: {
    session_id: string;
    mode: 'sync_main_present' | 'mark_all_present' | 'reset_unmarked';
    role_filter: 'ALL' | 'IKHWAN' | 'AKHWAT';
    group_filter: string;
    participants: SupabaseParticipant[];
    event_id: string;
  }
): Promise<number> {
  if (!token.startsWith(LOCAL_TOKEN_PREFIX)) {
    const res = await fetch('/api/admin/attendance/bulk', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        session_id: params.session_id,
        mode: params.mode,
        role_filter: params.role_filter,
        group_filter: params.group_filter,
      }),
    });
    const payload = (await res.json().catch(() => ({}))) as {
      updatedCount?: number;
      error?: string;
    };
    if (!res.ok) throw new Error(payload.error || 'Gagal memperbarui presensi massal.');
    return payload.updatedCount ?? 0;
  }

  const targets = params.participants.filter((p) => {
    if (params.role_filter !== 'ALL' && p.role_label?.toUpperCase() !== params.role_filter) {
      return false;
    }
    if (params.group_filter !== 'ALL' && p.group_name !== params.group_filter) return false;
    return true;
  });

  const nowIso = new Date().toISOString();
  const rows = targets.map((p) => {
    let status: SessionAttendanceStatus = 'unmarked';
    let source: SessionAttendanceRecord['source'] = 'manual';
    let note = '';

    if (params.mode === 'sync_main_present') {
      status = p.status === 'present' ? 'present' : 'absent';
      source = 'supabase_sync';
      note =
        p.status === 'present'
          ? `Disinkronkan dari presensi utama (${p.checked_in_method.toUpperCase()})`
          : 'Belum check-in pada presensi utama Supabase';
    } else if (params.mode === 'mark_all_present') {
      status = 'present';
      source = 'manual';
      note = 'Ditandai hadir massal oleh admin';
    }

    return {
      id: `${params.session_id}__${p.id}`,
      event_id: p.event_id || params.event_id,
      session_id: params.session_id,
      participant_id: p.id,
      status,
      note,
      source,
      updated_at: nowIso,
    };
  });

  const res = await sbFetch('/session_attendance?on_conflict=session_id,participant_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(rows),
  });
  if (!res.ok) {
    throw new Error('Gagal menyimpan pembaruan presensi massal ke Supabase.');
  }
  directCache.fetchedAt = 0;
  return rows.length;
}

export async function deleteEvaluation(token: string, evaluationId: string): Promise<void> {
  if (!token.startsWith(LOCAL_TOKEN_PREFIX)) {
    const res = await fetch(`/api/admin/evaluations/${encodeURIComponent(evaluationId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error('Gagal menghapus evaluasi.');
    return;
  }

  const res = await sbFetch(`/evaluations?id=eq.${encodeURIComponent(evaluationId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error('Gagal menghapus evaluasi dari Supabase.');
  directCache.fetchedAt = 0;
}

export async function downloadEvaluationsCsv(
  token: string,
  evaluations: EvaluationSubmission[]
): Promise<void> {
  if (!token.startsWith(LOCAL_TOKEN_PREFIX)) {
    const res = await fetch('/api/admin/export/evaluations.csv', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'evaluasi-tahfizh-camp-2026.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      return;
    }
  }
  triggerCsvDownload(generateEvaluationsCsv(evaluations), 'evaluasi-tahfizh-camp-2026.csv');
}

export async function downloadAttendanceCsv(
  token: string,
  participants: SupabaseParticipant[],
  attendanceMap: Record<string, SessionAttendanceRecord>,
  sessionId?: string
): Promise<void> {
  if (!token.startsWith(LOCAL_TOKEN_PREFIX)) {
    const qs = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : '';
    const res = await fetch(`/api/admin/export/attendance.csv${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = sessionId
        ? `presensi-${sessionId}.csv`
        : 'rekap-presensi-rundown-tahfizh-camp-2026.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      return;
    }
  }
  const { content, filename } = generateAttendanceCsv(participants, attendanceMap, sessionId);
  triggerCsvDownload(content, filename);
}
