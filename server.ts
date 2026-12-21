import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import {
  EVALUATABLE_SESSIONS,
  FACILITY_ITEMS,
  RUNDOWN_SESSIONS,
} from './src/data/rundown.ts';
import type {
  AdminOverviewData,
  EvaluationSubmission,
  PublicParticipantSummary,
  PublicRundownStat,
  SessionAttendanceRecord,
  SessionAttendanceStatus,
  SupabaseEvent,
  SupabaseParticipant,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(__dirname, 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'store.json');

// Normalize Supabase REST base URL strictly from process.env
function getSupabaseConfig(): { baseUrl: string; apiKey: string } | null {
  const rawUrl = (process.env.SUPABASE_URL || '').trim();
  const apiKey = (process.env.SUPABASE_ANON_KEY || '').trim();
  if (!rawUrl || !apiKey) return null;

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    let clean = parsed.toString().replace(/\/+$/, '');
    if (!clean.endsWith('/rest/v1')) {
      clean = `${clean}/rest/v1`;
    }
    return { baseUrl: clean, apiKey };
  } catch {
    return null;
  }
}

interface AdminAuthStored {
  salt: string;
  hash: string;
  created_at: string;
}

interface LocalStore {
  evaluations: EvaluationSubmission[];
  session_attendance: Record<string, SessionAttendanceRecord>;
  admin_auth: AdminAuthStored | null;
}

function defaultStore(): LocalStore {
  return {
    evaluations: [],
    session_attendance: {},
    admin_auth: null,
  };
}

let memoryStoreFallback: LocalStore | null = null;

function readStore(): LocalStore {
  try {
    if (!fs.existsSync(STORE_PATH)) {
      return memoryStoreFallback ?? defaultStore();
    }
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalStore>;
    const loaded: LocalStore = {
      evaluations: Array.isArray(parsed.evaluations) ? parsed.evaluations : [],
      session_attendance:
        parsed.session_attendance && typeof parsed.session_attendance === 'object'
          ? parsed.session_attendance
          : {},
      admin_auth: parsed.admin_auth ?? null,
    };
    memoryStoreFallback = loaded;
    return loaded;
  } catch (err) {
    console.error('[store] Failed to read store:', err);
    return memoryStoreFallback ?? defaultStore();
  }
}

