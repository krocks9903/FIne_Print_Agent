/** Minimal monochrome line icons (24px grid, 1.5 stroke). Decorative: hidden from assistive tech. */

interface P {
  size?: number;
  className?: string;
}

function I({ size = 20, className, children }: P & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {children}
    </svg>
  );
}

export const HomeIcon = (p: P) => (
  <I {...p}>
    <path d="M3.5 10.5 12 4l8.5 6.5" />
    <path d="M5.5 9v10.5h5v-5h3v5h5V9" />
  </I>
);
export const DocumentIcon = (p: P) => (
  <I {...p}>
    <path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z" />
    <path d="M14 3.5V8h4.5M9 12.5h6M9 16h6" />
  </I>
);
export const CalendarIcon = (p: P) => (
  <I {...p}>
    <rect x="4" y="5.5" width="16" height="14.5" rx="1.5" />
    <path d="M8 3.5v4M16 3.5v4M4 10h16" />
  </I>
);
export const HelpIcon = (p: P) => (
  <I {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M9.6 9.6a2.5 2.5 0 0 1 4.8 1c0 1.6-2.4 2-2.4 3.4M12 17h.01" />
  </I>
);
export const PlusIcon = (p: P) => (
  <I {...p}>
    <path d="M12 5v14M5 12h14" />
  </I>
);
export const MinusIcon = (p: P) => (
  <I {...p}>
    <path d="M5 12h14" />
  </I>
);
export const ChevronIcon = ({ dir = "down", ...p }: P & { dir?: "up" | "down" | "left" | "right" }) => {
  const d = { down: "M6 9.5l6 6 6-6", up: "M6 14.5l6-6 6 6", left: "M14.5 6l-6 6 6 6", right: "M9.5 6l6 6-6 6" }[dir];
  return (
    <I {...p}>
      <path d={d} />
    </I>
  );
};
export const SearchIcon = (p: P) => (
  <I {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4 4" />
  </I>
);
export const CheckIcon = (p: P) => (
  <I {...p}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </I>
);
export const CloseIcon = (p: P) => (
  <I {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </I>
);
export const MenuIcon = (p: P) => (
  <I {...p}>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </I>
);
export const UploadIcon = (p: P) => (
  <I {...p}>
    <path d="M12 15V4.5M7.5 9 12 4.5 16.5 9M5 14.5v4a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5v-4" />
  </I>
);
export const InfoIcon = (p: P) => (
  <I {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5.5M12 7.8h.01" />
  </I>
);
export const AlertIcon = (p: P) => (
  <I {...p}>
    <path d="M12 4 21 19.5H3z" />
    <path d="M12 10v4.5M12 17h.01" />
  </I>
);
export const PrintIcon = (p: P) => (
  <I {...p}>
    <path d="M7 9V4h10v5M7 17H5a1.5 1.5 0 0 1-1.5-1.5v-5A1.5 1.5 0 0 1 5 9h14a1.5 1.5 0 0 1 1.5 1.5v5A1.5 1.5 0 0 1 19 17h-2" />
    <path d="M7 14h10v6H7z" />
  </I>
);
export const CopyIcon = (p: P) => (
  <I {...p}>
    <rect x="8.5" y="8.5" width="11" height="11" rx="1.5" />
    <path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" />
  </I>
);
export const ArrowRightIcon = (p: P) => (
  <I {...p}>
    <path d="M5 12h14M13.5 6.5 19 12l-5.5 5.5" />
  </I>
);
