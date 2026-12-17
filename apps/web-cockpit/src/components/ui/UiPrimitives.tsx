"use client";

import React from "react";
import { HelpCircle } from "lucide-react";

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
      className={`bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800/80 rounded-2xl p-5 sm:p-6 shadow-xs transition-all duration-200 ${className}`}
    >
      {children}
    </section>
  );
}
