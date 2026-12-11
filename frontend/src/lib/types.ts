export type IntentType =
  | "registration"
  | "symptom_report"
  | "specialty_ent_dental"
  | "specialty_other"
  | "lab_diagnostic"
  | "exam_cooperation"
  | "inquiry"
  | "emergency"
  | "general"

export interface SemanticFrame {
  intent: IntentType
  specialty: string | null
  visit_reason: string | null
  symptoms: string[]
  body_location: string | null
  onset: string | null
  severity: string | null
  allergy_status: string
  medication_status: string
  needs_human_review: boolean
  review_reasons: string[]
  summary_for_clinician: string
  patient_confirmation_text: string
  suggested_action: string
  doctor_quick_responses: string[]
}

export type RecognitionStatus =
  | "recognized"
  | "low_confidence"
  | "out_of_vocabulary"
  | "hands_not_detected"
  | "no_movement"
  | "invalid_video"

export interface ClauseRecognitionItem {
  translation: string
  gloss_sequence: string[]
  confidence: number
}

export interface MotionDiagnostics {
  num_frames: number
  duration_seconds: number
  hand_ratio: number
  hand_velocity: number
  has_left_hand: boolean
  has_right_hand: boolean
  clauses?: string[] | null
  clause_items?: ClauseRecognitionItem[] | null
  ood_similarity?: number | null
  ood_top_matches?: string[] | null
}

export interface RecognizeResponse {
  sample_id: string | null
  is_recognized?: boolean
  recognition_status?: RecognitionStatus
  fallback_message?: string | null
  gloss_sequence: string[]
  translation: string
  vsl_text?: string | null
  confidence: number
  semantic_frame: SemanticFrame
  extracted_frames?: number[][]
  diagnostics?: MotionDiagnostics
}

export interface QuickReplyItem {
  text: string
  vsl_text: string
}

export interface PatientAck {
  action: "understood" | "yes" | "no" | "need_help"
  note: string
  acked_at: string
}

export interface DoctorReply {
  ticket_number: string
  message: string
  vsl_text?: string | null
  clinician_name: string
  replied_at: string
  category?: "insurance" | "direction" | "vital_signs" | "question_yes_no" | "emergency" | "general"
  matched_sample_id?: string | null
  vsl_mode?: "full_sentence" | "stitched" | "text_only"
  vsl_glosses?: string[]
  missing_terms?: string[]
  patient_quick_replies?: string[]
  patient_quick_reply_items?: QuickReplyItem[]
  send_vsl?: boolean
  patient_ack?: PatientAck | null
}

export interface DialogueMessage {
  id: number
  sender: "patient" | "clinician"
  sender_name?: string
  text: string
  vsl_text?: string | null
  category?: string
  source?: string
  gloss_sequence?: string[]
  matched_sample_id?: string | null
  vsl_mode?: "full_sentence" | "stitched" | "text_only"
  vsl_glosses?: string[]
  missing_terms?: string[]
  patient_quick_replies?: string[]
  patient_quick_reply_items?: QuickReplyItem[]
  send_vsl?: boolean
  timestamp: string
}

export interface VslPreviewResponse {
  mode: "full_sentence" | "stitched" | "text_only"
  matched_sample_id: string | null
  vsl_glosses: string[]
  vsl_text?: string | null
  missing_terms: string[]
  translation_source?:
    | "exact_dataset"
    | "safety_rule"
    | "tfidf_rag"
    | "gemini_rag"
    | "offline_lexicon"
    | "empty"
}

export interface VslSynthesizeResponse {
  mode: "full_sentence" | "stitched" | "text_only"
  video_id: string | null
  text: string
  gloss_sequence: string[]
  vsl_text?: string | null
  missing_terms: string[]
  fps: number
  num_frames: number
  gloss_frame_boundaries: GlossFrameBoundary[]
  frames: number[][]
}

export type CallStatus =
  | "waiting"
  | "pre_alert"
  | "calling"
  | "on_the_way"
  | "served"

export type SessionStatus = "waiting" | "in_progress" | "served" | "cancelled"

export type StaffRole = "receptionist" | "clinician" | "admin"

export type QueueScope = "all" | "mine" | "unassigned"

