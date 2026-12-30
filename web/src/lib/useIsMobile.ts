import { useMediaQuery } from "./useMediaQuery";

// Phone layout: narrower than Tailwind's `md` (768px). Keep this in step with `md:` in classNames.
export const MOBILE_QUERY = "(max-width: 767.98px)";

// True while the viewport is in the phone layout; updates when the width crosses 768px.
// Use it only where the rendered parts differ (sidebar ↔ bottom tab bar, side panel ↔ full-screen
// sheet). Anything CSS can handle (sizes, hiding, stacking) uses Tailwind's `md:` instead.
export function useIsMobile(): boolean {
  return useMediaQuery(MOBILE_QUERY);
}
