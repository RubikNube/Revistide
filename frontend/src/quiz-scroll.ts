// Measure after React's commit and the browser's own scroll adjustments.
export function scheduleQuizScroll(
  area: () => HTMLElement | null,
  target: () => HTMLElement | null,
  kind: "question" | "info",
) {
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => {
      const root = area();
      const element = target();
      if (!root || !element || !element.getClientRects().length) return;
      const header = root.querySelector<HTMLElement>(".quiz-header");
      const sticky =
        header &&
        getComputedStyle(header).position === "sticky" &&
        !header.contains(element);
      const viewport = window.visualViewport;
      const top =
        (viewport?.offsetTop ?? 0) +
        (sticky ? header.getBoundingClientRect().height : 0) +
        12;
      const bottom =
        (viewport?.offsetTop ?? 0) +
        (viewport?.height ?? window.innerHeight) -
        12;
      const rect = (
        kind === "question" && !sticky ? root : element
      ).getBoundingClientRect();
      const delta =
        kind === "question" || rect.height > bottom - top || rect.top < top
          ? rect.top - top
          : Math.max(0, rect.bottom - bottom);
      if (Math.abs(delta) <= 1) return;
      window.scrollTo({
        top: Math.max(0, window.scrollY + delta),
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
    });
  });
  return () => cancelAnimationFrame(frame);
}
