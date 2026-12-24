// M39g. The Voice Agent window's small icons. Drawn in currentColor, decoration only: every
// button that holds one has its own aria-label.

const svg = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", "aria-hidden": true } as const;
const stroke = { stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

export function HistoryIcon(): JSX.Element {
  return (
    <svg {...svg}>
      <path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2.5v2.6h2.6M8 5v3.2l2 1.3" {...stroke} />
    </svg>
  );
}

export function AccountsIcon(): JSX.Element {
  return (
    <svg {...svg}>
      <path d="M6.5 9.5 9.5 6.5M7 4.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 0 1 4.5 9l1-1" {...stroke} />
    </svg>
  );
}

export function PrivacyIcon(): JSX.Element {
  return (
    <svg {...svg}>
      <path d="M8 1.8 3 3.6v4c0 3 2.1 5.2 5 6.6 2.9-1.4 5-3.6 5-6.6v-4L8 1.8Z" {...stroke} />
    </svg>
  );
}

export function DataIcon(): JSX.Element {
  return (
    <svg {...svg}>
      <ellipse cx="8" cy="3.8" rx="5" ry="1.8" {...stroke} />
      <path d="M3 3.8v8.4c0 1 2.2 1.8 5 1.8s5-.8 5-1.8V3.8M3 8c0 1 2.2 1.8 5 1.8S13 9 13 8" {...stroke} />
    </svg>
  );
}

export function StatusIcon(): JSX.Element {
  return (
    <svg {...svg}>
      <path d="M1.5 8h3l1.5-4 3 8 1.5-4h4" {...stroke} />
    </svg>
  );
}

export function CopyIcon(): JSX.Element {
  return (
    <svg {...svg}>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.6" {...stroke} />
      <path d="M10.5 3.2V3a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.2" {...stroke} />
    </svg>
  );
}

export function CheckIcon(): JSX.Element {
  return (
    <svg {...svg}>
      <path d="m3 8.5 3.2 3L13 4.5" {...stroke} />
    </svg>
  );
}

export function AskAgainIcon(): JSX.Element {
  return (
    <svg {...svg}>
      <path d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1M13.5 2.5v2.6h-2.6" {...stroke} />
    </svg>
  );
}

export function TrashIcon(): JSX.Element {
  return (
    <svg {...svg}>
      <path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9L12 4" {...stroke} />
    </svg>
  );
}

export function SearchIcon(): JSX.Element {
  return (
    <svg {...svg}>
      <circle cx="7" cy="7" r="4.5" {...stroke} />
      <path d="m10.5 10.5 3 3" {...stroke} />
    </svg>
  );
}

export function EyeIcon({ open }: { open: boolean }): JSX.Element {
  return (
    <svg {...svg}>
      <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z" {...stroke} />
      <circle cx="8" cy="8" r="2" {...stroke} />
      {!open && <path d="m2.5 13.5 11-11" {...stroke} />}
    </svg>
  );
}

export function RoutinesIcon(): JSX.Element {
  return (
    <svg {...svg}>
      <circle cx="8" cy="8" r="5.8" {...stroke} />
      <path d="M8 4.8V8l2.2 1.6" {...stroke} />
    </svg>
  );
}

export function PlayIcon(): JSX.Element {
  return (
    <svg {...svg}>
      <path d="M5 3.2v9.6L12.5 8 5 3.2Z" {...stroke} />
    </svg>
  );
}

export function PauseIcon(): JSX.Element {
  return (
    <svg {...svg}>
      <path d="M5.5 3.5v9M10.5 3.5v9" {...stroke} />
    </svg>
  );
}

export function PencilIcon(): JSX.Element {
  return (
    <svg {...svg}>
      <path d="m3 13 .6-2.8 7-7a1.3 1.3 0 0 1 1.9 0l.3.3a1.3 1.3 0 0 1 0 1.9l-7 7L3 13Z" {...stroke} />
    </svg>
  );
}
