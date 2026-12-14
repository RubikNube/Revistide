import { useEffect, useRef } from "react";
import { scheduleQuizScroll } from "./quiz-scroll";

export function useLearningScroll(selector: string, active: boolean) {
  const root = useRef<HTMLDivElement>(null);
  const cancel = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    if (!active) cancel.current?.();
  }, [active]);
  useEffect(() => () => cancel.current?.(), []);

  function revealInfo() {
    cancel.current?.();
    cancel.current = scheduleQuizScroll(
      () => root.current,
      () => root.current?.querySelector<HTMLElement>(selector) ?? null,
      "info",
    );
  }

  return { root, revealInfo };
}
