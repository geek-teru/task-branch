import { useCallback, useSyncExternalStore } from "react";

const getServerSnapshot = () => false;

// True while the media query matches; updates when that changes.
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, getServerSnapshot);
}
