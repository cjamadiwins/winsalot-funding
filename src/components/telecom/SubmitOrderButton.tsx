import Link from "next/link";

// The prominent "Submit Order" call to action, used in the customer profile,
// on an accepted quotation and in the sales pipeline.
export default function SubmitOrderButton({ href, compact = false }: { href: string; compact?: boolean }) {
  return (
    <Link
      href={href}
      prefetch={false}
      data-submit-order
      className={`inline-flex items-center justify-center rounded-md bg-emerald-700 font-semibold text-white shadow-sm hover:bg-emerald-800 ${compact ? "px-2.5 py-1 text-xs" : "px-4 py-2 text-sm"}`}
    >
      Submit Order
    </Link>
  );
}
