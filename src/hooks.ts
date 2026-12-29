import { useEffect, useState } from "react";
import { experimental_useCodeTheme } from "@get-bb/plugin-sdk/app";

/** The time, once a second while somebody looks. */
export function useNow(isActive: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!isActive) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [isActive]);
  return now;
}

const REDUCED = "(prefers-reduced-motion: reduce)";

export function useReducedMotion(): boolean {
  const [isReduced, setIsReduced] = useState(
    () => window.matchMedia?.(REDUCED).matches ?? false,
  );
  useEffect(() => {
    const query = window.matchMedia?.(REDUCED);
    if (!query) return;
    const update = () => setIsReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return isReduced;
}

/** Picks the shade that reads on bb's current background. */
export function useShade(): (pair: readonly [string, string]) => string {
  const { mode } = experimental_useCodeTheme();
  return ([light, dark]) => (mode === "dark" ? dark : light);
}
