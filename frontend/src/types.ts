export type Role = "admin" | "analyst" | "client";
export type Level = "low" | "medium" | "high";
export type AlertStatus = "new" | "in_progress" | "confirmed" | "rejected" | "closed";

export interface User {
  id: number;
  username: string;
  full_name: string;
  email: string | null;
  role: Role;
  is_active: boolean;
  created_at: string | null;
  last_login_at: string | null;
  permissions: string[];
  account_id?: string | null;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export interface Reason {
  kind: string;
  weight: number;
  text: string;
  pattern_id?: number;
  pattern_type?: string;
}

export interface Contribution {
  feature: string;
  label: string;
  value: number | null;
  display?: string | null;
  contribution: number;
}

export interface Assessment {
  risk_score: number;
  risk_level: Level;
  risk_level_label: string;
  ml_probability: number | null;
  ml_component: number;
  graph_score: number;
  temporal_score: number;
  anomaly_score: number;
  model_version: string | null;
  as_of_step: number | null;
  reasons?: Reason[];
  contributions?: Contribution[];
}

export interface Tx {
  id: number;
  tx_ref: string;
  step: number;
  occurred_at: string;
  type: string;
  amount: number;
  origin: string;
  dest: string;
  is_fraud: number | null;
  is_flagged_fraud: number | null;
  assessment: Assessment | null;
  role?: string;
}

export interface AccountBrief {
  id: string;
  kind: string;
  holder_name: string | null;
  email: string | null;
  phone: string | null;
  first_step: number | null;
  last_step: number | null;
}

export interface Pattern {
  id: number;
  pattern_type: string;
  label: string;
  category: "graph" | "temporal";
  main_account: string;
  accounts: string[];
  tx_count: number;
  step_start: number;
  step_end: number;
  start_at: string;
  end_at: string;
  total_amount: number;
  severity: number;
  description: string;
  details: Record<string, unknown> | null;
  transactions?: Tx[];
}

export interface AlertRow {
  id: number;
  alert_ref: string;
  created_at: string;
  updated_at: string | null;
  title: string;
  summary: string;
  risk_score: number;
  risk_level: Level;
  risk_level_label: string;
  reasons: string[];
  pattern_types: string[];
  pattern_labels: string[];
  status: AlertStatus;
  status_label: string;
  detected_step: number;
  detected_at: string;
  total_amount: number;
  assigned_to: string | null;
}

export interface AlertEvent {
  id: number;
  created_at: string;
  username: string | null;
  event_type: string;
  from_status: string | null;
  to_status: string | null;
  comment: string | null;
}

export interface NotificationRow {
  id: number;
  alert_id: number;
  alert_ref?: string;
  account_id: string;
  channel: "email" | "sms";
  recipient: string;
  subject: string | null;
  body: string;
  status: string;
  error: string | null;
  created_at: string;
  sent_at: string | null;
}

export interface AlertDetail extends AlertRow {
  transactions: Tx[];
  accounts: AccountBrief[];
  patterns: Pattern[];
  events: AlertEvent[];
  notifications: NotificationRow[];
}

export interface TxDetail extends Tx {
  oldbalance_org: number | null;
  newbalance_orig: number | null;
  oldbalance_dest: number | null;
  newbalance_dest: number | null;
  patterns: Pattern[];
  alerts: { alert_ref: string; status: string; status_label: string; risk_level: Level; risk_score: number; title: string; role: string }[];
  origin_account: AccountBrief | null;
  dest_account: AccountBrief | null;
}

export interface Overview {
  transactions: number;
  accounts: number;
  first_step: number | null;
  last_step: number | null;
  first_datetime: string | null;
  last_datetime: string | null;
  last_analysis: { id: number; finished_at: string | null; as_of_step: number | null; stats: Record<string, unknown> } | null;
  model: { version: string; selected_model: string; threshold: number; test_metrics: Record<string, number> | null } | null;
  alerts: number;
}

export interface SeriesPoint {
  bucket: number;
  step: number;
  datetime: string;
  transactions: number;
  amount: number;
  high_risk: number;
  medium_risk: number;
  transfers: number;
  alerts: number;
}

export interface Dashboard {
  period: { step_from: number | null; step_to: number | null; from: string | null; to: string | null; bucket_hours: number };
  kpis: {
    transactions: number;
    total_amount: number;
    analyzed: number;
    suspicious: number;
    moderate: number;
    suspicious_amount: number;
    alerts_total: number;
    alerts_pending: number;
    notifications_sent: number;
  };
  risk_levels: Record<string, { count: number; amount: number }>;
  alerts_by_status: Record<string, { label: string; count: number }>;
  alerts_by_level: Record<string, number>;
  alerts_daily: { day: number; date: string; alerts: number }[];
  by_type: { type: string; count: number; amount: number; high_risk: number }[];
  patterns: { pattern_type: string; label: string; count: number; high_severity: number }[];
  series: SeriesPoint[];
  overview: Overview;
}

export interface GraphNode {
  id: string;
  kind: string;
  is_center: boolean;
  in_alert: boolean;
  tx_in: number;
  tx_out: number;
  amount_in: number;
  amount_out: number;
  max_risk: number;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  count: number;
  amount: number;
  max_risk: number;
  types: string[];
  tx_refs: string[];
  first_step: number;
  last_step: number;
  highlight: boolean;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  centers: string[];
  truncated: boolean;
  stats: Record<string, number | null>;
}

export interface ToolTrace {
  tool: string;
  input: Record<string, unknown>;
  is_error: boolean;
  references: string[];
}

export interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  tool_trace: ToolTrace[];
  references: string[];
  mode: string | null;
  created_at: string;
}

export interface ScoreResult {
  step: number;
  occurred_at: string;
  risk_score: number;
  risk_level: Level;
  risk_level_label: string;
  ml_probability: number | null;
  ml_component: number;
  graph_score: number;
  temporal_score: number;
  anomaly_score: number;
  model_version: string | null;
  decision_threshold: number | null;
  reasons: Reason[];
  contributions: Contribution[];
  history_used: number;
  persisted: boolean;
  tx_ref?: string;
  alert_ref?: string | null;
  notifications?: number;
}
