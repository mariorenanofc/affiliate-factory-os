"use client";

import React from "react";
import {
  Flame,
  Layers,
  Moon,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Sun,
  TrendingUp,
} from "lucide-react";

interface ChampionProductVisualProps {
  category: string;
  originTag: string;
}

export const ChampionProductVisual: React.FC<ChampionProductVisualProps> = ({
  category,
  originTag,
}) => {
  const low = category.toLowerCase();
  let gradient = "from-orange-500/15 via-amber-500/10 to-slate-100 dark:from-orange-500/20 dark:via-amber-500/10 dark:to-slate-900";
  let accent = "text-commerce-orange";
  let glyph = (
    <svg viewBox="0 0 64 64" className="w-11 h-11" fill="none" aria-hidden="true">
      <rect x="14" y="20" width="36" height="30" rx="8" className="fill-orange-500/20 stroke-orange-500" strokeWidth="2.5" />
      <path d="M24 20V16C24 11.58 27.58 8 32 8C36.42 8 40 11.58 40 16V20" className="stroke-orange-500" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="32" cy="35" r="5" className="fill-orange-500" />
    </svg>
  );

  if (low.includes("cozinha") || low.includes("casa") || low.includes("organiza")) {
    gradient = "from-emerald-500/15 via-teal-500/10 to-slate-100 dark:from-emerald-500/20 dark:via-teal-500/10 dark:to-slate-900";
    accent = "text-emerald-600 dark:text-emerald-400";
    glyph = (
      <svg viewBox="0 0 64 64" className="w-11 h-11" fill="none" aria-hidden="true">
        <path d="M12 30L32 14L52 30V50C52 52.2 50.2 54 48 54H16C13.8 54 12 52.2 12 50V30Z" className="fill-emerald-500/20 stroke-emerald-600 dark:stroke-emerald-400" strokeWidth="2.5" strokeLinejoin="round" />
        <rect x="26" y="36" width="12" height="18" rx="3" className="fill-emerald-500/35 stroke-emerald-600 dark:stroke-emerald-400" strokeWidth="2" />
      </svg>
    );
  } else if (low.includes("limpeza") || low.includes("beleza")) {
    gradient = "from-sky-500/15 via-indigo-500/10 to-slate-100 dark:from-sky-500/20 dark:via-indigo-500/10 dark:to-slate-900";
    accent = "text-sky-600 dark:text-sky-400";
    glyph = (
      <svg viewBox="0 0 64 64" className="w-11 h-11" fill="none" aria-hidden="true">
        <path d="M32 10L37 25L52 30L37 35L32 50L27 35L12 30L27 25L32 10Z" className="fill-sky-500/25 stroke-sky-500" strokeWidth="2.5" strokeLinejoin="round" />
        <circle cx="48" cy="16" r="4" className="fill-sky-500" />
      </svg>
    );
  }

  return (
    <div
      className={`relative rounded-xl bg-gradient-to-br ${gradient} border border-slate-200/80 dark:border-slate-800 px-3.5 py-3 flex items-center justify-between overflow-hidden`}
    >
      <div className="space-y-1 min-w-0">
        <span className={`inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider ${accent}`}>
          <Sparkles className="w-3 h-3" />
          {originTag}
        </span>
        <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 truncate">
          {category}
        </div>
      </div>
      <div className="shrink-0">{glyph}</div>
    </div>
  );
};

interface WeeklyDayVisualHeaderProps {
  dayLabel: string;
  bestTime: string;
  vitrineRule: string;
  strategy: string;
}

