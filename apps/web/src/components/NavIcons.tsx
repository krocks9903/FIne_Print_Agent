function S({ size = 20, children }: { size?: number; children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function QuoteIcon({ size }: { size?: number }) {
  return (
    <S size={size}>
      <path d="M9 7H6a2 2 0 0 0-2 2v4h5V9M9 13a4 4 0 0 1-3 4M19 7h-3a2 2 0 0 0-2 2v4h5V9M19 13a4 4 0 0 1-3 4" />
    </S>
  );
}

export function SearchIcon({ size }: { size?: number }) {
  return (
    <S size={size}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </S>
  );
}

export function ChevronIcon({ dir, size }: { dir: "left" | "right"; size?: number }) {
  return (
    <S size={size}>
      <path d={dir === "left" ? "m15 18-6-6 6-6" : "m9 18 6-6-6-6"} />
    </S>
  );
}

export function PrintIcon({ size }: { size?: number }) {
  return (
    <S size={size}>
      <path d="M7 9V3h10v6M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M7 14h10v7H7z" />
    </S>
  );
}

export function CopyIcon({ size }: { size?: number }) {
  return (
    <S size={size}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h9" />
    </S>
  );
}

export function RefreshIcon({ size }: { size?: number }) {
  return (
    <S size={size}>
      <path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5" />
    </S>
  );
}
