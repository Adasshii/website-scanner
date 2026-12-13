"use client";

import { useTranslations } from "next-intl";
import { bookingUrl } from "@/lib/booking-url";

/**
 * The booking block on the report (Business tab) and on the scan result page. Play v9, Part 5: the button opens the
 * 15-minute Fillout form with the report's domain, instead of https://adashi.io/contact. The texts stay.
 */
export function BookingCta({ domain, className = "" }: { domain: string; className?: string }) {
  const tCta = useTranslations("common.ctaBlock");
  return (
    <div data-section="cta" className={`bg-adashi-gulf text-white rounded-2xl p-6 sm:p-8 text-center ${className}`.trim()}>
      <h2 className="font-display text-xl sm:text-2xl mb-2">{tCta("heading")}</h2>
      <p className="text-adashi-pastel mb-4">{tCta("subheading")}</p>
      <a
        href={bookingUrl(domain)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-block bg-adashi-blue hover:bg-adashi-science text-white font-semibold px-6 py-3 rounded-xl transition-colors"
      >
        {tCta("button")}
      </a>
    </div>
  );
}
