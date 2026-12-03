import type { ButtonHTMLAttributes, Ref } from "react";

/**
 * The app's one set of buttons (Dec 2, 2026). The look lives in
 * vibe-button.css (imported by globals.css, copied for the static pages);
 * this file only names the classes.
 *
 *   <VibeButton>Save</VibeButton>                        the key (primary)
 *   <VibeButton variant="secondary">Cancel</VibeButton>  the line
 *   <Link href="/x" className={vbButton({ variant: "quiet" })}>Skip</Link>
 *
 * One primary per screen or sheet. Danger is for leaving, removing and
 * deleting. Sizes: sm 36 px (a 44 px tap area), md 44 px, lg 54 px.
 */
import { vbButton, type VbOptions } from "./vibe-button-classes";

export { vbButton, type VbOptions, type VbSize, type VbVariant } from "./vibe-button-classes";

export type VibeButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  Omit<VbOptions, "className"> & { ref?: Ref<HTMLButtonElement> };

/** A <button> in the shared set. `type` defaults to "button", not "submit". */
export function VibeButton({ variant, size, block, wrap, status, className, type = "button", ref, ...rest }: VibeButtonProps) {
  return <button ref={ref} type={type} className={vbButton({ variant, size, block, wrap, status, className })} {...rest} />;
}
