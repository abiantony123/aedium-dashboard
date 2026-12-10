// Aedium brand mark: the peaked "A" over an "M" notch, drawn as strokes in currentColor so it follows the
// surrounding text colour (white in the dark sidebar, ink on the light login form). The feet are cut flat
// by the viewBox, like the printed logo.
export function AediumMark({ size = 24, title }: { size?: number; title?: string }) {
  return (
    <svg className="ae-mark" width={size} height={size} viewBox="0 0 100 100" role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <g fill="none" stroke="currentColor" strokeLinejoin="miter" strokeMiterlimit={10}>
        <polyline points="2,110 50,14 98,110" strokeWidth={10.5} />
        <polyline points="8,110 50,60 92,110" strokeWidth={7} />
      </g>
    </svg>
  );
}

// Full lockup for the sign-in page: mark, spaced wordmark and the company line.
export function AediumLockup({ tagline = true }: { tagline?: boolean }) {
  return (
    <div className="ae-lockup">
      <AediumMark size={56} />
      <span className="ae-word">AEDIUM</span>
      {tagline && <span className="ae-tag">Create · Enhance · Sustain</span>}
    </div>
  );
}
