import type { CSSProperties, ReactNode } from "react";

// Spread into a button's style to line an icon up with its label.
export const withIcon: CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 4 };

// Line icons on a 16px grid. Stroke uses currentColor, so an icon takes the color of the button it sits in.
function Icon({ size = 16, children }: { size?: number; children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      {children}
    </svg>
  );
}

type IconProps = { size?: number };

// Service icon: a trunk with one branch forking off, on a rounded tile. Same drawing as public/favicon.svg.
export function ServiceIcon({ size = 24 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0 }}>
      <rect width="24" height="24" rx="6" fill="#0972d3" />
      <g fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round">
        <path d="M8 6.5v11" />
        <path d="M16 9c0 4-8 3-8 6" />
      </g>
      <g fill="#fff">
        <circle cx="8" cy="6.5" r="1.9" />
        <circle cx="8" cy="17.5" r="1.9" />
        <circle cx="16" cy="7.5" r="1.9" />
      </g>
    </svg>
  );
}

// Google's "G" mark, in its own colors, for the sign-in buttons.
export function GoogleIcon({ size = 16 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

// AI agent provider: the provider's image, or a colored tile with its letters when it has none.
// Without a provider (その他) it is a muted tile with a plug (theme tokens, so it follows dark mode).
// Brand tiles get a thin ring in dark mode so dark ones (#1f1f1f) don't sink into the background.
export function ProviderIcon({
  provider,
  size = 28,
}: {
  provider: { name: string; icon: { color: string; label: string; image?: string } } | null;
  size?: number;
}) {
  if (provider?.icon.image) {
    // The size is set in style too: Tailwind's preflight makes img height auto, so in a flex row
    // (align-items: stretch) the width/height attributes alone let it stretch to the row's height.
    return (
      <img
        src={provider.icon.image}
        alt=""
        aria-hidden="true"
        width={size}
        height={size}
        className="shrink-0 rounded-md dark:ring-1 dark:ring-border-strong"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={
        provider
          ? "inline-flex shrink-0 items-center justify-center rounded-md font-semibold text-white dark:ring-1 dark:ring-border-strong"
          : "inline-flex shrink-0 items-center justify-center rounded-md bg-surface-muted font-semibold text-fg-muted ring-1 ring-inset ring-border"
      }
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.4),
        background: provider ? provider.icon.color : undefined,
      }}
    >
      {provider ? (
        provider.icon.label
      ) : (
        <Icon size={Math.round(size * 0.6)}>
          <path d="M6 2v3M10 2v3M4.5 5h7v2.5a3.5 3.5 0 0 1-7 0zM8 11v3" />
        </Icon>
      )}
    </span>
  );
}

// Projects: a folder.
export function ProjectIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M2 4.5c0-.6.4-1 1-1h3.2l1.5 1.5H13c.6 0 1 .4 1 1v6.5c0 .6-.4 1-1 1H3c-.6 0-1-.4-1-1z" />
    </Icon>
  );
}

// Organization: two people side by side.
export function OrgIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <circle cx="6" cy="5.5" r="2.2" />
      <path d="M2 13c0-2.2 1.8-3.8 4-3.8s4 1.6 4 3.8" />
      <circle cx="11.2" cy="6" r="1.8" />
      <path d="M11 9.3c1.7 0 3 1.3 3 3.2" />
    </Icon>
  );
}

// Backlog: a stacked list with bullets.
export function BacklogIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M6 4h8M6 8h8M6 12h8" />
      <path d="M2.5 4h.01M2.5 8h.01M2.5 12h.01" strokeWidth="2" />
    </Icon>
  );
}

// Documents: a page with a folded corner and lines of text.
export function DocumentIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M9 2H4.5c-.6 0-1 .4-1 1v10c0 .6.4 1 1 1h7c.6 0 1-.4 1-1V5.5z" />
      <path d="M9 2v3.5h3.5" />
      <path d="M6 8.5h4M6 11h4" />
    </Icon>
  );
}

// Kanban: three columns of the same height (todo / in progress / done).
export function KanbanIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <rect x="2" y="2.5" width="3.2" height="11" rx="0.8" />
      <rect x="6.4" y="2.5" width="3.2" height="11" rx="0.8" />
      <rect x="10.8" y="2.5" width="3.2" height="11" rx="0.8" />
    </Icon>
  );
}

// Gantt chart: staggered bars.
export function GanttIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M2 2v12h12" />
      <path d="M4.5 5h4M6.5 8h5M9 11h4" strokeWidth="2" />
    </Icon>
  );
}

