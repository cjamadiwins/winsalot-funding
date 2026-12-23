import { ROGERS_XFINITY_LOGO_ASPECT, ROGERS_XFINITY_LOGO_ASSET, ROGERS_XFINITY_NAME, TELECOM_LOGO_ASPECT, TELECOM_LOGO_ASSETS, TELECOM_PROVIDERS, type TelecomProviderKey } from "@/lib/telecom/config";

// Single provider-identity component used everywhere a provider appears
// (campaign cards, call lists, lead profiles, pricing tables, quotes, sales
// referrals). Shows the approved logo asset once one is configured, else a
// neutral wordmark in the provider's accent colour. Winsalot Corp. stays the
// primary brand; this is only ever a small provider mark/accent.
export default function ProviderLogo({
  provider,
  size = "md",
  showName = false,
  xfinity = false,
}: {
  provider: TelecomProviderKey;
  size?: "sm" | "md" | "lg";
  showName?: boolean;
  // Rogers residential internet (AB/BC): the Rogers Xfinity logo and service name.
  xfinity?: boolean;
}) {
  if (xfinity && provider === "rogers") {
    const hx = size === "sm" ? 36 : size === "lg" ? 72 : 56;
    return (
      <span className="inline-flex items-center gap-2" data-provider="rogers" data-brand="xfinity">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={ROGERS_XFINITY_LOGO_ASSET} alt={ROGERS_XFINITY_NAME} width={Math.round(hx * ROGERS_XFINITY_LOGO_ASPECT)} height={hx} style={{ height: hx, width: "auto" }} className="rounded bg-white object-contain ring-1 ring-slate-200" loading="lazy" />
        {showName && <span className="text-sm font-semibold text-slate-800">{ROGERS_XFINITY_NAME}</span>}
      </span>
    );
  }
  const p = TELECOM_PROVIDERS[provider];
  const asset = TELECOM_LOGO_ASSETS[provider];
  const px = size === "sm" ? 20 : size === "lg" ? 40 : 28; // same height for both providers
  const h = size === "sm" ? "h-5" : size === "lg" ? "h-10" : "h-7";
  const text = size === "sm" ? "text-[11px]" : size === "lg" ? "text-xl" : "text-sm";
  return (
    <span className="inline-flex items-center gap-2" data-provider={provider}>
      {asset ? (
        // The logo files have a white background; the white chip keeps the original
        // brand colours true on tinted or coloured bands.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={asset} alt={p.name} width={Math.round(px * TELECOM_LOGO_ASPECT[provider])} height={px}
          className={`${h} w-auto rounded bg-white object-contain ring-1 ring-slate-200`} loading="lazy"
        />
      ) : (
        <span
          className={`inline-flex items-center rounded-md px-2 py-0.5 font-bold tracking-wide text-white ${text}`}
          style={{ backgroundColor: p.accent }}
          aria-label={p.name}
        >
          {provider === "bell" ? "Bell" : provider === "telus" || provider === "telusmobility" ? "TELUS" : "Rogers"}
        </span>
      )}
      {showName && <span className="text-sm font-semibold text-slate-800">{p.name}</span>}
    </span>
  );
}
