/** Small inline "Test only" label (cards, product pages, cart and checkout lines). Safe in client components. */
export function TestOnlyTag({ className = "" }: { className?: string }) {
  return <span className={`inline-block bg-ink/85 text-white px-1.5 py-0.5 eyebrow text-[9px] ${className}`}>Test only</span>;
}
