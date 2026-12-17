"use client";

import React from "react";
import { ChevronLeft, ChevronRight, HelpCircle } from "lucide-react";

interface ActionTooltipProps {
  text: string;
  children?: React.ReactNode;
  align?: "center" | "right" | "left";
}

export function ActionTooltip({
  text,
  children,
  align = "center",
}: ActionTooltipProps) {
  const posClass =
    align === "right"
      ? "right-0"
      : align === "left"
      ? "left-0"
      : "left-1/2 -translate-x-1/2";

  return (
    <span className="relative inline-flex items-center group/tip">
      {children || (
        <HelpCircle className="w-3.5 h-3.5 text-slate-400 hover:text-commerce-orange transition cursor-help" />
      )}
      <span
        role="tooltip"
        className={`pointer-events-none opacity-0 group-hover/tip:opacity-100 group-focus-within/tip:opacity-100 transition-opacity duration-150 absolute bottom-full ${posClass} mb-2 z-50 w-56 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-[11px] font-medium leading-snug px-3 py-2 shadow-xl border border-slate-700`}
      >
        {text}
      </span>
    </span>
  );
}

interface SectionCardProps {
  children: React.ReactNode;
  className?: string;
}

export function SectionCard({ children, className = "" }: SectionCardProps) {
  return (
    <section
      className={`bg-white dark:bg-[#11141c] border border-slate-200/80 dark:border-white/[0.08] rounded-2xl p-5 sm:p-6 transition-colors duration-150 ${className}`}
    >
      {children}
    </section>
  );
}

interface PaginationBarProps {
  page: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (nextPage: number) => void;
  itemLabel?: string;
}

export function PaginationBar({
  page,
  pageSize,
  totalItems,
  onPageChange,
  itemLabel = "itens",
}: PaginationBarProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (totalItems <= pageSize) return null;

  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIdx = (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, safePage * pageSize);

  return (
    <nav
      aria-label="Paginação"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#11141c] px-4 py-2.5 text-xs"
    >
      <span className="text-slate-600 dark:text-slate-400 tabular-nums">
        Exibindo <strong className="font-medium text-slate-900 dark:text-white">{startIdx}–{endIdx}</strong> de{" "}
        <strong className="font-medium text-slate-900 dark:text-white">{totalItems}</strong> {itemLabel}
      </span>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          className="press-feedback inline-flex items-center gap-1 rounded-lg border border-slate-200/80 dark:border-white/[0.08] bg-slate-50 dark:bg-[#1a1e28] px-2.5 py-1.5 font-medium text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-white/20 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Anterior
        </button>

        <span className="px-2.5 py-1 font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
          {safePage} / {totalPages}
        </span>

        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          className="press-feedback inline-flex items-center gap-1 rounded-lg border border-slate-200/80 dark:border-white/[0.08] bg-slate-50 dark:bg-[#1a1e28] px-2.5 py-1.5 font-medium text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-white/20 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Próxima
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </nav>
  );
}