function writeStore(store: LocalStore): void {
  memoryStoreFallback = store;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpPath = `${STORE_PATH}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmpPath, STORE_PATH);
  } catch (err) {
    console.error('[store] Disk write unavailable, kept in memory:', err);
  }
}

// In-memory Supabase cache (30 seconds)
interface SupabaseCache {
  event: SupabaseEvent | null;
  participants: SupabaseParticipant[];
  evaluations: EvaluationSubmission[];
  attendanceMap: Record<string, SessionAttendanceRecord>;
  fetchedAt: number;
  supabaseTables: {
    events: boolean;
    participants: boolean;
    evaluations: boolean;
    session_attendance: boolean;
  };
}

let cache: SupabaseCache = {
  event: null,
  participants: [],
  evaluations: [],
  attendanceMap: {},
  fetchedAt: 0,
  supabaseTables: {
    events: false,
    participants: false,
    evaluations: false,
    session_attendance: false,
  },
};

const CACHE_TTL_MS = 30_000;

async function supabaseFetch(
  endpointPath: string,
  init: RequestInit = {}
): Promise<globalThis.Response> {
  const cfg = getSupabaseConfig();
  if (!cfg) {
    throw new Error('SUPABASE_NOT_CONFIGURED');
  }
  const safePath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    return await fetch(`${cfg.baseUrl}${safePath}`, {
      ...init,
      signal: controller.signal,
      headers: {
        apikey: cfg.apiKey,
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchLiveSupabaseData(forceRefresh = false): Promise<SupabaseCache> {
  const now = Date.now();
  if (!forceRefresh && cache.fetchedAt > 0 && now - cache.fetchedAt < CACHE_TTL_MS) {
    return cache;
  }

  const cfg = getSupabaseConfig();
  if (!cfg) {
    return cache;
  }

  try {
    const [eventsRes, participantsRes, evalRes, attRes] = await Promise.all([
      supabaseFetch('/events?select=*&order=created_at.desc&limit=5'),
      supabaseFetch('/participants?select=*&order=order_number.asc&limit=1000'),
      supabaseFetch('/evaluations?select=*&limit=2000'),
      supabaseFetch('/session_attendance?select=*&limit=20000'),
    ]);

    let event: SupabaseEvent | null = cache.event;
    let participants: SupabaseParticipant[] = cache.participants;
    let evaluations: EvaluationSubmission[] = cache.evaluations;
    let attendanceMap: Record<string, SessionAttendanceRecord> = cache.attendanceMap;
    const eventsOk = eventsRes.ok;
    const participantsOk = participantsRes.ok;
    const evalsOk = evalRes.ok;
    const attOk = attRes.ok;

    if (eventsOk) {
      const eventsData = (await eventsRes.json()) as SupabaseEvent[];
      if (Array.isArray(eventsData) && eventsData.length > 0) {
        event = eventsData[0];
      }
    }

    if (participantsOk) {
      const participantsData = (await participantsRes.json()) as SupabaseParticipant[];
      if (Array.isArray(participantsData)) {
        participants = participantsData.sort(
          (a, b) => (a.order_number ?? 9999) - (b.order_number ?? 9999)
        );
      }
    }

    if (evalsOk) {
      const evalData = (await evalRes.json()) as EvaluationSubmission[];
      if (Array.isArray(evalData)) {
        evaluations = evalData;
      }
    }

    if (attOk) {
      const attData = (await attRes.json()) as Array<{
        session_id: string;
        participant_id: string;
        status: SessionAttendanceStatus;
        note?: string;
        source?: SessionAttendanceRecord['source'];
        updated_at?: string;
      }>;
      if (Array.isArray(attData)) {
        const nextMap: Record<string, SessionAttendanceRecord> = {};
        for (const r of attData) {
          nextMap[`${r.session_id}::${r.participant_id}`] = {
            session_id: r.session_id,
            participant_id: r.participant_id,
            status: r.status,
            note: r.note || '',
            source: r.source || 'manual',
            updated_at: r.updated_at || new Date().toISOString(),
          };
        }
        attendanceMap = nextMap;
      }
    }

    cache = {
      event,
      participants,
      evaluations,
      attendanceMap,
      fetchedAt: Date.now(),
      supabaseTables: {
        events: eventsOk,
        participants: participantsOk,
        evaluations: evalsOk,
        session_attendance: attOk,
      },
    };
  } catch (err) {
    console.error('[supabase] Refresh failed:', err);
  }

  return cache;
}

function getEffectiveEvaluations(live: SupabaseCache, store: LocalStore): EvaluationSubmission[] {
  return live.supabaseTables.evaluations ? live.evaluations : store.evaluations;
}

function getEffectiveAttendanceMap(
  live: SupabaseCache,
  store: LocalStore
): Record<string, SessionAttendanceRecord> {
  return live.supabaseTables.session_attendance ? live.attendanceMap : store.session_attendance;
}

// Mirror-write to Supabase if the tables exist
async function trySyncEvaluationToSupabase(evalRow: EvaluationSubmission): Promise<boolean> {
  if (!cache.supabaseTables.evaluations) return false;
  try {
    const res = await supabaseFetch('/evaluations?on_conflict=participant_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(evalRow),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      console.error('[supabase] Evaluation sync failed:', res.status, text);
      return false;
    }
    cache.fetchedAt = 0;
    return true;
  } catch (err) {
    console.error('[supabase] Optional evaluation sync failed:', err);
    return false;
  }
}

async function tryDeleteEvaluationFromSupabase(evaluationId: string): Promise<boolean> {
  if (!cache.supabaseTables.evaluations) return false;
  try {
    const res = await supabaseFetch(`/evaluations?id=eq.${encodeURIComponent(evaluationId)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      console.error('[supabase] Evaluation delete failed:', res.status, text);
      return false;
    }
    cache.fetchedAt = 0;
    return true;
  } catch (err) {
    console.error('[supabase] Evaluation delete error:', err);
    return false;
  }
}

async function trySyncAttendanceToSupabase(
  records: SessionAttendanceRecord[],
  eventId: string
): Promise<boolean> {
  if (!cache.supabaseTables.session_attendance || records.length === 0) return false;
  try {
    const payload = records.map((r) => ({
      id: `${r.session_id}__${r.participant_id}`,
      event_id: eventId,
      session_id: r.session_id,
      participant_id: r.participant_id,
      status: r.status,
      note: r.note,
      source: r.source,
      updated_at: r.updated_at,
    }));
    const res = await supabaseFetch('/session_attendance?on_conflict=session_id,participant_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      console.error('[supabase] Attendance sync failed:', res.status, text);
      return false;
    }
    cache.fetchedAt = 0;
    return true;
  } catch (err) {
    console.error('[supabase] Optional attendance sync failed:', err);
    return false;
  }
}

// Admin Authentication (scrypt + timing-safe compare + in-memory Bearer sessions)
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const adminSessions = new Map<string, number>();

