import { dismissToast, getToastSnapshot, toast, type ToastInput } from "@/lib/feedback/toast";

/**
 * Phone onboarding's toast for a profile refusal that isn't about one field
 * (OnboardingMobile.tsx, toastProfileFailure). It keeps the id of the toast
 * it showed, so `close` takes that toast away once it is out of date: when
 * the next profile save works, and when the student steps forward (not on
 * Back). Any other toast on screen by then (a newer refusal, a link to
 * follow) stays.
 *
 * One per onboarding screen.
 */
export type ProfileToast = {
  show: (input: ToastInput) => void;
  close: () => void;
  /** The step on screen now: a higher one than before closes the toast, a lower one keeps it. */
  atStep: (step: number) => void;
};

export function profileToast(): ProfileToast {
  let shown: number | null = null;
  let lastStep: number | null = null;
  const close = () => {
    const id = shown;
    shown = null;
    if (id !== null && getToastSnapshot()?.id === id) dismissToast();
  };
  return {
    show(input) {
      toast(input);
      // The same words again within the toast's 1.5 s window are dropped, and
      // the toast already on screen is this one, so its id is still right.
      shown = getToastSnapshot()?.id ?? null;
    },
    close,
    atStep(step) {
      const before = lastStep;
      lastStep = step;
      if (before !== null && step > before) close();
    },
  };
}
