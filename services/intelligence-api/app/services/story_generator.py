from __future__ import annotations

import hashlib
import io
import textwrap
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

import httpx
from PIL import Image, ImageDraw, ImageFont

from app.database import MEDIA_DIR
from app.services.template_renderer import format_brl, render_dispatch_message


def _load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = (
        [
            "C:/Windows/Fonts/segoeuib.ttf",
            "C:/Windows/Fonts/arialbd.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        ]
        if bold
        else [
            "C:/Windows/Fonts/segoeui.ttf",
            "C:/Windows/Fonts/arial.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        ]
    )
    for path in candidates:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                continue
    return ImageFont.load_default()


def _hex_to_rgb(hex_color: str, fallback: Tuple[int, int, int]) -> Tuple[int, int, int]:
    clean = (hex_color or "").strip().lstrip("#")
    if len(clean) == 6:
        try:
            return (int(clean[0:2], 16), int(clean[2:4], 16), int(clean[4:6], 16))
        except ValueError:
            return fallback
    return fallback


async def _load_image(image_url: str) -> Optional[Image.Image]:
    if not image_url:
        return None
    clean = image_url.strip()
    if clean.startswith("/media/"):
        local_path = (MEDIA_DIR / clean.removeprefix("/media/")).resolve()
        if local_path.exists():
            try:
                return Image.open(local_path).convert("RGBA")
            except Exception:
                return None
    if clean.startswith("http://") or clean.startswith("https://"):
        try:
            async with httpx.AsyncClient(timeout=8.0, follow_redirects=True) as client:
                resp = await client.get(clean)
                if resp.status_code == 200:
                    return Image.open(io.BytesIO(resp.content)).convert("RGBA")
        except Exception:
            return None
    return None


def build_dispatch_text(
    title: str,
    price: float,
    platform: str,
    affiliate_url: str,
    category: str = "",
    old_price: float = 0.0,
    coupon_code: str = "",
    sales_trigger: str = "",
    extra_info: str = "",
    template_cfg: Optional[Dict[str, Any]] = None,
) -> str:
    """Wrapper compatível usando o motor unificado template_renderer."""
    return render_dispatch_message(
        product={
            "title": title,
            "price": price,
            "old_price": old_price,
            "platform": platform,
            "affiliate_url": affiliate_url,
            "category": category,
            "coupon_code": coupon_code,
            "sales_trigger": sales_trigger,
            "extra_info": extra_info,
        },
        template_cfg=template_cfg,
        coupon_code=coupon_code,
    )


async def generate_story_asset(
    product_id: int,
    title: str,
    price: float,
    platform: str,
    image_url: str,
    affiliate_url: str,
    category: str = "",
    old_price: float = 0.0,
    coupon_code: str = "",
    sales_trigger: str = "",
    extra_info: str = "",
    story_cfg: Optional[Dict[str, Any]] = None,
    dispatch_cfg: Optional[Dict[str, Any]] = None,
) -> Dict[str, str]:
    """
    Gera um Story 9:16 (1080x1920) em PNG suportando 3 layouts (padrao, expandido, engajamento),
    5 cores customizáveis, imagem de fundo opcional e variantes (default, voltou, baixou).
    """
    stories_dir = MEDIA_DIR / "stories"
    stories_dir.mkdir(parents=True, exist_ok=True)

    cfg = story_cfg or {}
    layout = str(cfg.get("layout") or "padrao").lower()
    variant = str(cfg.get("variant") or "default").lower()
    colors = cfg.get("colors") if isinstance(cfg.get("colors"), dict) else {}

    c_prod_name = _hex_to_rgb(str(colors.get("product_name", "")), (15, 23, 42))
    c_old_price = _hex_to_rgb(str(colors.get("old_price", "")), (100, 116, 139))
    c_new_price = _hex_to_rgb(str(colors.get("new_price", "")), (234, 88, 12))
    c_price_bg = _hex_to_rgb(str(colors.get("price_bg", "")), (255, 247, 237))
    c_installment = _hex_to_rgb(str(colors.get("installment", "")), (30, 41, 59))

    width, height = 1080, 1920
    bg_url = str(cfg.get("background_image_url") or "").strip()
    custom_bg = await _load_image(bg_url) if bg_url else None

    if custom_bg is not None:
        canvas = custom_bg.convert("RGB").resize((width, height), Image.Resampling.LANCZOS)
        draw = ImageDraw.Draw(canvas)
    else:
        canvas = Image.new("RGB", (width, height), (15, 23, 42))
        draw = ImageDraw.Draw(canvas)
        for y in range(height):
            ratio = y / height
            r = int(15 + 18 * ratio)
            g = int(20 + 10 * ratio)
            b = int(38 - 10 * ratio)
            draw.line([(0, y), (width, y)], fill=(r, g, b))

    font_badge = _load_font(36, bold=True)
    font_title = _load_font(44 if layout != "expandido" else 48, bold=True)
    font_old = _load_font(34, bold=False)
    font_price_label = _load_font(30, bold=False)
    font_price = _load_font(78, bold=True)
    font_inst = _load_font(28, bold=True)
    font_cta = _load_font(36, bold=True)
    font_sub = _load_font(26, bold=False)

    # Selo Superior por Variante / Loja
    if variant == "voltou":
        badge_text = "🔥 VOLTOU AO ESTOQUE!"
        badge_fill = (22, 163, 74)
    elif variant == "baixou":
        badge_text = "📉 BAIXOU O PREÇO AGORA!"
        badge_fill = (220, 38, 38)
    else:
        badge_text = "ACHADINHO SHOPEE" if platform == "shopee" else "ACHADINHO MERCADO LIVRE"
        badge_fill = (234, 88, 12)

    draw.rounded_rectangle([(200, 120), (880, 198)], radius=36, fill=badge_fill)
    bbox = draw.textbbox((0, 0), badge_text, font=font_badge)
    draw.text(((width - (bbox[2] - bbox[0])) // 2, 138), badge_text, fill=(255, 255, 255), font=font_badge)

    # Card Central conforme o Layout
    card_top = 240 if layout == "expandido" else 260
    card_bottom = 1535 if layout != "engajamento" else 1470
    draw.rounded_rectangle([(85, card_top), (995, card_bottom)], radius=44, fill=(255, 255, 255))

    prod_img = await _load_image(image_url)
    img_box_w = 830
    img_box_h = 800 if layout == "expandido" else 710
    img_x, img_y = 125, card_top + 40
    if prod_img is not None:
        prod_img.thumbnail((img_box_w, img_box_h), Image.Resampling.LANCZOS)
        bg_box = Image.new("RGB", (img_box_w, img_box_h), (248, 250, 252))
        paste_x = (img_box_w - prod_img.width) // 2
        paste_y = (img_box_h - prod_img.height) // 2
        if prod_img.mode == "RGBA":
            bg_box.paste(prod_img, (paste_x, paste_y), prod_img)
        else:
            bg_box.paste(prod_img, (paste_x, paste_y))
        canvas.paste(bg_box, (img_x, img_y))
    else:
        draw.rounded_rectangle(
            [(img_x, img_y), (img_x + img_box_w, img_y + img_box_h)],
            radius=28,
            fill=(241, 245, 249),
        )

    # Título do Produto
    wrapped = textwrap.wrap(title.strip(), width=33)[:3]
    text_y = img_y + img_box_h + 32
    for line in wrapped:
        lb = draw.textbbox((0, 0), line, font=font_title)
        draw.text(((width - (lb[2] - lb[0])) // 2, text_y), line, fill=c_prod_name, font=font_title)
        text_y += 54

    # Caixa de Preço
    price_box_top = card_bottom - 245
    price_box_bottom = card_bottom - 40
    draw.rounded_rectangle(
        [(165, price_box_top), (915, price_box_bottom)],
        radius=28,
        fill=c_price_bg,
        outline=(253, 186, 116),
        width=3,
    )

    if old_price > price and old_price > 0:
        old_txt = f"De {format_brl(old_price)}"
        ob = draw.textbbox((0, 0), old_txt, font=font_old)
        ox = (width - (ob[2] - ob[0])) // 2
        oy = price_box_top + 14
        draw.text((ox, oy), old_txt, fill=c_old_price, font=font_old)
        draw.line([(ox - 6, oy + 20), (ox + (ob[2] - ob[0]) + 6, oy + 20)], fill=c_old_price, width=3)
    else:
        lbl = "POR APENAS"
        lb1 = draw.textbbox((0, 0), lbl, font=font_price_label)
        draw.text(((width - (lb1[2] - lb1[0])) // 2, price_box_top + 16), lbl, fill=c_new_price, font=font_price_label)

    price_text = format_brl(price)
    lb2 = draw.textbbox((0, 0), price_text, font=font_price)
    draw.text(((width - (lb2[2] - lb2[0])) // 2, price_box_top + 56), price_text, fill=c_new_price, font=font_price)

    if price >= 30.0:
        n_parc = 12 if price >= 100.0 else 6
        inst_txt = f"ou em até {n_parc}x de {format_brl(price / n_parc)}"
        ib = draw.textbbox((0, 0), inst_txt, font=font_inst)
        draw.text(((width - (ib[2] - ib[0])) // 2, price_box_top + 148), inst_txt, fill=c_installment, font=font_inst)

    # Rodapé seguro para Sticker de Link do Instagram Stories
    cta_txt = "ENQUETE: VOCÊ USARIA? 👇" if layout == "engajamento" else "TOQUE NO LINK ABAIXO 👇"
    draw.rounded_rectangle([(180, 1585), (900, 1675)], radius=40, fill=(234, 88, 12))
    cb = draw.textbbox((0, 0), cta_txt, font=font_cta)
    draw.text(((width - (cb[2] - cb[0])) // 2, 1608), cta_txt, fill=(255, 255, 255), font=font_cta)

    sub_txt = "Oferta sujeita a alteração de preço e estoque"
    sb = draw.textbbox((0, 0), sub_txt, font=font_sub)
    draw.text(((width - (sb[2] - sb[0])) // 2, 1715), sub_txt, fill=(148, 163, 184), font=font_sub)

    digest = hashlib.sha1(f"{product_id}:{title}:{price}:{layout}:{variant}".encode("utf-8")).hexdigest()[:8]
    out_file = stories_dir / f"story_{product_id}_{digest}.png"
    canvas.save(out_file, format="PNG", optimize=True)

    dispatch_text = build_dispatch_text(
        title=title,
        price=price,
        platform=platform,
        affiliate_url=affiliate_url,
        category=category,
        old_price=old_price,
        coupon_code=coupon_code,
        sales_trigger=sales_trigger,
        extra_info=extra_info,
        template_cfg=dispatch_cfg,
    )

    return {
        "story_url": f"/media/stories/{out_file.name}",
        "dispatch_text": dispatch_text,
    }