function hashPassword(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = crypto.createHash('sha256').update(a).digest();
  const bufB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyPassword(password: string, stored: AdminAuthStored): boolean {
  const candidate = hashPassword(password, stored.salt).hash;
  return timingSafeEqualString(candidate, stored.hash);
}

function issueSessionToken(): string {
  // Prune expired tokens periodically
  const now = Date.now();
  for (const [token, expiresAt] of adminSessions.entries()) {
    if (expiresAt < now) adminSessions.delete(token);
  }
  const token = crypto.randomBytes(32).toString('hex');
  adminSessions.set(token, now + SESSION_TTL_MS);
  return token;
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token.length > 0 ? token : null;
}

function isTokenValid(token: string | null): boolean {
  if (!token) return false;
  const expiresAt = adminSessions.get(token);
  if (!expiresAt) return false;
  if (expiresAt < Date.now()) {
    adminSessions.delete(token);
    return false;
  }
  return true;
}

function getAuthSource(): 'env' | 'claimed' | 'none' {
  if ((process.env.ADMIN_PASSCODE || '').trim().length > 0) return 'env';
  const store = readStore();
  if (store.admin_auth?.hash) return 'claimed';
  return 'none';
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!isTokenValid(token)) {
    res.status(401).json({ error: 'Sesi admin tidak valid atau telah berakhir. Silakan masuk kembali.' });
    return;
  }
  next();
}

// Validation schemas
const validSessionIds = new Set(RUNDOWN_SESSIONS.map((s) => s.id));
const validFacilityIds = new Set(FACILITY_ITEMS.map((f) => f.id));

const VerifyCodeSchema = z.object({
  code: z.string().trim().min(3, 'Masukkan passcode/ID peserta minimal 3 karakter.').max(120),
});

const EvaluationPayloadSchema = z.object({
  participant_id: z.string().min(1).max(120),
  participant_code: z.string().min(1).max(120).optional(),
  overall_rating: z.number().int().min(1).max(5),
  nps_score: z.number().int().min(0).max(10),
  session_ratings: z.record(
    z.string(),
    z.object({
      attended: z.boolean(),
      rating: z.number().int().min(0).max(5),
      note: z.string().max(400).optional(),
    })
  ),
  facility_ratings: z.record(
    z.string(),
    z.object({
      rating: z.number().int().min(1).max(5),
      note: z.string().max(400).optional(),
    })
  ),
  favorite_session_id: z.string().max(40),
  impression_text: z.string().trim().min(5, 'Mohon tulis kesan minimal 5 karakter').max(1500),
  suggestion_text: z.string().trim().max(1500).optional().default(''),
  message_text: z.string().trim().max(1500).optional().default(''),
  habit_commitment: z.string().trim().max(1000).optional().default(''),
});

const AttendanceUpdateSchema = z.object({
  session_id: z.string().min(1).max(40),
  participant_id: z.string().min(1).max(120),
  status: z.enum(['present', 'late', 'excused', 'absent', 'unmarked']),
  note: z.string().max(300).optional().default(''),
});

const BulkAttendanceSchema = z.object({
  session_id: z.string().min(1).max(40),
  mode: z.enum(['sync_main_present', 'mark_all_present', 'reset_unmarked']),
  role_filter: z.enum(['ALL', 'IKHWAN', 'AKHWAT']).optional().default('ALL'),
  group_filter: z.string().max(120).optional().default('ALL'),
});

const AdminPasswordSchema = z.object({
  password: z.string().min(4, 'Password minimal 4 karakter').max(128),
});

