from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class SettingsUpdateRequest(BaseModel):
    gemini_api_key: Optional[str] = None
    shopee_app_id: Optional[str] = None
    shopee_app_secret: Optional[str] = None
    meli_access_token: Optional[str] = None
    meli_affiliate_tag: Optional[str] = None
    amazon_tag: Optional[str] = None
    youtube_api_key: Optional[str] = None
    default_voice: Optional[str] = None
    google_drive_client_id: Optional[str] = None
    google_drive_client_secret: Optional[str] = None
    google_drive_refresh_token: Optional[str] = None
    google_drive_folder_id: Optional[str] = None
    video_engine_mode: Optional[str] = None
    has_shopee_account: Optional[str] = None
    has_meli_account: Optional[str] = None
    onboarding_completed: Optional[str] = None
    daily_goal_target: Optional[str] = None


class VerifyKeyRequest(BaseModel):
    provider: str
    gemini_api_key: Optional[str] = None
    shopee_app_id: Optional[str] = None
    shopee_app_secret: Optional[str] = None
    youtube_api_key: Optional[str] = None


class NicheProfileCreate(BaseModel):
    name: str
    slug: str
    description: str
    account_label: str = "Conta Principal (CPF 1)"
    vitrine_rule: str = "niche_80"
    target_commission_min: float = 12.0
    default_voice: str = "pt-BR-FranciscaNeural"
    accent_color: str = "#f97316"


class ProductCreateRequest(BaseModel):
    niche_profile_id: Optional[int] = 1
    title: str = ""
    platform: str = "shopee"
    category: str = "Casa & Cozinha"
    original_url: str = ""
    affiliate_url: str = ""
    price: float = 49.90
    commission_rate: float = 15.0
    sales_count: int = 80
    affiliate_competition: int = 40
    has_ranking_video: bool = False
    image_url: str = ""
    in_vitrine: Optional[bool] = None
    source_tag: str = "manual_input"
    normal_price: Optional[float] = None
    flash_sale_ends_at: str = ""
    is_flash_sale: bool = False


class UrlInspectRequest(BaseModel):
    url: str
    niche_profile_id: Optional[int] = 1
    commission_rate: float = 15.0


class AdvisorConsultRequest(BaseModel):
    user_idea: str = Field(
        default="",
        description="Ideia, nicho, dúvida estratégica ou época do ano que o usuário quer explorar.",
    )
    niche_profile_id: Optional[int] = 1
    month_override: Optional[int] = None


class GenerateCreativeRequest(BaseModel):
    product_id: int
    voice_id: Optional[str] = None
    dm_keyword: str = "QUERO"
    use_ai_scene: bool = False
    render_video: bool = True
    angle: str = "pain_solution"
    voice_rate: str = "+6%"
    hook_override: Optional[str] = None
    narration_override: Optional[str] = None


class PreviewScriptRequest(BaseModel):
    product_id: int
    angle: str = "pain_solution"
    dm_keyword: str = "QUERO"
    feedback_reason: str = ""
    previous_hook: str = ""
    previous_narration: str = ""


class CreativeVariationRequest(BaseModel):
    angle: str = "curiosity"
    voice_rate: str = "+6%"


class ShopeeHotSearchRequest(BaseModel):
    raw_text: str = ""


class StatusUpdateRequest(BaseModel):
    status: str


class CreativeMetricsUpdateRequest(BaseModel):
    views_count: int = Field(default=0, ge=0)
    sales_count: int = Field(default=0, ge=0)


class IncomeSimulationRequest(BaseModel):
    videos_per_day: int = Field(default=5, ge=1, le=30)
    avg_product_price: float = Field(default=54.90, ge=5.0, le=5000.0)
    avg_commission_pct: float = Field(default=16.0, ge=1.0, le=85.0)
    orders_per_video_month: float = Field(default=3.0, ge=0.2, le=50.0)
    account_type: str = Field(default="pf")


class CopilotProvidedInput(BaseModel):
    index: int
    affiliate_url: str = ""
    image_url: str = ""
    allow_auto_link: bool = False


class CopilotChatRequest(BaseModel):
    message: str = ""
    thread_id: Optional[int] = None
    selected_indices: List[int] = Field(default_factory=list)
    provided_inputs: List[CopilotProvidedInput] = Field(default_factory=list)


class CopilotThreadCreateRequest(BaseModel):
    title: str = "Nova conversa"


class CopilotPreferencesUpdateRequest(BaseModel):
    preferred_niches: Optional[List[str]] = None
    avoid_niches: Optional[List[str]] = None
    min_commission_pct: Optional[float] = Field(default=None, ge=1.0, le=85.0)
    target_audience: Optional[str] = None
    preferred_voice_rate: Optional[str] = None
    require_extra_commission: Optional[bool] = None
    notes: Optional[str] = None


class ExternalCreativeRegisterRequest(BaseModel):
    product_id: int
    views_count: int = Field(default=0, ge=0)
    sales_count: int = Field(default=0, ge=0)
    hook: str = ""
    video_url: str = ""


