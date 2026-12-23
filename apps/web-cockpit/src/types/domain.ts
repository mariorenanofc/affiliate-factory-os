import type { CaptionPhrase } from "../remotion/ProductPromoVertical";

export type StationId =
  | "start"
  | "ideas"
  | "hot_offers"
  | "evaluate"
  | "publish"
  | "templates"
  | "automation"
  | "growth"
  | "analytics"
  | "rules";

export interface SetupItem {
  id: string;
  title: string;
  required: boolean;
  why: string;
  without_it: string;
  unlocks: string;
  steps: string[];
  link: string;
  link_label: string;
  done: boolean;
}

export interface SetupStatus {
  items: SetupItem[];
  required_pending: string[];
  can_start: boolean;
  mode: "manual" | "completo";
  daily_flow: string[];
  onboarding_completed: boolean;
}

export interface VerifyKeyResult {
  ok: boolean;
  message: string;
}

export interface UploadImageResponse {
  image_url: string;
}

export interface ApiCapabilities {
  gemini_active: boolean;
  shopee_api_active: boolean;
  meli_token_active: boolean;
  youtube_api_active: boolean;
  hybrid_mode: boolean;
}

export interface HealthResponse {
  status: string;
  capabilities: ApiCapabilities;
}

export interface DashboardMetrics {
  total_products: number;
  compliant_products: number;
  generated_videos: number;
  published_videos: number;
  today_generated_videos: number;
  daily_goal_target: number;
  avg_commission_rate: number;
  vitrine_ratio_pct: number;
}

export interface SeasonalWindow {
  month: number;
  month_name: string;
  wave_title: string;
  double_date: string;
  hot_niches: string[];
  hook_angle: string;
  vitrine_tip: string;
  lead_days?: number;
  rationale?: string;
}

export interface SeasonalIntelligence {
  reference_date: string;
  current_window: SeasonalWindow;
  predictive_t35_window: SeasonalWindow;
}

export interface DashboardSummaryResponse {
  metrics: DashboardMetrics;
  seasonal_snapshot: SeasonalIntelligence;
}

export interface NicheProfile {
  id: number;
  name: string;
  slug: string;
  description: string;
  account_label: string;
  vitrine_rule: string;
  target_commission_min: number;
  default_voice: string;
  accent_color: string;
}

export interface ProductItem {
  id: number;
  niche_profile_id: number;
  title: string;
  platform: string;
  category: string;
  original_url: string;
  affiliate_url: string;
  sub_id: string;
  price: number;
  normal_price?: number | null;
  flash_sale_ends_at?: string;
  is_flash_sale?: number;
  commission_rate: number;
  estimated_commission: number;
  net_commission?: number;
  inss_discount?: number;
  sales_count: number;
  affiliate_competition: number;
  has_ranking_video: number;
  blue_ocean_score: number;
  image_url: string;
  in_vitrine: number;
  visual_style: string;
  compliance_status: "approved" | "warning" | "blocked" | string;
  compliance_notes_json: string[];
  source_tag: string;
  needs_review?: boolean;
}

export interface UrlInspectionResult {
  title: string;
  platform: string;
  original_url: string;
  affiliate_url?: string;
  price: number;
  price_found?: boolean;
  commission_rate: number;
  estimated_commission: number;
  image_url: string;
  blue_ocean_score: number;
  visual_style: string;
  compliance_status: string;
  compliance_notes: string[];
}

export interface ComplianceAudit {
  shopee_video_ready?: boolean;
  meli_clips_ready?: boolean;
  pixel_faithful_product?: boolean;
  no_external_watermark?: boolean;
  warnings?: string[];
  copy_engine?: string;
  shopee_upload_checklist?: string[];
}

