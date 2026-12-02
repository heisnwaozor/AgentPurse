export function AgentSpyLogo({ className = "size-10" }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      aria-label="AgentPurse Spy Agent Logo"
      className={className}
    >
      <defs>
        <linearGradient id="agentpurse-spy-bg" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fb923c" />
          <stop offset="55%" stopColor="#f97316" />
          <stop offset="100%" stopColor="#ea580c" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill="url(#agentpurse-spy-bg)" />
      <rect
        x="2.75"
        y="2.75"
        width="58.5"
        height="58.5"
        rx="15.25"
        stroke="rgba(255,255,255,0.3)"
        strokeWidth="1.5"
      />
      {/* Spy Fedora Crown */}
      <path
        d="M22 25.5L25.5 14.5C26 13.1 27.4 12.5 28.8 13L32 14.1L35.2 13C36.6 12.5 38 13.1 38.5 14.5L42 25.5H22Z"
        fill="#ffffff"
      />
      {/* Fedora Brim */}
      <path d="M13 26.5C19 23.2 45 23.2 51 26.5C45 28.8 19 28.8 13 26.5Z" fill="#ffffff" />
      {/* Spy Sunglasses */}
      <path
        d="M20.5 31.2C20.5 30.1 21.4 29.2 22.5 29.2H29.4C30.4 29.2 31.2 29.9 31.3 30.8H32.7C32.8 29.9 33.6 29.2 34.6 29.2H41.5C42.6 29.2 43.5 30.1 43.5 31.2V32.8C43.5 35.1 41.6 36.8 39.2 36.8H35.4C33.6 36.8 32.3 35.5 32 33.7C31.7 35.5 30.4 36.8 28.6 36.8H24.8C22.4 36.8 20.5 35.1 20.5 32.8V31.2Z"
        fill="#18181b"
        stroke="#ffffff"
        strokeWidth="1.5"
      />
      {/* Lens Glints */}
      <path d="M23.5 31.3L26.2 34.5" stroke="#fb923c" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M35.8 31.3L38.5 34.5" stroke="#fb923c" strokeWidth="1.4" strokeLinecap="round" />
      {/* Raised Trench Coat Collar */}
      <path d="M16.5 50.5L22.5 39.5L32 45.2L41.5 39.5L47.5 50.5H16.5Z" fill="#ffffff" />
      <path
        d="M26.5 41.9L32 50.5L37.5 41.9"
        stroke="#ea580c"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default AgentSpyLogo;
