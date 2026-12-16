// M39b. The notch's small icons, as inline SVG in `currentColor` (as icons.tsx: nothing loaded,
// nothing the CSP has to allow). Drawn here in the outline style of the agreed mockups. Each is
// decorative: the words beside it carry the meaning.

function Outline({ size = 17, children }: { size?: number; children: JSX.Element | JSX.Element[] }): JSX.Element {
  return (
    <svg
      className="notch-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function MicIcon(): JSX.Element {
  return (
    <Outline>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </Outline>
  );
}

// "What it heard": the grey question line.
export function EarIcon(): JSX.Element {
  return (
    <Outline size={15}>
      <path d="M6 10a6 6 0 1 1 12 0c0 3-2 4-3 5.5S14 19 12 20.5 8 20 8 18" />
      <path d="M9.5 10a2.5 2.5 0 1 1 5 0c0 1.2-.8 1.8-1.5 2.4" />
    </Outline>
  );
}

export function AlertIcon(): JSX.Element {
  return (
    <Outline>
      <path d="M12 4 2.8 19.5h18.4Z" />
      <path d="M12 10v4M12 17h.01" />
    </Outline>
  );
}

export function InfoIcon(): JSX.Element {
  return (
    <Outline>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </Outline>
  );
}

export function QuestionIcon(): JSX.Element {
  return (
    <Outline>
      <path d="M4 5h16v11H9l-5 4Z" />
      <path d="M10 8.6a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6.9M12 13.6h.01" />
    </Outline>
  );
}

export function StopSquareIcon(): JSX.Element {
  return (
    <Outline size={15}>
      <rect x="5" y="5" width="14" height="14" rx="3" />
    </Outline>
  );
}

export function KeyIcon(): JSX.Element {
  return (
    <Outline size={16}>
      <circle cx="8" cy="15" r="4" />
      <path d="m10.8 12.2 8.7-8.7M16 7l3 3M13.5 9.5l2 2" />
    </Outline>
  );
}

export function CheckCircleIcon(): JSX.Element {
  return (
    <Outline size={15}>
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12 2.5 2.5 4.5-5" />
    </Outline>
  );
}

// M43a. A search answer's source chip: two chain links.
export function LinkIcon(): JSX.Element {
  return (
    <Outline size={11}>
      <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.5 1.5" />
      <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.5-1.5" />
    </Outline>
  );
}

export function CircleIcon(): JSX.Element {
  return (
    <Outline size={15}>
      <circle cx="12" cy="12" r="9" />
    </Outline>
  );
}

// The step that will ask for the user's OK.
export function HandIcon(): JSX.Element {
  return (
    <Outline size={12}>
      <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 5a1.5 1.5 0 0 1 3 0v7M14 6.5a1.5 1.5 0 0 1 3 0V12" />
      <path d="M17 8.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-1a7 7 0 0 1-5.6-2.8L3.2 15a1.6 1.6 0 0 1 2.5-2L8 15" />
    </Outline>
  );
}

// Dictation (M39c): a keyboard, green while it dictates.
export function KeyboardIcon(): JSX.Element {
  return (
    <Outline>
      <rect x="3" y="6" width="18" height="12" rx="2.5" />
      <path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" />
    </Outline>
  );
}

// Pointing, beside "Pointing is off": an arrow cursor, in the pointer's own blue. (The services
// have their own logos: ServiceLogo.tsx.)
export function PointerIcon(): JSX.Element {
  return (
    <svg className="pointer-icon" width={16} height={16} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 3l13 7.5-5.6 1.4L9.8 17.5Z" fill="var(--pointer)" stroke="#fff" strokeWidth={1.5} strokeLinejoin="round" />
    </svg>
  );
}
