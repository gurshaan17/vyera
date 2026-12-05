export function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="16" fill="#141416" />
      <path d="M16 18h9l7 20 7-20h9L36 48h-8z" fill="#F6F6F5" />
      <rect x="14" y="51" width="36" height="4" rx="2" fill="#FF6B3D" />
    </svg>
  );
}
