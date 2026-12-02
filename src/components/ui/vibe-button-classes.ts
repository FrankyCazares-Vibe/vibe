/**
 * The class names of the app's one set of buttons (Dec 2, 2026). Pure, with
 * no imports, so node --test loads it with type stripping alone. The look is
 * vibe-button.css; vibe-button.tsx re-exports this and adds <VibeButton>.
 */
export type VbVariant = "primary" | "secondary" | "quiet" | "danger";
export type VbSize = "sm" | "md" | "lg";

export type VbOptions = {
  variant?: VbVariant;
  size?: VbSize;
  /** Full width of its container. */
  block?: boolean;
  /** A long label may wrap inside a taller pill instead of overflowing. */
  wrap?: boolean;
  /** Disabled, but showing where things stand (Member ✓, Requested): full strength. */
  status?: boolean;
  className?: string;
};

export function vbButton({ variant = "primary", size = "md", block = false, wrap = false, status = false, className }: VbOptions = {}): string {
  const parts = ["vb-btn", `vb-btn--${variant}`];
  if (size !== "md") parts.push(`vb-btn--${size}`);
  if (block) parts.push("vb-btn--block");
  if (wrap) parts.push("vb-btn--wrap");
  if (status) parts.push("vb-btn--status");
  if (className) parts.push(className);
  return parts.join(" ");
}
