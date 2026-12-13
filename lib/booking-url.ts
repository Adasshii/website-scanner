/** Play v9, Part 5: the 15-minute Fillout scheduling form. Its hidden `domain` field is filled from the URL. */
export const BOOKING_FORM_URL = "https://adashi.fillout.com/kennismaking";

/** The booking link for one report: the form with the report's domain, so Joshua's Fillout notification shows it. */
export function bookingUrl(domain: string): string {
  return `${BOOKING_FORM_URL}?domain=${encodeURIComponent(domain)}`;
}