export const WeeklyDayVisualHeader: React.FC<WeeklyDayVisualHeaderProps> = ({
  dayLabel,
  bestTime,
  vitrineRule,
  strategy,
}) => {
  const isMorning = bestTime.startsWith("11");
  const isVitrine = vitrineRule.toLowerCase().includes("vitrine");
  const isPeak = strategy.toLowerCase().includes("imediata");

  return (
    <div
      className={`rounded-lg px-2.5 py-2 border flex items-center justify-between gap-1.5 ${
        isMorning
          ? "bg-amber-50/90 dark:bg-amber-950/30 border-amber-200/80 dark:border-amber-900/50"
          : "bg-indigo-50/90 dark:bg-indigo-950/30 border-indigo-200/80 dark:border-indigo-900/50"
      }`}
    >
      <div className="min-w-0">
        <div className="text-[10px] font-extrabold text-slate-900 dark:text-white truncate">
          {dayLabel}
        </div>
        <div className="flex items-center gap-1 mt-0.5">
          {isVitrine ? (
            <Layers className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : (
            <Flame className="w-3 h-3 text-commerce-orange shrink-0" />
          )}
          <span className="text-[9px] font-bold text-slate-600 dark:text-slate-300 truncate">
            {isPeak ? "Pico Agora" : "Plantio +35d"}
          </span>
        </div>
      </div>
      <div className="flex flex-col items-end shrink-0">
        {isMorning ? (
          <Sun className="w-4 h-4 text-amber-500" />
        ) : (
          <Moon className="w-4 h-4 text-indigo-500 dark:text-indigo-400" />
        )}
        <span className="text-[10px] font-mono font-bold text-slate-700 dark:text-slate-200">
          {bestTime}
        </span>
      </div>
    </div>
  );
};

interface BusinessRuleVisualProps {
  code: string;
  pillar: string;
}

export const BusinessRuleVisual: React.FC<BusinessRuleVisualProps> = ({
  code,
  pillar,
}) => {
  const pLow = pillar.toLowerCase();

  if (pLow.includes("blindagem")) {
    return (
      <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-2.5 flex items-center gap-3">
        <svg viewBox="0 0 44 64" className="w-9 h-12 shrink-0" fill="none" aria-hidden="true">
          <rect x="4" y="2" width="36" height="60" rx="6" className="fill-slate-200 dark:fill-slate-800 stroke-slate-400 dark:stroke-slate-600" strokeWidth="2" />
          <rect x="8" y="10" width="28" height="34" rx="3" className="fill-emerald-500/20 stroke-emerald-500" strokeWidth="1.5" />
          <rect x="8" y="47" width="20" height="8" rx="2" className="fill-red-500/25" />
          <circle cx="34" cy="40" r="2.5" className="fill-red-500/60" />
          <circle cx="34" cy="48" r="2.5" className="fill-red-500/60" />
        </svg>
        <div className="text-[11px] leading-snug text-slate-600 dark:text-slate-300">
          <strong className="text-emerald-700 dark:text-emerald-400 block">Zona Segura 9:16</strong>
          Legenda no centro livre; longe dos botões laterais.
        </div>
      </div>
    );
  }

  if (pLow.includes("organiza")) {
    return (
      <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-2.5 space-y-1.5">
        <div className="flex justify-between text-[10px] font-bold">
          <span className="text-emerald-700 dark:text-emerald-400">80% Vitrine</span>
          <span className="text-commerce-orange">20% Feed</span>
        </div>
        <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex">
          <div className="h-full bg-emerald-500" style={{ width: "80%" }} />
          <div className="h-full bg-commerce-orange" style={{ width: "20%" }} />
        </div>
      </div>
    );
  }

  if (pLow.includes("seleção") || pLow.includes("lucro")) {
    return (
      <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-2.5 flex items-center justify-between text-[10px] font-bold text-slate-600 dark:text-slate-300">
        <span className="inline-flex items-center gap-1">
          <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />
          Vídeo
        </span>
        <span>→</span>
        <span className="inline-flex items-center gap-1">
          <ShoppingBag className="w-3.5 h-3.5 text-commerce-orange" />
          Sacolinha
        </span>
        <span>→</span>
        <span className="text-emerald-700 dark:text-emerald-400">Cookie 7d</span>
      </div>
    );
  }

  return (
    <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-2.5 flex items-center gap-2.5">
      <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
      <div className="text-[11px] text-slate-600 dark:text-slate-300 leading-tight">
        <strong className="text-slate-800 dark:text-white">{code}</strong> • Proteção ativa de conta e repasse líquido.
      </div>
    </div>
  );
};