// Safe CSV formatter preventing spreadsheet formula injection
function csvCell(value: unknown): string {
  const str = String(value ?? '');
  const trimmed = str.replace(/\r?\n/g, ' ');
  const neutralized = /^[=+\-@\t\r]/.test(trimmed) ? `'${trimmed}` : trimmed;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function round1(val: number | null): number | null {
  if (val === null || Number.isNaN(val)) return null;
  return Math.round(val * 10) / 10;
}

function average(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const sum = nums.reduce((acc, n) => acc + n, 0);
  return round1(sum / nums.length);
}

function buildPublicRundownStats(
  evals: EvaluationSubmission[],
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
      for (const ev of evals) {
        const sr = ev.session_ratings[session.id];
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

function buildAdminOverview(
  live: SupabaseCache,
  store: LocalStore
): AdminOverviewData {
  const participants = live.participants;
  const effectiveEvaluations = getEffectiveEvaluations(live, store);
  const effectiveAttendance = getEffectiveAttendanceMap(live, store);
  const evaluations = [...effectiveEvaluations].sort((a, b) =>
    b.updated_at.localeCompare(a.updated_at)
  );

  const ikhwan = participants.filter((p) => p.role_label?.toUpperCase() === 'IKHWAN').length;
  const akhwat = participants.filter((p) => p.role_label?.toUpperCase() === 'AKHWAT').length;
  const mainPresent = participants.filter((p) => p.status === 'present').length;
  const mainAbsent = participants.length - mainPresent;
  const qrCount = participants.filter((p) => p.checked_in_method === 'qr' && p.status === 'present').length;
  const manualCount = participants.filter((p) => p.checked_in_method === 'manual' && p.status === 'present').length;

  const evalCount = evaluations.length;
  const responseRate =
    participants.length > 0 ? Math.round((evalCount / participants.length) * 1000) / 10 : 0;

  const overallRatings = evaluations.map((e) => e.overall_rating).filter((n) => n >= 1 && n <= 5);
  const allFacilityScores: number[] = [];
  const allSessionScores: number[] = [];

  for (const e of evaluations) {
    for (const fi of FACILITY_ITEMS) {
      const f = e.facility_ratings[fi.id];
      if (f && f.rating >= 1 && f.rating <= 5) allFacilityScores.push(f.rating);
    }
    for (const s of EVALUATABLE_SESSIONS) {
      const sr = e.session_ratings[s.id];
      if (sr && sr.attended && sr.rating >= 1 && sr.rating <= 5) allSessionScores.push(sr.rating);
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

  // Per-session analytics (all 61 rundown sessions for attendance, 15 evaluatable for ratings)
  const sessionAnalytics = RUNDOWN_SESSIONS.map((s) => {
    const overall: number[] = [];
    const ikhwanScores: number[] = [];
    const akhwatScores: number[] = [];
    let attendedViaEval = 0;
    let favoriteVotes = 0;

    if (s.evaluatable) {
      for (const ev of evaluations) {
        if (ev.favorite_session_id === s.id) favoriteVotes += 1;
        const sr = ev.session_ratings[s.id];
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
      const rec = effectiveAttendance[`${s.id}::${p.id}`];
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

  // Facility analytics
  const facilityAnalytics = FACILITY_ITEMS.map((fi) => {
    const all: number[] = [];
    const ik: number[] = [];
    const ak: number[] = [];
    for (const ev of evaluations) {
      const entry = ev.facility_ratings[fi.id];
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

  // Group/Class analytics across all Supabase group_name values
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
      responseRate: b.total > 0 ? Math.round((b.evaluationsCount / b.total) * 1000) / 10 : 0,
    }))
    .sort((a, b) => a.group_name.localeCompare(b.group_name));

  return {
    event: live.event,
    lastSyncedAt: new Date(live.fetchedAt || Date.now()).toISOString(),
    supabaseTables: live.supabaseTables,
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
    attendanceMap: effectiveAttendance,
    participants,
  };
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // Basic security headers for iframe-compatible SPA
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Prime Supabase cache softly on startup (non-blocking if offline)
  void fetchLiveSupabaseData(true);

  // ---------------- PUBLIC ENDPOINTS ----------------

  app.get('/api/event', async (req, res) => {
    try {
      const refresh = req.query.refresh === '1';
      const live = await fetchLiveSupabaseData(refresh);
      const store = readStore();
      const effectiveEvaluations = getEffectiveEvaluations(live, store);
      res.json({
        event: live.event,
        connected: live.supabaseTables.events && live.supabaseTables.participants,
        totalParticipants: live.participants.length,
        mainPresentCount: live.participants.filter((p) => p.status === 'present').length,
        evaluationsCount: effectiveEvaluations.length,
        lastSyncedAt: live.fetchedAt ? new Date(live.fetchedAt).toISOString() : null,
      });
    } catch (err) {
      console.error('[/api/event]', err);
      res.status(500).json({ error: 'Gagal memuat informasi kegiatan.' });
    }
  });

  app.get('/api/participants/lookup', async (req, res) => {
    try {
      const q = String(req.query.q || '').trim().toLowerCase();
      const group = String(req.query.group || '').trim();
      const role = String(req.query.role || '').trim().toUpperCase();
      const refresh = req.query.refresh === '1';

      const live = await fetchLiveSupabaseData(refresh);
      const store = readStore();
      const evaluatedIds = new Set(getEffectiveEvaluations(live, store).map((e) => e.participant_id));

      const groups = Array.from(
        new Set(live.participants.map((p) => p.group_name).filter(Boolean))
      ).sort((a, b) => a.localeCompare(b));

      const filtered = live.participants.filter((p) => {
        if (role && role !== 'ALL' && p.role_label?.toUpperCase() !== role) return false;
        if (group && group !== 'ALL' && p.group_name !== group) return false;
        if (q) {
          const hay = `${p.name} ${p.code} ${p.group_name}`.toLowerCase();
          return hay.includes(q);
        }
        return true;
      });

      const items: PublicParticipantSummary[] = filtered.slice(0, 60).map((p) => ({
        id: p.id,
        event_id: p.event_id,
        code: p.code,
        name: p.name,
        group_name: p.group_name,
        role_label: p.role_label,
        order_number: p.order_number,
        status: p.status,
        checked_in_at: p.checked_in_at,
        checked_in_method: p.checked_in_method,
        has_evaluated: evaluatedIds.has(p.id),
      }));

      res.json({
        items,
        total: live.participants.length,
        groups,
      });
    } catch (err) {
      console.error('[/api/participants/lookup]', err);
      res.status(500).json({ error: 'Gagal mencari data peserta dari Supabase.' });
    }
  });

  app.get('/api/rundown/stats', async (_req, res) => {
    try {
      const live = await fetchLiveSupabaseData(false);
      const store = readStore();
      const effectiveEvaluations = getEffectiveEvaluations(live, store);
      const effectiveAttendance = getEffectiveAttendanceMap(live, store);
      const stats = buildPublicRundownStats(effectiveEvaluations, effectiveAttendance, live.participants);
      res.json({
        totalParticipants: live.participants.length,
        mainPresentCount: live.participants.filter((p) => p.status === 'present').length,
        evaluationsCount: effectiveEvaluations.length,
        stats,
      });
    } catch (err) {
      console.error('[/api/rundown/stats]', err);
      res.status(500).json({ error: 'Gagal memuat statistik rundown.' });
    }
  });

  app.post('/api/participants/verify-code', async (req, res) => {
    try {
      const parsed = VerifyCodeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Masukkan passcode/ID peserta yang valid.',
        });
        return;
      }

      const raw = parsed.data.code.trim().toLowerCase();
      const compact = raw.replace(/[\s\-_]/g, '');

      // Refresh lightly if cache is empty
      const live = await fetchLiveSupabaseData(cache.participants.length === 0);
      const participant = live.participants.find((p) => {
        const pId = (p.id || '').toLowerCase();
        const pCode = (p.code || '').toLowerCase();
        const pCodeCompact = pCode.replace(/[\s\-_]/g, '');
        return pId === raw || pCode === raw || (compact.length >= 4 && pCodeCompact === compact);
      });

      if (!participant) {
        res.status(404).json({
          error:
            'Passcode/ID tidak ditemukan di data presensi. Periksa kembali kode pada kartu kedatangan Anda (contoh: ATQ-100-2FO).',
        });
        return;
      }

      const store = readStore();
      const existing =
        getEffectiveEvaluations(live, store).find((e) => e.participant_id === participant.id) || null;

      const summary: PublicParticipantSummary = {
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
      };

      res.json({
        participant: summary,
        existingEvaluation: existing,
      });
    } catch (err) {
      console.error('[/api/participants/verify-code]', err);
      res.status(500).json({ error: 'Gagal memverifikasi passcode/ID peserta.' });
    }
  });

  app.post('/api/evaluations', async (req, res) => {
    try {
      const parsed = EvaluationPayloadSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Data evaluasi belum lengkap atau tidak valid.',
        });
        return;
      }

      const data = parsed.data;
      const live = await fetchLiveSupabaseData(false);
      const participant = live.participants.find((p) => p.id === data.participant_id);
      if (!participant) {
        res.status(404).json({
          error: 'Data peserta tidak ditemukan di database Supabase. Silakan verifikasi ulang passcode/ID Anda.',
        });
        return;
      }

      if (
        data.participant_code &&
        data.participant_code.trim().toLowerCase() !== (participant.code || '').toLowerCase()
      ) {
        res.status(403).json({
          error: 'Passcode/ID tidak cocok dengan data peserta. Silakan verifikasi ulang.',
        });
        return;
      }

      // Sanitize session & facility keys strictly against known rundown/rubric IDs
      const cleanSessionRatings: EvaluationSubmission['session_ratings'] = {};
      for (const s of EVALUATABLE_SESSIONS) {
        const val = data.session_ratings[s.id];
        if (!val) {
          res.status(400).json({
            error: `Mohon lengkapi penilaian sesi: ${s.shortTitle || s.activity}.`,
          });
          return;
        }
        if (val.attended && (val.rating < 1 || val.rating > 5)) {
          res.status(400).json({
            error: `Mohon beri bintang (1–5) untuk sesi yang Anda ikuti: ${s.shortTitle || s.activity}.`,
          });
          return;
        }
        if (validSessionIds.has(s.id)) {
          cleanSessionRatings[s.id] = {
            attended: val.attended,
            rating: val.attended ? val.rating : 0,
            note: (val.note || '').trim().slice(0, 400),
          };
        }
      }

      const cleanFacilityRatings: EvaluationSubmission['facility_ratings'] = {};
      for (const fi of FACILITY_ITEMS) {
        const val = data.facility_ratings[fi.id];
        if (!val) {
          res.status(400).json({ error: `Mohon lengkapi penilaian fasilitas: ${fi.label}.` });
          return;
        }
        if (validFacilityIds.has(fi.id)) {
          cleanFacilityRatings[fi.id] = {
            rating: val.rating,
            note: (val.note || '').trim().slice(0, 400),
          };
        }
      }

      const nowIso = new Date().toISOString();
      const store = readStore();
      const currentEvals = getEffectiveEvaluations(live, store);
      const existingEval = currentEvals.find((e) => e.participant_id === participant.id);
      const existingLocalIdx = store.evaluations.findIndex(
        (e) => e.participant_id === participant.id
      );

      const submission: EvaluationSubmission = {
        id: existingEval ? existingEval.id : `evl_${crypto.randomBytes(6).toString('hex')}`,
        event_id: participant.event_id || live.event?.id || '',
        participant_id: participant.id,
        participant_code: participant.code,
        participant_name: participant.name,
        group_name: participant.group_name,
        role_label: participant.role_label,
        main_checkin_status: participant.status,
        main_checkin_method: participant.checked_in_method,
        overall_rating: data.overall_rating,
        nps_score: data.nps_score,
        session_ratings: cleanSessionRatings,
        facility_ratings: cleanFacilityRatings,
        favorite_session_id: validSessionIds.has(data.favorite_session_id)
          ? data.favorite_session_id
          : '',
        impression_text: data.impression_text,
        suggestion_text: data.suggestion_text,
        message_text: data.message_text,
        habit_commitment: data.habit_commitment,
        submitted_at: existingEval ? existingEval.submitted_at : nowIso,
        updated_at: nowIso,
      };

      if (existingLocalIdx >= 0) {
        store.evaluations[existingLocalIdx] = submission;
      } else {
        store.evaluations.push(submission);
      }

      // Automatically integrate attended evaluation sessions into per-session attendance table
      // (Only fills unmarked entries so manual admin records are never overwritten)
      const currentAttendance = getEffectiveAttendanceMap(live, store);
      const autoSyncedAttendance: SessionAttendanceRecord[] = [];
      for (const [sid, val] of Object.entries(cleanSessionRatings)) {
        if (!val.attended) continue;
        const key = `${sid}::${participant.id}`;
        const existing = currentAttendance[key];
        if (!existing || existing.status === 'unmarked') {
          const rec: SessionAttendanceRecord = {
            session_id: sid,
            participant_id: participant.id,
            status: 'present',
            note: 'Tercatat otomatis dari pengisian evaluasi peserta',
            updated_at: nowIso,
            source: 'evaluation',
          };
          store.session_attendance[key] = rec;
          autoSyncedAttendance.push(rec);
        }
      }

      writeStore(store);

      // Sync to Supabase tables when available
      await Promise.all([
        trySyncEvaluationToSupabase(submission),
        trySyncAttendanceToSupabase(autoSyncedAttendance, submission.event_id),
      ]);

      const existingIdx = existingEval ? 0 : -1;

      res.status(existingIdx >= 0 ? 200 : 201).json({
        updated: existingIdx >= 0,
        id: submission.id,
        participant_name: submission.participant_name,
        participant_code: submission.participant_code,
        submitted_at: submission.submitted_at,
        autoAttendanceMarked: autoSyncedAttendance.length,
      });
    } catch (err) {
      console.error('[POST /api/evaluations]', err);
      res.status(500).json({ error: 'Gagal menyimpan evaluasi. Silakan coba beberapa saat lagi.' });
    }
  });

  // ---------------- ADMIN AUTH ENDPOINTS ----------------

  app.get('/api/admin/auth-status', (req, res) => {
    const source = getAuthSource();
    const token = extractBearerToken(req);
    res.json({
      configured: source !== 'none',
      source,
      authenticated: isTokenValid(token),
    });
  });

  app.post('/api/admin/setup', (req, res) => {
    try {
      const source = getAuthSource();
      if (source !== 'none') {
        res.status(409).json({
          error: 'Password admin sudah dikonfigurasi. Silakan masuk menggunakan password tersebut.',
        });
        return;
      }

      const parsed = AdminPasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Password tidak valid.' });
        return;
      }

      const store = readStore();
      if (store.admin_auth?.hash) {
        res.status(409).json({ error: 'Password admin sudah dibuat.' });
        return;
      }

      const { salt, hash } = hashPassword(parsed.data.password);
      store.admin_auth = { salt, hash, created_at: new Date().toISOString() };
      writeStore(store);

      const token = issueSessionToken();
      res.status(201).json({ token, source: 'claimed' });
    } catch (err) {
      console.error('[POST /api/admin/setup]', err);
      res.status(500).json({ error: 'Gagal menyiapkan password admin.' });
    }
  });

  app.post('/api/admin/login', (req, res) => {
    try {
      const parsed = AdminPasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Masukkan password admin yang valid.' });
        return;
      }

      const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
      const store = readStore();
      let ok = false;

      if (envPasscode.length > 0) {
        ok = timingSafeEqualString(parsed.data.password, envPasscode);
      } else if (store.admin_auth?.hash) {
        ok = verifyPassword(parsed.data.password, store.admin_auth);
      } else {
        res.status(400).json({
          error: 'Password admin belum dibuat. Silakan lakukan pengaturan awal terlebih dahulu.',
        });
        return;
      }

      if (!ok) {
        res.status(401).json({ error: 'Password admin tidak sesuai.' });
        return;
      }

      const token = issueSessionToken();
      res.json({ token, source: envPasscode.length > 0 ? 'env' : 'claimed' });
    } catch (err) {
      console.error('[POST /api/admin/login]', err);
      res.status(500).json({ error: 'Gagal memproses login admin.' });
    }
  });

  app.post('/api/admin/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) adminSessions.delete(token);
    res.json({ ok: true });
  });

  app.post('/api/admin/change-password', requireAdmin, (req, res) => {
    try {
      if ((process.env.ADMIN_PASSCODE || '').trim().length > 0) {
        res.status(400).json({
          error: 'Password dikelola melalui environment variable ADMIN_PASSCODE di Settings.',
        });
        return;
      }
      const parsed = AdminPasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Password baru tidak valid.' });
        return;
      }
      const store = readStore();
      const { salt, hash } = hashPassword(parsed.data.password);
      store.admin_auth = { salt, hash, created_at: new Date().toISOString() };
      writeStore(store);
      res.json({ ok: true });
    } catch (err) {
      console.error('[POST /api/admin/change-password]', err);
      res.status(500).json({ error: 'Gagal memperbarui password admin.' });
    }
  });

  // ---------------- PROTECTED ADMIN ENDPOINTS ----------------

  app.get('/api/admin/overview', requireAdmin, async (req, res) => {
    try {
      const refresh = req.query.refresh === '1';
      const live = await fetchLiveSupabaseData(refresh);
      const store = readStore();
      res.json(buildAdminOverview(live, store));
    } catch (err) {
      console.error('[GET /api/admin/overview]', err);
      res.status(500).json({ error: 'Gagal memuat data dashboard admin.' });
    }
  });

  app.post('/api/admin/attendance', requireAdmin, async (req, res) => {
    try {
      const parsed = AttendanceUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Data presensi tidak valid.' });
        return;
      }

      const { session_id, participant_id, status, note } = parsed.data;
      if (!validSessionIds.has(session_id)) {
        res.status(400).json({ error: 'ID sesi rundown tidak ditemukan.' });
        return;
      }

      const live = await fetchLiveSupabaseData(false);
      const participant = live.participants.find((p) => p.id === participant_id);
      if (!participant) {
        res.status(404).json({ error: 'Peserta tidak ditemukan di Supabase.' });
        return;
      }

      const store = readStore();
      const key = `${session_id}::${participant_id}`;
      const record: SessionAttendanceRecord = {
        session_id,
        participant_id,
        status,
        note: note.trim(),
        updated_at: new Date().toISOString(),
        source: 'manual',
      };
      store.session_attendance[key] = record;
      writeStore(store);

      await trySyncAttendanceToSupabase([record], participant.event_id || live.event?.id || '');
      res.json({ record });
    } catch (err) {
      console.error('[POST /api/admin/attendance]', err);
      res.status(500).json({ error: 'Gagal menyimpan presensi sesi.' });
    }
  });

  app.post('/api/admin/attendance/bulk', requireAdmin, async (req, res) => {
    try {
      const parsed = BulkAttendanceSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Parameter pembaruan massal tidak valid.' });
        return;
      }

      const { session_id, mode, role_filter, group_filter } = parsed.data;
      if (!validSessionIds.has(session_id)) {
        res.status(400).json({ error: 'ID sesi rundown tidak ditemukan.' });
        return;
      }

      const live = await fetchLiveSupabaseData(false);
      const targets = live.participants.filter((p) => {
        if (role_filter !== 'ALL' && p.role_label?.toUpperCase() !== role_filter) return false;
        if (group_filter !== 'ALL' && p.group_name !== group_filter) return false;
        return true;
      });

      const store = readStore();
      const nowIso = new Date().toISOString();
      const updatedRecords: SessionAttendanceRecord[] = [];

      for (const p of targets) {
        const key = `${session_id}::${p.id}`;
        let nextStatus: SessionAttendanceStatus | null = null;
        let source: SessionAttendanceRecord['source'] = 'manual';
        let note = '';

        if (mode === 'sync_main_present') {
          nextStatus = p.status === 'present' ? 'present' : 'absent';
          source = 'supabase_sync';
          note =
            p.status === 'present'
              ? `Disinkronkan dari presensi utama (${p.checked_in_method.toUpperCase()})`
              : 'Belum check-in pada presensi utama Supabase';
        } else if (mode === 'mark_all_present') {
          nextStatus = 'present';
          source = 'manual';
          note = 'Ditandai hadir massal oleh admin';
        } else if (mode === 'reset_unmarked') {
          nextStatus = 'unmarked';
          source = 'manual';
          note = '';
        }

        if (nextStatus !== null) {
          const rec: SessionAttendanceRecord = {
            session_id,
            participant_id: p.id,
            status: nextStatus,
            note,
            updated_at: nowIso,
            source,
          };
          store.session_attendance[key] = rec;
          updatedRecords.push(rec);
        }
      }

      writeStore(store);
      await trySyncAttendanceToSupabase(updatedRecords, live.event?.id || '');
      const refreshed = await fetchLiveSupabaseData(true);
      res.json({
        updatedCount: updatedRecords.length,
        attendanceMap: getEffectiveAttendanceMap(refreshed, store),
      });
    } catch (err) {
      console.error('[POST /api/admin/attendance/bulk]', err);
      res.status(500).json({ error: 'Gagal memperbarui presensi massal.' });
    }
  });

  app.delete('/api/admin/evaluations/:id', requireAdmin, async (req, res) => {
    try {
      const targetId = String(req.params.id || '');
      const live = await fetchLiveSupabaseData(false);
      const store = readStore();
      const deletedFromCloud = await tryDeleteEvaluationFromSupabase(targetId);
      const next = store.evaluations.filter((e) => e.id !== targetId);
      const existedLocally = next.length !== store.evaluations.length;
      if (existedLocally) {
        store.evaluations = next;
        writeStore(store);
      }
      if (!existedLocally && !deletedFromCloud && !live.supabaseTables.evaluations) {
        res.status(404).json({ error: 'Data evaluasi tidak ditemukan.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('[DELETE /api/admin/evaluations]', err);
      res.status(500).json({ error: 'Gagal menghapus data evaluasi.' });
    }
  });

  app.get('/api/admin/export/evaluations.csv', requireAdmin, async (_req, res) => {
    const live = await fetchLiveSupabaseData(false);
    const store = readStore();
    const effectiveEvaluations = getEffectiveEvaluations(live, store);
    const sessionCols = EVALUATABLE_SESSIONS.map((s) => `${s.time} ${s.shortTitle || s.activity}`);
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

    const rows = effectiveEvaluations.map((e) => {
      const sVals = EVALUATABLE_SESSIONS.map((s) => {
        const sr = e.session_ratings[s.id];
        return sr && sr.attended ? sr.rating : 'Tidak Hadir';
      });
      const fVals = FACILITY_ITEMS.map((f) => e.facility_ratings[f.id]?.rating ?? '');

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

    const csvContent = `\uFEFF${headers.map(csvCell).join(',')}\r\n${rows.join('\r\n')}`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="evaluasi-tahfizh-camp-2026.csv"');
    res.send(csvContent);
  });

  app.get('/api/admin/export/attendance.csv', requireAdmin, async (req, res) => {
    const live = await fetchLiveSupabaseData(false);
    const store = readStore();
    const effectiveAttendance = getEffectiveAttendanceMap(live, store);
    const sessionIdParam = String(req.query.session_id || '').trim();

    const targetSessions =
      sessionIdParam && validSessionIds.has(sessionIdParam)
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

    const rows = live.participants.map((p) => {
      const attCols = targetSessions.map((s) => {
        const rec = effectiveAttendance[`${s.id}::${p.id}`];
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

    const csvContent = `\uFEFF${headers.map(csvCell).join(',')}\r\n${rows.join('\r\n')}`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csvContent);
  });

  // Unknown API route handler
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  // Vite middleware in dev, static dist/ in prod
  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

void startServer();
