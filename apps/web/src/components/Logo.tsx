/**
 * FinePrint brand mark: a violet "F" behind an ink "P", with a lavender bar for the
 * highlighted line of fine print. Vector trace of public/brand/fineprint-logo.png.
 *
 * The "P" uses currentColor so it follows the surrounding text (ink on light, white on
 * dark). Dark surfaces set --logo-violet to a brighter violet so the "F" stays legible.
 * `size` is the rendered height in px.
 */
export function Logo({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg
      className={className ? `fp-logo ${className}` : "fp-logo"}
      width={Math.round((size * 304) / 321)}
      height={size}
      viewBox="0 0 304 321"
      aria-hidden="true"
      focusable="false"
    >
      <path
        style={{ fill: "var(--logo-violet, #5e39b7)" }}
        d="M9 0H263L222 53H67V75H110V109H67V225L0 294V9A9 9 0 0 1 9 0Z"
      />
      <path
        fill="currentColor"
        d="M93 75H211C268.4 75 303.5 108.2 303.5 162.25C303.5 216.3 268.4 249.5 211 249.5H154V320.5H93V205.5H209C235 205.5 251 188.9 251 161.75C251 134.6 235 118 209 118H93Z"
      />
      <rect style={{ fill: "var(--logo-lavender, #cabce8)" }} x="93" y="141" width="132" height="42" />
    </svg>
  );
}
