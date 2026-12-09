export interface AppUser {
  id: string;
  name: string | null;
  email: string | null;
  avatarUrl: string | null;
  provider: 'clerk' | 'supabase' | 'local';
}

export interface DetectedObject {
  class: string;
  score: number;
  bbox: [number, number, number, number]; // x, y, width, height (pixels)
  position: string; // "center", "left", "top right", ...
  distance?: string; // optional estimated distance label for sample/calibrated views
}

export interface SessionRecord {
  id: string;
  kind: 'objects' | 'text' | 'scene' | 'search' | 'memory';
  content: string;
  objects: DetectedObject[] | null;
  latency_ms: number | null;
  created_at: string;
}

export type VoiceAnnouncementMode = 'all' | 'important' | 'new' | 'disabled';

export interface LiveTrackedObject {
  track_id: number;
  display_id: string;
  class_id: number;
  class_name: string;
  confidence: number;
  bbox: [number, number, number, number];
  bbox_norm: [number, number, number, number];
  position: string;
  movement: 'Moving Left' | 'Moving Right' | 'Moving Up' | 'Moving Down' | 'Stationary';
  trail: [number, number][];
  first_seen?: number;
  last_seen?: number;
  status: string;
}

export interface LiveDetectionMessage {
  type: 'detections' | 'status' | 'error' | 'pong';
  frame_id?: number;
  timestamp?: number;
  frame_width?: number;
  frame_height?: number;
  inference_ms?: number;
  processing_fps?: number;
  counts?: Record<string, number>;
  unique_ids?: number;
  detections?: LiveTrackedObject[];
  message?: string;
  status?: string;
  model?: string | null;
  device?: string;
}

export interface BackendModelStatus {
  status: 'ready' | 'loading' | 'missing_weights' | 'error' | 'idle' | 'offline';
  loaded: boolean;
  model: string | null;
  runtime: string;
  device: string;
  providers: string[];
  class_count: number;
  classes: string[];
  load_ms: number | null;
  error: string | null;
  tracker: string;
  custom_model_note?: string;
}

export interface LiveActivityEvent {
  id: string;
  time: string;
  text: string;
  kind: 'detected' | 'moved' | 'left' | 'system';
}

export type NavSection =
  | 'home'
  | 'companion'
  | 'monitor'
  | 'memory'
  | 'reader'
  | 'travel'
  | 'awareness'
  | 'campus'
  | 'helper'
  | 'moments'
  | 'lab'
  | 'settings';

export type CompanionMode = 'continuous' | 'quiet' | 'important' | 'new';

export interface ObjectMemoryItem {
  id: string;
  object: string;
  timestamp: string;
  position: string;
  scene: string;
  user_label: string;
  has_snapshot: boolean;
  snapshot_b64?: string | null;
  confidence: number;
}

export interface TrustedContact {
  id: string;
  name: string;
  phone: string;
  email: string;
  channel: string;
  created_at: string;
}

export interface HelperRequestRecord {
  id: string;
  contact_id?: string | null;
  contact_name: string;
  message: string;
  location_text: string;
  has_snapshot: boolean;
  status: string;
  created_at: string;
}

export interface CampusNeighborEdge {
  target_id: string;
  instruction: string;
}

export interface CampusLocation {
  id: string;
  marker_id: number;
  qr_code: string;
  name: string;
  description: string;
  neighbors: CampusNeighborEdge[];
}

export interface VisualMomentItem {
  id: string;
  title: string;
  summary: string;
  tags: string[];
  snapshot_b64?: string | null;
  created_at: string;
}