export interface CreativeJob {
  id: number;
  product_id: number;
  product_title: string;
  product_platform: string;
  product_affiliate_url: string;
  product_price: number;
  product_commission_rate: number;
  product_in_vitrine: number;
  product_score: number;
  product_image_url?: string;
  hook: string;
  narration_script: string;
  captions_json: CaptionPhrase[];
  hashtags_shopee: string;
  hashtags_social: string;
  dm_keyword: string;
  dm_reply_text: string;
  visual_prompt?: string;
  render_engine?: string;
  audio_url: string;
  cutout_url: string;
  scene_url: string;
  video_url: string;
  duration_sec: number;
  compliance_audit_json: ComplianceAudit;
  status: string;
  fidelity_state?: string;
  fidelity_audit_required?: number;
  views_count?: number;
  sales_count?: number;
  created_at: string;
}

export interface TrendKeywordItem {
  keyword: string;
  traffic?: string;
  url?: string;
  source: string;
}

export interface GlobalArbitrageSignal {
  product_concept: string;
  origin_tag: string;
  category: string;
  avg_price_brl: number;
  typical_commission_pct: number;
  why_viral: string;
  suggested_search: string;
}

export interface CrossMarketplaceHype {
  title: string;
  hype_source: string;
  category: string;
  avg_price_brl: number;
  typical_commission_pct: number;
  hype_velocity: string;
  why_it_works: string;
  shopee_search_url: string;
  tiktok_search_url?: string;
  image_url?: string;
  video_url?: string;
  search_query: string;
}

export interface LiveRadarResponse {
  seasonal: SeasonalIntelligence;
  google_trends_br: TrendKeywordItem[];
  mercadolivre_trends: TrendKeywordItem[];
  global_arbitrage_signals: GlobalArbitrageSignal[];
  cross_marketplace_hypes?: CrossMarketplaceHype[];
}

export interface RecommendedNiche {
  niche: string;
  why_now: string;
  search_keywords: string[];
  vitrine_allocation: string;
  expected_commission_range?: string;
}

export interface StrategicAdvice {
  executive_summary: string;
  verdict_score: number;
  recommended_niches: RecommendedNiche[];
  compliance_alerts: string[];
  daily_action_plan: string[];
  engine_used: string;
}

export interface AdvisorConsultResponse {
  advice: StrategicAdvice;
  seasonal: SeasonalIntelligence;
  live_trends_count: number;
}

export interface CanonicalBusinessRule {
  code: string;
  pillar: string;
  title: string;
  plain_summary: string;
  metric_badge: string;
  automated_in_system: boolean;
}

export interface IncomeSimulationResult {
  videos_per_day: number;
  videos_in_30_days: number;
  estimated_total_orders: number;
  completed_delivered_orders: number;
  completion_rate_pct: number;
  total_gmv_sold_brl: number;
  gross_commission_brl: number;
  inss_discount_brl: number;
  net_payout_brl: number;
  eligible_for_payout: boolean;
  payout_schedule_note: string;
}

export interface BusinessRulesBundleResponse {
  rules: CanonicalBusinessRule[];
  default_simulation: IncomeSimulationResult;
}

export interface SystemSettings {
  gemini_api_key: string;
  gemini_api_key_is_set?: boolean;
  shopee_app_id: string;
  shopee_app_secret: string;
  shopee_app_secret_is_set?: boolean;
  meli_access_token: string;
  meli_access_token_is_set?: boolean;
  meli_affiliate_tag: string;
  amazon_tag?: string;
  youtube_api_key: string;
  youtube_api_key_is_set?: boolean;
  default_voice: string;
  google_drive_client_id?: string;
  google_drive_client_secret?: string;
  google_drive_refresh_token?: string;
  google_drive_folder_id?: string;
  video_engine_mode?: string;
  has_shopee_account?: string;
  has_meli_account?: string;
  onboarding_completed?: string;
  daily_goal_target?: string;
}

export interface ShopeeConversionNode {
  clickTime?: number;
  purchaseTime?: number;
  conversionStatus?: string;
  totalCommission?: string | number;
  netCommission?: string | number;
}

export interface TopPerformerItem {
  id: number;
  hook: string;
  render_engine: string;
  views_count: number;
  sales_count: number;
  product_title: string;
  category: string;
}

export interface ConversionReportResponse {
  shopee_api_connected: boolean;
  status_message: string;
  local_stats: {
    total_products: number;
    total_videos: number;
    published_videos: number;
    pending_videos: number;
    remix_videos: number;
    avg_net_commission: number;
    estimated_monthly_brl: number;
  };
  top_performers?: TopPerformerItem[];
  conversions: ShopeeConversionNode[];
}

