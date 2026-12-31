/** Monochrome envelope-M mark for Gmail cards and connector legends. */
export function GmailIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h3V9.6l5 3.8 5-3.8V20h3c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2Zm-8 7.4L4.5 5.5h15L12 11.4Z" />
    </svg>
  );
}
