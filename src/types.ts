export type RoleLabel = 'IKHWAN' | 'AKHWAT';

export type MainAttendanceStatus = 'present' | 'absent' | string;

export type SessionAttendanceStatus =
  | 'present'
  | 'late'
  | 'excused'
  | 'absent'
  | 'unmarked';

export type SessionCategory =
  | 'materi'
  | 'tahfizh'
  | 'ibadah'
  | 'olahraga'
  | 'konsumsi'
  | 'outdoor'
  | 'istirahat'
  | 'administrasi';

export interface SupabaseEvent {
  id: string;
  title: string;
  organization: string;
  date: string;
  time_label: string;
  location: string;
  description: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface SupabaseParticipant {
  id: string;
  event_id: string;
  code: string;
  name: string;
  group_name: string;
  role_label: string;
  order_number: number;
  status: MainAttendanceStatus;
  checked_in_at: string | null;
  checked_in_method: string;
  note: string;
  created_at: string;
  updated_at: string;
}

export interface PublicParticipantSummary {
  id: string;
  event_id: string;
  code: string;
  name: string;
  group_name: string;
  role_label: string;
  order_number: number;
  status: MainAttendanceStatus;
  checked_in_at: string | null;
  checked_in_method: string;
  has_evaluated: boolean;
}

export interface RundownDay {
  dayNumber: number;
  label: string;
  shortLabel: string;
  dateHijri: string;
  dateGregorian: string;
  piketLeaders: string;
}

export interface RundownSession {
  id: string;
  day: number;
  time: string;
  activity: string;
  shortTitle?: string;
  officerIkhwan: string;
  venueIkhwan: string;
  officerAkhwat: string;
  venueAkhwat: string;
  category: SessionCategory;
  evaluatable: boolean;
}

export interface FacilityItem {
  id: string;
  label: string;
  description: string;
}

export interface SessionRatingEntry {
  attended: boolean;
  rating: number;
  note?: string;
}

export interface FacilityRatingEntry {
  rating: number;
  note?: string;
}

export interface EvaluationSubmission {
  id: string;
  event_id: string;
  participant_id: string;
  participant_code: string;
  participant_name: string;
  group_name: string;
  role_label: string;
  main_checkin_status: string;
  main_checkin_method: string;
  overall_rating: number;
  nps_score: number;
  session_ratings: Record<string, SessionRatingEntry>;
  facility_ratings: Record<string, FacilityRatingEntry>;
  favorite_session_id: string;
  impression_text: string;
  suggestion_text: string;
  message_text: string;
  habit_commitment: string;
  submitted_at: string;
  updated_at: string;
}

export interface SessionAttendanceRecord {
  session_id: string;
  participant_id: string;
  status: SessionAttendanceStatus;
  note: string;
  updated_at: string;
  source: 'manual' | 'supabase_sync' | 'evaluation';
}

export interface PublicRundownStat {
  session_id: string;
  attendance_counts: Record<SessionAttendanceStatus, number>;
  evaluation_count: number;
  avg_rating: number | null;
}

export interface AuthStatusResponse {
  configured: boolean;
  source: 'env' | 'claimed' | 'none';
  authenticated: boolean;
}

export interface AdminOverviewData {
  event: SupabaseEvent | null;
  lastSyncedAt: string;
  supabaseTables: {
    events: boolean;
    participants: boolean;
    evaluations: boolean;
    session_attendance: boolean;
  };
  totals: {
    participants: number;
    ikhwan: number;
    akhwat: number;
    mainPresent: number;
    mainAbsent: number;
    qrCount: number;
    manualCount: number;
    evaluationsCount: number;
    responseRate: number;
    avgOverallRating: number | null;
    avgFacilityRating: number | null;
    avgSessionRating: number | null;
    npsScore: number | null;
    promoters: number;
    passives: number;
    detractors: number;
  };
  sessionAnalytics: Array<{
    id: string;
    day: number;
    time: string;
    label: string;
    fullTitle: string;
    category: SessionCategory;
    evaluatable: boolean;
    avgOverall: number | null;
    avgIkhwan: number | null;
    avgAkhwat: number | null;
    ratingCount: number;
    attendedCount: number;
    attendanceStatusCounts: Record<SessionAttendanceStatus, number>;
    favoriteVotes: number;
  }>;
  facilityAnalytics: Array<{
    id: string;
    label: string;
    description: string;
    avgOverall: number | null;
    avgIkhwan: number | null;
    avgAkhwat: number | null;
    count: number;
  }>;
  groupAnalytics: Array<{
    group_name: string;
    role_label: string;
    total: number;
    mainPresent: number;
    evaluationsCount: number;
    avgRating: number | null;
    responseRate: number;
  }>;
  evaluations: EvaluationSubmission[];
  attendanceMap: Record<string, SessionAttendanceRecord>;
  participants: SupabaseParticipant[];
}
