import { describe, expect, it } from "vitest";
import { BOOKING_FORM_URL, bookingUrl } from "@/lib/booking-url";

describe("bookingUrl (play v9, Part 5)", () => {
  it("points at the Fillout form with the domain as a URL parameter", () => {
    expect(BOOKING_FORM_URL).toBe("https://adashi.fillout.com/kennismaking");
    expect(bookingUrl("jansen.nl")).toBe("https://adashi.fillout.com/kennismaking?domain=jansen.nl");
    expect(bookingUrl("van-dijk.eu")).toBe("https://adashi.fillout.com/kennismaking?domain=van-dijk.eu");
  });

  it("encodes characters that would break the query string", () => {
    expect(bookingUrl("a b&c=d.nl")).toBe("https://adashi.fillout.com/kennismaking?domain=a%20b%26c%3Dd.nl");
  });
});
