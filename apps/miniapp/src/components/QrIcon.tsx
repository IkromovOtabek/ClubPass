/** QR skanerlash belgisi: burchak ramkasi ichida soddalashtirilgan QR naqsh (currentColor) */
export function QrIcon({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden>
      <g stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 14V8a4 4 0 0 1 4-4h6" />
        <path d="M34 4h6a4 4 0 0 1 4 4v6" />
        <path d="M44 34v6a4 4 0 0 1-4 4h-6" />
        <path d="M14 44H8a4 4 0 0 1-4-4v-6" />
      </g>
      <g fill="currentColor">
        <rect x="12" y="12" width="9" height="9" rx="2" />
        <rect x="27" y="12" width="9" height="9" rx="2" />
        <rect x="12" y="27" width="9" height="9" rx="2" />
        <rect x="27" y="27" width="4" height="4" rx="1" />
        <rect x="32" y="32" width="4" height="4" rx="1" />
        <rect x="27" y="33" width="3" height="3" rx="1" />
        <rect x="33" y="27" width="3" height="3" rx="1" />
      </g>
    </svg>
  );
}