export interface StaffUser {
  id: string
  username: string
  full_name: string
  role: StaffRole
  default_room: string
  is_active: boolean
  last_login_at?: string | null
}

export interface AuthLoginResponse {
  access_token: string
  token_type: string
  expires_in_hours: number
  staff: StaffUser
}

export interface KioskDevice {
  kiosk_id: string
  label: string
  room_name: string
  active_ticket?: string | null
  online: boolean
  last_seen_at?: string | null
}

export interface KioskStateResponse {
  kiosk_id: string
  label: string
  room_name: string
  online: boolean
  active_ticket?: string | null
  active_session?: TicketStatusResponse | null
}

export interface QueueCase {
  session_id?: string
  ticket_number: string
  session_date?: string
  patient_name: string
  status: "confirmed" | "edited" | "need_help" | "awaiting_intake"
  confirmed_text: string
  gloss_sequence?: string[]
  vsl_text?: string | null
  confidence?: number
  semantic_frame: SemanticFrame
  created_at: string
  session_status?: SessionStatus
  kiosk_id?: string | null
  assigned_staff_id?: string | null
  assigned_staff_name?: string | null
  assigned_at?: string | null
  qr_pass_enabled?: boolean
  call_status?: CallStatus
  assigned_room?: string | null
  called_at?: string | null
  called_at_ts?: number | null
  on_the_way_at?: string | null
  call_count?: number
  call_vsl_text?: string | null
  doctor_reply?: DoctorReply | null
  messages?: DialogueMessage[]
}

export interface TicketStatusResponse {
  ticket_number: string
  patient_name: string
  status?: "confirmed" | "edited" | "need_help" | "awaiting_intake"
  confirmed_text?: string
  session_status?: SessionStatus
  kiosk_id?: string | null
  assigned_staff_id?: string | null
  assigned_staff_name?: string | null
  call_status: CallStatus
  assigned_room?: string | null
  called_at?: string | null
  called_at_ts?: number | null
  on_the_way_at?: string | null
  call_count: number
  call_vsl_text?: string | null
  qr_pass_enabled?: boolean
  people_ahead: number
  total_waiting: number
  is_emergency: boolean
  created_at?: string | null
  specialty?: string | null
  doctor_reply?: DoctorReply | null
  messages?: DialogueMessage[]
}

export interface QueueResponse {
  total_cases: number
  served_count: number
  cases: QueueCase[]
  doctor_replies?: Record<string, DoctorReply>
  served_tickets?: string[]
}

export interface ConfirmPayload {
  ticket_number?: string
  kiosk_id?: string
  patient_name?: string
  status?: "confirmed" | "edited" | "need_help"
  confirmed_text: string
  gloss_sequence?: string[]
  vsl_text?: string | null
  confidence?: number
  semantic_frame: SemanticFrame
}

export interface ConfirmResponse {
  success: boolean
  ticket_number: string
  created_at: string
  message: string
}

export interface SampleScenario {
  id: string
  category?: string
  title: string
  glosses: string[]
  translation: string
  description: string
}

export interface GlossFrameBoundary {
  gloss: string
  start: number
  end: number
}

export interface SampleKeypointsResponse {
  video_id: string
  sentence_id: string
  num_frames: number
  fps: number
  ground_truth_glosses: string[]
  ground_truth_translation: string
  gloss_frame_boundaries: GlossFrameBoundary[]
  frames: number[][]
  recognition: RecognizeResponse
}

export interface HealthResponse {
  status: string
  samples_loaded: number
  database?: {
    configured: boolean
    connected: boolean
    mode: "mongodb" | "in_memory_fallback" | string
    db_name?: string | null
    error?: string | null
  }
  ai_engine: {
    is_ready: boolean
    checkpoint: string | null
    device: string | null
  }
}

export interface SignBridgeDesktopBridge {
  isElectron: boolean
  openOrFocusPatientScreen: (
    kioskId: string,
  ) => Promise<{ ok: boolean; kioskId: string }>
  closePatientScreen?: () => Promise<{ ok: boolean }>
  getDisplaysInfo: () => Promise<{
    displayCount: number
    hasSecondDisplay: boolean
    kioskId: string
  }>
}

declare global {
  interface Window {
    signbridgeDesktop?: SignBridgeDesktopBridge
  }
}