// Timeline: a vertical line with three dots and labels.
export function TimelineIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M4 2v12" />
      <path d="M4 4h.01M4 8h.01M4 12h.01" strokeWidth="2.5" />
      <path d="M8 4h6M8 8h6M8 12h4" />
    </Icon>
  );
}

// Performance: rising bars.
export function PerformanceIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M2 14h12" />
      <path d="M4 14V9M8 14V5M12 14V2.5" strokeWidth="2" />
    </Icon>
  );
}

// Edit (変更 / 編集): a pencil.
export function EditIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M10.5 2.5l3 3L6 13H3v-3z" />
      <path d="M9 4l3 3" />
    </Icon>
  );
}

// Delete: a trash can.
export function DeleteIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M2.5 4h11M6 4V2.5h4V4" />
      <path d="M3.8 4l.7 9.5h7l.7-9.5" />
      <path d="M6.5 6.5v4.5M9.5 6.5v4.5" />
    </Icon>
  );
}

// Add: a plus.
export function AddIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M8 3v10M3 8h10" />
    </Icon>
  );
}

// Close: a cross.
export function CloseIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M4 4l8 8M12 4l-8 8" />
    </Icon>
  );
}

// Comment: a speech bubble.
export function CommentIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M2.5 3.5c0-.6.4-1 1-1h9c.6 0 1 .4 1 1v6.5c0 .6-.4 1-1 1H7l-3 2.5V11h-.5c-.6 0-1-.4-1-1z" />
    </Icon>
  );
}

// Attach (画像を添付): a paper clip.
export function AttachIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M13 7.5l-5.3 5.3a3.2 3.2 0 0 1-4.5-4.5l5.6-5.6a2.1 2.1 0 0 1 3 3L6.2 11.3a1.1 1.1 0 0 1-1.5-1.5L10 4.5" />
    </Icon>
  );
}

// Search: a magnifier.
// Opens a dropdown (Select, status / state pickers).
export function ChevronDownIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M4 6l4 4 4-4" />
    </Icon>
  );
}

// Opens a switcher (the header's project switcher).
export function ChevronUpDownIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M5 6l3-3 3 3M5 10l3 3 3-3" />
    </Icon>
  );
}

// A table column sorted ascending / descending.
export function ArrowUpIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M8 13V3M4 7l4-4 4 4" />
    </Icon>
  );
}

export function ArrowDownIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M8 3v10M4 9l4 4 4-4" />
    </Icon>
  );
}

// The chosen item in a dropdown.
export function CheckIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M3.5 8.5l3 3 6-7" />
    </Icon>
  );
}

export function SearchIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5L14 14" />
    </Icon>
  );
}

// More actions: three vertical dots (⋮).
export function MoreIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M8 3h.01M8 8h.01M8 13h.01" strokeWidth="2.2" />
    </Icon>
  );
}

// Grid view: four tiles.
export function GridIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="0.8" />
      <rect x="9" y="2.5" width="4.5" height="4.5" rx="0.8" />
      <rect x="2.5" y="9" width="4.5" height="4.5" rx="0.8" />
      <rect x="9" y="9" width="4.5" height="4.5" rx="0.8" />
    </Icon>
  );
}

// Website: a globe.
export function GlobeIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <circle cx="8" cy="8" r="6" />
      <path d="M2 8h12" />
      <path d="M8 2c1.7 1.7 2.5 3.7 2.5 6S9.7 12.3 8 14C6.3 12.3 5.5 10.3 5.5 8S6.3 3.7 8 2z" />
    </Icon>
  );
}

// GitHub's Octocat mark, filled with currentColor, for repository links.
export function GitHubIcon({ size = 16 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

// List view: horizontal rows.
export function ListIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
    </Icon>
  );
}

// Light theme: a sun.
export function SunIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <circle cx="8" cy="8" r="2.75" />
      <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.06 1.06M11.54 11.54l1.06 1.06M3.4 12.6l1.06-1.06M11.54 4.46l1.06-1.06" />
    </Icon>
  );
}

// Dark theme: a crescent moon.
export function MoonIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M13.5 9.5A5.5 5.5 0 016.5 2.5a5.5 5.5 0 107 7z" />
    </Icon>
  );
}

// Follow the OS theme: a monitor.
export function MonitorIcon(p: IconProps) {
  return (
    <Icon {...p}>
      <rect x="2" y="2.5" width="12" height="8.5" rx="1" />
      <path d="M5.5 14h5M8 11v3" />
    </Icon>
  );
}