export interface WeeklyPlanMilestone {
  title: string;
  date: string;
  days_left: number;
  phase: string;
}

export interface WeeklyPlanDay {
  day_label: string;
  best_time: string;
  vitrine_rule: string;
  strategy: string;
  recommended_term: string;
  recommended_angle: string;
}

export interface WeeklyPlanResponse {
  reference_date: string;
  upcoming_dates: WeeklyPlanMilestone[];
  days: WeeklyPlanDay[];
}

export interface BotBehaviorSettings {
  auto_coupon_flow: boolean;
  always_show_edit_dialog: boolean;
  disable_auto_coupon_apply: boolean;
  disable_post_group: boolean;
  use_raw_product_image: boolean;
  disable_unit_price: boolean;
  no_reuse_sales_trigger: boolean;
  no_reuse_extra_info: boolean;
  no_reuse_cached_title: boolean;
  auto_sales_trigger_ai: boolean;
}

export interface DispatchTemplate {
  id: number;
  profile_id: number;
  store_key: string;
  mode: "simple" | "advanced";
  title_emoji: string;
  cta_text: string;
  price_before_emoji: string;
  price_after_emoji: string;
  footer_text: string;
  raw_template: string;
  updated_at: string;
}

export interface StoryTemplateColors {
  product_name: string;
  old_price: string;
  new_price: string;
  price_bg: string;
  installment: string;
}

export interface StoryTemplate {
  id: number;
  profile_id: number;
  variant: "default" | "voltou" | "baixou";
  layout: "padrao" | "expandido" | "engajamento";
  colors_json: string;
  background_image_url: string;
  updated_at: string;
}

export interface CouponItem {
  id: number;
  profile_id: number;
  store_key: string;
  code: string;
  discount_value: string;
  discount_type: "text" | "fixed" | "percent";
  title: string;
  description: string;
  coupon_url: string;
  expires_at: string;
  is_featured: number;
  last_used_at: string;
  created_at: string;
}

export interface BioLinkItem {
  id: number;
  profile_id: number;
  label: string;
  url: string;
  icon_key: string;
  accent_color: string;
  sort_order: number;
  clicks_count: number;
  created_at: string;
}

export interface GroupRotatorTarget {
  id: number;
  rotator_id: number;
  name: string;
  invite_url: string;
  current_members: number;
  max_members: number;
  clicks_count: number;
  is_active: number;
  sort_order: number;
}

export interface GroupRotator {
  id: number;
  profile_id: number;
  slug: string;
  title: string;
  created_at: string;
  targets: GroupRotatorTarget[];
}

export interface ScheduledDispatch {
  id: number;
  profile_id: number;
  product_id: number | null;
  channel: "telegram" | "whatsapp_queue";
  target_group: string;
  target_group_jid?: string;
  origin: "manual" | "bot" | "autopilot" | "manual_direct" | "mcp";
  store_key: string;
  payload_text: string;
  media_url: string;
  scheduled_for: string;
  is_due?: boolean;
  status: "pending" | "pending_approval" | "sending" | "sent" | "failed" | "expired" | "cancelled";
  sent_at: string;
  last_attempt_at?: string;
  error_message: string;
  created_at: string;
}

export interface AutopilotRoutine {
  id: number;
  profile_id: number;
  title: string;
  cron_time: string;
  days_of_week: string;
  niche_keywords: string;
  max_price_brl: number;
  min_commission_pct: number;
  target_channel: "telegram" | "whatsapp_queue";
  is_active: number;
  last_run_at: string;
  created_at: string;
}


export interface ShopeeHotSearchItem {
  term: string;
  search_url: string;
  category: string;
  vitrine_recommendation: string;
  video_score: number;
}

export interface ShopeeHotSearchResponse {
  total_analyzed: number;
  approved_items: ShopeeHotSearchItem[];
  blocked_items: { term: string; reason: string }[];
  top_categories: { category: string; count: number }[];
}
