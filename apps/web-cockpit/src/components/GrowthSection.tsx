"use client";

import React, { useEffect, useState } from "react";
import {
  BookOpen,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Link2,
  Plus,
  Save,
  Ticket,
  Trash2,
  Users,
} from "lucide-react";
import type {
  BioLinkItem,
  CouponItem,
  GroupRotator,
} from "../types/domain";
import { apiFetch, getSwrCache, setSwrCache } from "../lib/api";
import { extrairMensagemErro, sanitizarTextoLivre, urlSegura } from "../lib/sanitization";
import { DotMatrixLoader } from "./DotMatrixLoader";
import { ActionTooltip, PaginationBar, SectionCard } from "./ui/UiPrimitives";

interface GrowthSectionProps {
  onNotify: (msg: string) => void;
}

interface BioConfigResponse {
  profile_id: number;
  avatar_url: string;
  bio_title: string;
  bio_description: string;
  publish_delay_minutes: number;
  show_coupon_interstitial: boolean;
  links: BioLinkItem[];
}

interface SiteBannerItem {
  id: number;
  banner_type: string;
  title: string;
  image_url: string;
  target_url: string;
}

interface SitePostItem {
  id: number;
  title: string;
  description: string;
  content: string;
  category: string;
  status: string;
}

export function GrowthSection({ onNotify }: GrowthSectionProps) {
  const [subTab, setSubTab] = useState<"bio" | "coupons" | "rotators" | "extras">("bio");
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);

  // Bio & Vitrine state
  const [bioTitle, setBioTitle] = useState<string>("");
  const [bioDesc, setBioDesc] = useState<string>("");
  const [avatarUrl, setAvatarUrl] = useState<string>("");
  const [delayMin, setDelayMin] = useState<number>(0);
  const [showInterstitial, setShowInterstitial] = useState<boolean>(false);
  const [bioLinks, setBioLinks] = useState<BioLinkItem[]>([]);
  const [newLinkLabel, setNewLinkLabel] = useState<string>("");
  const [newLinkUrl, setNewLinkUrl] = useState<string>("");

  // Coupons state
  const [coupons, setCoupons] = useState<CouponItem[]>([]);
  const [couponTab, setCouponTab] = useState<"all" | "featured">("all");
  const [couponPage, setCouponPage] = useState<number>(1);
  const couponPageSize = 6;
  const [cStore, setCStore] = useState<string>("shopee");
  const [cCode, setCCode] = useState<string>("");
  const [cDiscountVal, setCDiscountVal] = useState<string>("");
  const [cDiscountType, setCDiscountType] = useState<"percent" | "fixed" | "text">("percent");
  const [cTitle, setCTitle] = useState<string>("");
  const [cUrl, setCUrl] = useState<string>("");
  const [cExpires, setCExpires] = useState<string>("");
  const [cFeatured, setCFeatured] = useState<boolean>(false);

  // Rotators state
  const [rotators, setRotators] = useState<GroupRotator[]>([]);
  const [rotTitle, setRotTitle] = useState<string>("");
  const [rotSlug, setRotSlug] = useState<string>("");
  const [targetNameByRot, setTargetNameByRot] = useState<Record<number, string>>({});
  const [targetUrlByRot, setTargetUrlByRot] = useState<Record<number, string>>({});
  const [targetMembersByRot, setTargetMembersByRot] = useState<Record<number, number>>({});

  // Banners & Blog
  const [banners, setBanners] = useState<SiteBannerItem[]>([]);
  const [posts, setPosts] = useState<SitePostItem[]>([]);
  const [bTitle, setBTitle] = useState<string>("");
  const [bImg, setBImg] = useState<string>("");
  const [bTarget, setBTarget] = useState<string>("");
  const [pTitle, setPTitle] = useState<string>("");
  const [pDesc, setPDesc] = useState<string>("");
  const [pContent, setPContent] = useState<string>("");

  useEffect(() => {
    let active = true;
    type GrowthCachePayload = {
      bioRes: BioConfigResponse;
      coupRes: { items: CouponItem[] };
      rotRes: { items: GroupRotator[] };
      banRes: { items: SiteBannerItem[] };
      postRes: { items: SitePostItem[] };
    };
    const applyPayload = (data: GrowthCachePayload) => {
      setBioTitle(data.bioRes.bio_title || "");
      setBioDesc(data.bioRes.bio_description || "");
      setAvatarUrl(data.bioRes.avatar_url || "");
      setDelayMin(data.bioRes.publish_delay_minutes || 0);
      setShowInterstitial(Boolean(data.bioRes.show_coupon_interstitial));
      setBioLinks(data.bioRes.links || []);
      setCoupons(data.coupRes.items || []);
      setRotators(data.rotRes.items || []);
      setBanners(data.banRes.items || []);
      setPosts(data.postRes.items || []);
    };

    const cached = getSwrCache<GrowthCachePayload>("growth:all");
    if (cached) {
      applyPayload(cached);
      setLoading(false);
    }

    const load = async () => {
      if (!cached) setLoading(true);
      try {
        const [bioRes, coupRes, rotRes, banRes, postRes] = await Promise.all([
          apiFetch<BioConfigResponse>("/api/bio"),
          apiFetch<{ items: CouponItem[] }>("/api/coupons"),
          apiFetch<{ items: GroupRotator[] }>("/api/rotators"),
          apiFetch<{ items: SiteBannerItem[] }>("/api/site/banners"),
          apiFetch<{ items: SitePostItem[] }>("/api/site/posts"),
        ]);
        if (!active) return;
        const fresh: GrowthCachePayload = { bioRes, coupRes, rotRes, banRes, postRes };
        setSwrCache("growth:all", fresh);
        applyPayload(fresh);
      } catch (err: unknown) {
        if (active && !cached) onNotify(extrairMensagemErro(err));
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [onNotify]);

  const copyText = async (txt: string, label: string) => {
    try {
      await navigator.clipboard.writeText(txt);
      onNotify(`${label} copiado!`);
    } catch {
      onNotify("Não foi possível copiar.");
    }
  };

  const handleAddBioLink = () => {
    const cleanLabel = sanitizarTextoLivre(newLinkLabel, 80);
    const cleanUrl = urlSegura(newLinkUrl);
    if (!cleanLabel || !cleanUrl) {
      onNotify("Informe nome e URL válida (https://...) para o botão.");
      return;
    }
    setBioLinks((prev) => [
      ...prev,
      {
        id: Date.now(),
        profile_id: 1,
        label: cleanLabel,
        url: cleanUrl,
        icon_key: "link",
        accent_color: "#ea580c",
        sort_order: prev.length,
        clicks_count: 0,
        created_at: "",
      },
    ]);
    setNewLinkLabel("");
    setNewLinkUrl("");
  };

  const handleSaveBio = async () => {
    setSaving(true);
    try {
      const res = await apiFetch<BioConfigResponse>("/api/bio", {
        method: "PUT",
        body: JSON.stringify({
          profile_id: 1,
          bio_title: bioTitle,
          bio_description: bioDesc,
          avatar_url: avatarUrl,
          publish_delay_minutes: delayMin,
          show_coupon_interstitial: showInterstitial,
          links: bioLinks,
        }),
      });
      setBioLinks(res.links || []);
      onNotify("Link na Bio e regras da vitrine salvos!");
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setSaving(false);
    }
  };

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch<{ ok: boolean; item: CouponItem }>("/api/coupons", {
        method: "POST",
        body: JSON.stringify({
          profile_id: 1,
          store_key: cStore,
          code: cCode,
          discount_value: cDiscountVal,
          discount_type: cDiscountType,
          title: cTitle,
          coupon_url: cUrl,
          expires_at: cExpires,
          is_featured: cFeatured,
        }),
      });
      setCoupons((prev) => [res.item, ...prev]);
      setCCode("");
      setCDiscountVal("");
      setCTitle("");
      setCUrl("");
      setCExpires("");
      setCFeatured(false);
      onNotify("Cupom criado!");
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCoupon = async (id: number) => {
    try {
      await apiFetch(`/api/coupons/${id}`, { method: "DELETE" });
      setCoupons((prev) => prev.filter((c) => c.id !== id));
      onNotify("Cupom removido.");
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    }
  };

  const handleCreateRotator = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch<{ ok: boolean; item: GroupRotator }>("/api/rotators", {
        method: "POST",
        body: JSON.stringify({
          profile_id: 1,
          title: rotTitle || "Grupo VIP de Achadinhos",
          slug: rotSlug,
        }),
      });
      setRotators((prev) => [res.item, ...prev]);
      setRotTitle("");
      setRotSlug("");
      onNotify("Link rotacionador criado!");
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    } finally {
      setSaving(false);
    }
  };

  const handleAddTarget = async (rotId: number) => {
    const name = targetNameByRot[rotId] || "";
    const inviteUrl = targetUrlByRot[rotId] || "";
    const members = targetMembersByRot[rotId] || 1;
    try {
      const res = await apiFetch<{ ok: boolean; item: GroupRotator["targets"][number] }>(
        `/api/rotators/${rotId}/targets`,
        {
          method: "POST",
          body: JSON.stringify({
            name,
            invite_url: inviteUrl,
            current_members: members,
            max_members: 1024,
          }),
        }
      );
      setRotators((prev) =>
        prev.map((r) =>
          r.id === rotId ? { ...r, targets: [...r.targets, res.item] } : r
        )
      );
      setTargetNameByRot((p) => ({ ...p, [rotId]: "" }));
      setTargetUrlByRot((p) => ({ ...p, [rotId]: "" }));
      onNotify("Grupo adicionado à fila de lotação!");
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    }
  };

  const handleDeleteTarget = async (rotId: number, targetId: number) => {
    try {
      await apiFetch(`/api/rotators/targets/${targetId}`, { method: "DELETE" });
      setRotators((prev) =>
        prev.map((r) =>
          r.id === rotId
            ? { ...r, targets: r.targets.filter((t) => t.id !== targetId) }
            : r
        )
      );
      onNotify("Grupo removido.");
    } catch (err: unknown) {
      onNotify(extrairMensagemErro(err));
    }
  };

  if (loading) {
    return (
      <div className="py-16 flex justify-center">
        <DotMatrixLoader label="Carregando ferramentas de crescimento..." />
      </div>
    );
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const visibleCoupons =
    couponTab === "featured" ? coupons.filter((c) => c.is_featured === 1) : coupons;

  return (
    <div className="space-y-5 animate-ease-out-enter">
      {/* Sub-abas */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-2 shadow-xs flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: "bio", label: "Link na Bio & Vitrine", icon: Link2 },
            { id: "coupons", label: `Cupons (${coupons.length})`, icon: Ticket },
            { id: "rotators", label: "Lotar Grupos", icon: Users },
            { id: "extras", label: `Banners & Blog (${banners.length + posts.length})`, icon: BookOpen },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`press-feedback flex-1 min-w-[160px] px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 transition ${
                active
                  ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-sm"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? "text-commerce-orange" : ""}`} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ABA 1: LINK NA BIO & REGRAS DA VITRINE */}
      {subTab === "bio" && (
        <div className="grid lg:grid-cols-12 gap-5 items-start">
          <SectionCard className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Página Link na Bio (/bio) &amp; Vitrine
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Centralize seus grupos VIP, redes e vitrine de ofertas em 1 link.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void copyText(`${origin}/bio`, "Link da Bio")}
                  className="press-feedback inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copiar /bio
                </button>
                <a
                  href="/bio"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="press-feedback inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold"
                >
                  Abrir /bio
                  <ExternalLink className="w-3.5 h-3.5 text-commerce-orange" />
                </a>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Título do Perfil
                </label>
                <input
                  type="text"
                  value={bioTitle}
                  onChange={(e) => setBioTitle(sanitizarTextoLivre(e.target.value, 100))}
                  placeholder="Ex: @achadinhoscasa"
                  className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  URL da Foto / Avatar
                </label>
                <input
                  type="text"
                  value={avatarUrl}
                  onChange={(e) => setAvatarUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Apresentação
                </label>
                <input
                  type="text"
                  value={bioDesc}
                  onChange={(e) => setBioDesc(sanitizarTextoLivre(e.target.value, 240))}
                  placeholder="Ex: Achadinhos testados e cupons diários da Shopee!"
                  className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
                />
              </div>
            </div>

            {/* Proteções e Conversão da Vitrine */}
            <div className="grid sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1.5">
                  Atraso anti-concorrente (min)
                  <ActionTooltip text="Segura produtos novos antes de aparecerem na vitrine pública /ofertas para concorrentes não copiarem antes do seu post." />
                </label>
                <input
                  type="number"
                  min={0}
                  max={1440}
                  value={delayMin}
                  onChange={(e) => setDelayMin(Number(e.target.value))}
                  className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs font-mono"
                />
              </div>
              <label className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 cursor-pointer self-end">
                <input
                  type="checkbox"
                  checked={showInterstitial}
                  onChange={(e) => setShowInterstitial(e.target.checked)}
                  className="w-4 h-4 rounded accent-orange-600"
                />
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  Mostrar tela de cupom antes de ir à loja
                </span>
              </label>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveBio()}
                className="press-feedback inline-flex items-center gap-2 bg-commerce-orange hover:bg-orange-700 text-white font-bold px-5 py-2.5 rounded-xl text-xs disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                {saving ? "Salvando..." : "Salvar Bio & Vitrine"}
              </button>
            </div>
          </SectionCard>

          {/* Meus Links (até 50) */}
          <SectionCard className="lg:col-span-5 space-y-4">
            <div>
              <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Botões da Bio ({bioLinks.length}/50)
              </h4>
              <p className="text-xs text-slate-500">
                Adicione links para seu WhatsApp, Telegram ou coleções.
              </p>
            </div>
            <div className="space-y-2">
              <input
                type="text"
                value={newLinkLabel}
                onChange={(e) => setNewLinkLabel(e.target.value)}
                placeholder="Nome do botão (ex: Grupo VIP WhatsApp)"
                className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
              />
              <div className="flex gap-2">
                <input
                  type="url"
                  value={newLinkUrl}
                  onChange={(e) => setNewLinkUrl(e.target.value)}
                  placeholder="https://..."
                  className="flex-1 h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
                />
                <button
                  type="button"
                  onClick={handleAddBioLink}
                  className="press-feedback px-3.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Adicionar
                </button>
              </div>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {bioLinks.map((lnk, idx) => (
                <div
                  key={`${lnk.id}-${idx}`}
                  className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 dark:text-white truncate">
                      {lnk.label}
                    </div>
                    <div className="text-[10px] text-slate-500 truncate">{lnk.url}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setBioLinks((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="p-1.5 text-slate-400 hover:text-rose-600"
                    title="Remover botão"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      )}

      {/* ABA 2: CUPONS */}
      {subTab === "coupons" && (
        <div className="grid lg:grid-cols-12 gap-5 items-start">
          <SectionCard className="lg:col-span-5 space-y-4">
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              Criar Novo Cupom
            </h3>
            <form onSubmit={(e) => void handleCreateCoupon(e)} className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <select
                  value={cStore}
                  onChange={(e) => setCStore(e.target.value)}
                  className="h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs font-bold"
                >
                  <option value="shopee">Shopee</option>
                  <option value="mercadolivre">Mercado Livre</option>
                </select>
                <input
                  type="text"
                  required
                  value={cCode}
                  onChange={(e) => setCCode(e.target.value.toUpperCase())}
                  placeholder="Código (ex: SHOPEE15)"
                  className="h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs font-mono uppercase"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={cDiscountVal}
                  onChange={(e) => setCDiscountVal(e.target.value)}
                  placeholder="Valor (ex: 15)"
                  className="h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
                />
                <select
                  value={cDiscountType}
                  onChange={(e) =>
                    setCDiscountType(e.target.value as "percent" | "fixed" | "text")
                  }
                  className="h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs font-bold"
                >
                  <option value="percent">Porcentagem (%)</option>
                  <option value="fixed">Valor Fixo (R$)</option>
                  <option value="text">Texto livre</option>
                </select>
              </div>
              <input
                type="text"
                required
                value={cTitle}
                onChange={(e) => setCTitle(e.target.value)}
                placeholder="Título atrativo (ex: 15% OFF em Casa & Cozinha)"
                className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
              />
              <input
                type="url"
                value={cUrl}
                onChange={(e) => setCUrl(e.target.value)}
                placeholder="Link da loja/cupom (https://...)"
                className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
              />
              <div className="flex items-center justify-between gap-3">
                <input
                  type="date"
                  value={cExpires}
                  onChange={(e) => setCExpires(e.target.value)}
                  className="h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
                />
                <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cFeatured}
                    onChange={(e) => setCFeatured(e.target.checked)}
                    className="w-4 h-4 rounded accent-orange-600"
                  />
                  Destaque
                </label>
              </div>
              <button
                type="submit"
                disabled={saving}
                className="press-feedback w-full py-2.5 rounded-xl bg-commerce-orange hover:bg-orange-700 text-white text-xs font-bold"
              >
                Criar Cupom
              </button>
            </form>
          </SectionCard>

          <SectionCard className="lg:col-span-7 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Cupons Cadastrados
              </h4>
              <div className="inline-flex bg-slate-100 dark:bg-slate-900 p-1 rounded-xl border border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setCouponTab("all")}
                  className={`px-3 py-1 rounded-lg text-xs font-bold ${
                    couponTab === "all"
                      ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs"
                      : "text-slate-500"
                  }`}
                >
                  Todos ({coupons.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCouponTab("featured")}
                  className={`px-3 py-1 rounded-lg text-xs font-bold ${
                    couponTab === "featured"
                      ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs"
                      : "text-slate-500"
                  }`}
                >
                  Destaques
                </button>
              </div>
            </div>

            {visibleCoupons.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                Nenhum cupom cadastrado ainda.
              </p>
            ) : (
              <div className="space-y-2.5">
                {visibleCoupons
                  .slice((couponPage - 1) * couponPageSize, couponPage * couponPageSize)
                  .map((cp) => (
                  <div
                    key={cp.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-black px-2 py-0.5 rounded bg-orange-100 dark:bg-orange-950 text-commerce-orange">
                          {cp.code}
                        </span>
                        <span className="text-[10px] font-bold uppercase text-slate-500">
                          {cp.store_key}
                        </span>
                      </div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {cp.title}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <a
                        href={`/cupom/${cp.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold inline-flex items-center gap-1"
                      >
                        Abrir /cupom/{cp.id}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleDeleteCoupon(cp.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
                <PaginationBar
                  page={couponPage}
                  pageSize={couponPageSize}
                  totalItems={visibleCoupons.length}
                  onPageChange={setCouponPage}
                  itemLabel="cupons"
                />
              </div>
            )}
          </SectionCard>
        </div>
      )}

      {/* ABA 3: LOTAR GRUPOS (ROTACIONADOR) */}
      {subTab === "rotators" && (
        <div className="space-y-5">
          <SectionCard>
            <form
              onSubmit={(e) => void handleCreateRotator(e)}
              className="flex flex-wrap items-end gap-3"
            >
              <div className="flex-1 min-w-[200px]">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Nome do Link Único (Lotar Grupos)
                </label>
                <input
                  type="text"
                  value={rotTitle}
                  onChange={(e) => setRotTitle(e.target.value)}
                  placeholder="Ex: Grupo VIP Achadinhos"
                  className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
                />
              </div>
              <div className="w-48">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Slug (/g/...)
                </label>
                <input
                  type="text"
                  value={rotSlug}
                  onChange={(e) => setRotSlug(e.target.value)}
                  placeholder="ex: vip-casa"
                  className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="press-feedback h-10 px-4 rounded-xl bg-commerce-orange hover:bg-orange-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                Criar Link Único
              </button>
            </form>
          </SectionCard>

          {rotators.map((rot) => {
            const fullRotUrl = `${origin}/g/${rot.slug}`;
            return (
              <SectionCard key={rot.id} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                      {rot.title}
                    </h4>
                    <span className="text-xs font-mono text-commerce-orange">
                      /g/{rot.slug}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText(fullRotUrl, "Link único de grupos")}
                    className="press-feedback inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copiar link único
                  </button>
                </div>

                {/* Adicionar grupo na fila */}
                <div className="grid sm:grid-cols-12 gap-2">
                  <input
                    type="text"
                    value={targetNameByRot[rot.id] || ""}
                    onChange={(e) =>
                      setTargetNameByRot((p) => ({ ...p, [rot.id]: e.target.value }))
                    }
                    placeholder="Nome (ex: Grupo 01)"
                    className="sm:col-span-3 h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
                  />
                  <input
                    type="url"
                    value={targetUrlByRot[rot.id] || ""}
                    onChange={(e) =>
                      setTargetUrlByRot((p) => ({ ...p, [rot.id]: e.target.value }))
                    }
                    placeholder="Link de convite (https://chat.whatsapp.com/...)"
                    className="sm:col-span-5 h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
                  />
                  <input
                    type="number"
                    min={1}
                    max={1024}
                    value={targetMembersByRot[rot.id] || 1}
                    onChange={(e) =>
                      setTargetMembersByRot((p) => ({
                        ...p,
                        [rot.id]: Number(e.target.value),
                      }))
                    }
                    title="Quantas pessoas já estão no grupo (máx 1024)"
                    className="sm:col-span-2 h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddTarget(rot.id)}
                    className="sm:col-span-2 press-feedback h-10 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold"
                  >
                    + Grupo
                  </button>
                </div>

                <div className="space-y-2">
                  {rot.targets.map((t) => (
                    <div
                      key={t.id}
                      className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 dark:text-white">
                          {t.name}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate max-w-md">
                          {t.invite_url}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                          {t.current_members}/{t.max_members} ({t.clicks_count} cliques)
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDeleteTarget(rot.id, t.id)}
                          className="p-1 text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </SectionCard>
            );
          })}
        </div>
      )}

      {/* ABA 4: BANNERS & BLOG DO SITE */}
      {subTab === "extras" && (
        <div className="grid lg:grid-cols-2 gap-5 items-start">
          <SectionCard className="space-y-4">
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-commerce-orange" />
              Banners da Vitrine (/ofertas)
            </h3>
            <div className="space-y-2.5">
              <input
                type="text"
                value={bTitle}
                onChange={(e) => setBTitle(e.target.value)}
                placeholder="Título do Banner (ex: Semana do Consumidor Shopee)"
                className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
              />
              <input
                type="url"
                value={bImg}
                onChange={(e) => setBImg(e.target.value)}
                placeholder="URL da imagem do banner (https://...)"
                className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
              />
              <input
                type="url"
                value={bTarget}
                onChange={(e) => setBTarget(e.target.value)}
                placeholder="Link de destino (opcional, https://...)"
                className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
              />
              <button
                type="button"
                onClick={() =>
                  void (async () => {
                    try {
                      const res = await apiFetch<{ item: SiteBannerItem }>("/api/site/banners", {
                        method: "POST",
                        body: JSON.stringify({ title: bTitle, image_url: bImg, target_url: bTarget }),
                      });
                      setBanners((p) => [res.item, ...p]);
                      setBTitle("");
                      setBImg("");
                      setBTarget("");
                      onNotify("Banner publicado na vitrine!");
                    } catch (err: unknown) {
                      onNotify(extrairMensagemErro(err));
                    }
                  })()
                }
                className="press-feedback w-full py-2.5 rounded-xl bg-commerce-orange text-white text-xs font-bold"
              >
                Adicionar Banner
              </button>
            </div>
            <div className="space-y-2">
              {banners.map((bn) => (
                <div
                  key={bn.id}
                  className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs"
                >
                  <span className="font-bold truncate">{bn.title}</span>
                  <button
                    type="button"
                    onClick={() =>
                      void apiFetch(`/api/site/banners/${bn.id}`, { method: "DELETE" }).then(() =>
                        setBanners((p) => p.filter((x) => x.id !== bn.id))
                      )
                    }
                    className="p-1 text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </SectionCard>

          <SectionCard className="space-y-4">
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-commerce-orange" />
              Blog &amp; Resenhas (/ofertas)
            </h3>
            <div className="space-y-2.5">
              <input
                type="text"
                value={pTitle}
                onChange={(e) => setPTitle(e.target.value)}
                placeholder="Título do artigo/resenha..."
                className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
              />
              <input
                type="text"
                value={pDesc}
                onChange={(e) => setPDesc(e.target.value)}
                placeholder="Resumo curto..."
                className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 text-xs"
              />
              <textarea
                rows={4}
                value={pContent}
                onChange={(e) => setPContent(e.target.value)}
                placeholder="Escreva a resenha do produto (dica: evite preços fixos para compliance)..."
                className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 text-xs"
              />
              <button
                type="button"
                onClick={() =>
                  void (async () => {
                    try {
                      const res = await apiFetch<{ item: SitePostItem }>("/api/site/posts", {
                        method: "POST",
                        body: JSON.stringify({
                          title: pTitle,
                          description: pDesc,
                          content: pContent,
                          status: "published",
                        }),
                      });
                      setPosts((p) => [res.item, ...p]);
                      setPTitle("");
                      setPDesc("");
                      setPContent("");
                      onNotify("Artigo publicado na vitrine!");
                    } catch (err: unknown) {
                      onNotify(extrairMensagemErro(err));
                    }
                  })()
                }
                className="press-feedback w-full py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold"
              >
                Publicar Artigo
              </button>
            </div>
            <div className="space-y-2">
              {posts.map((ps) => (
                <div
                  key={ps.id}
                  className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs"
                >
                  <span className="font-bold truncate">{ps.title}</span>
                  <button
                    type="button"
                    onClick={() =>
                      void apiFetch(`/api/site/posts/${ps.id}`, { method: "DELETE" }).then(() =>
                        setPosts((p) => p.filter((x) => x.id !== ps.id))
                      )
                    }
                    className="p-1 text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      )}
    </div>
  );
}
