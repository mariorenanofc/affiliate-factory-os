"use client";

import React from "react";

interface DotMatrixLoaderProps {
  label?: string;
  compact?: boolean;
}

export const DotMatrixLoader: React.FC<DotMatrixLoaderProps> = ({
  label = "Processando inteligência...",
  compact = false,
}) => {
  const dots = [0, 1, 2, 3, 4, 5, 6, 7, 8];

  if (compact) {
    return (
      <span
        className="inline-flex items-center gap-2"
        role="status"
        aria-live="polite"
      >
        <span className="grid grid-cols-3 gap-0.5" aria-hidden="true">
          {dots.map((idx) => (
            <span
              key={idx}
              className="w-1 h-1 rounded-full bg-current dot-matrix-cell"
              style={{ animationDelay: `${idx * 90}ms` }}
            />
          ))}
        </span>
        <span>{label}</span>
      </span>
    );
  }

  return (
    <div
      className="flex flex-col items-center justify-center py-10 px-4 gap-3 text-center"
      role="status"
      aria-live="polite"
    >
      <div
        className="grid grid-cols-3 gap-1.5 p-3 rounded-2xl bg-orange-500/10 border border-orange-500/20"
        aria-hidden="true"
      >
        {dots.map((idx) => (
          <span
            key={idx}
            className="w-2 h-2 rounded-full bg-orange-600 dark:bg-orange-400 dot-matrix-cell"
            style={{ animationDelay: `${idx * 95}ms` }}
          />
        ))}
      </div>
      <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
        {label}
      </p>
    </div>
  );
};

interface SkeletonProps {
  className?: string;
}

export const Skeleton: React.FC<SkeletonProps> = ({ className = "h-24 w-full" }) => {
  return (
    <div
      className={`rounded-2xl shimmer-skeleton ${className}`}
      aria-hidden="true"
    />
  );
};
