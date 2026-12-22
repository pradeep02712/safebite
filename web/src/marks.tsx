export type VegType = "veg" | "egg" | "nonveg";
const MEANING: Record<VegType, string> = { veg: "Vegetarian", egg: "Contains egg", nonveg: "Non-vegetarian" };

/** The mark printed on food packets in India: a green dot, or a brown triangle for meat. */
export function Mark({ type, silent = false }: { type: VegType; silent?: boolean }) {
  return (
    <svg className={`mark ${type}`} viewBox="0 0 16 16" {...(silent ? { "aria-hidden": true } : { role: "img", "aria-label": MEANING[type] })}>
      <rect x="1" y="1" width="14" height="14" rx="1" fill="#fff" stroke="currentColor" strokeWidth="1.800" />
      {type === "nonveg" ? <path d="M8 3.800 12.300 11.800H3.700z" fill="currentColor" /> : <circle cx="8" cy="8" r="3.900" fill="currentColor" />}
    </svg>
  );
}
