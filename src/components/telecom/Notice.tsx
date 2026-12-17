// Result banner shown after a telecom form action (?ok=... / ?error=...).
export default function Notice({ ok, error }: { ok?: string; error?: string }) {
  if (!ok && !error) return null;
  return (
    <p role="status" className={`mb-4 rounded-lg border p-3 text-sm ${error ? "border-red-200 bg-red-50 text-red-800" : "border-green-200 bg-green-50 text-green-800"}`}>
      {(error ?? ok ?? "").slice(0, 300)}
    </p>
  );
}
