import Link from 'next/link';

// Inside the app shell (top bar, bottom tabs), so every screen stays one tap away.
export default function NotFound() {
  return (
    <div className="max-w-md mx-auto text-center py-16 space-y-3">
      <p className="eyebrow text-signal">404</p>
      <h1 className="text-[22px] font-bold tracking-tight">Page not found</h1>
      <p className="text-[13px] muted">That link doesn&apos;t match a screen in Ferrovane Fraud Desk.</p>
      <Link href="/" className="btn btn-primary no-underline">Back to the fraud overview</Link>
    </div>
  );
}
