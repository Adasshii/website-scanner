import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import nl from "@/messages/nl.json";
import { BookingCta } from "@/components/report/booking-cta";

afterEach(cleanup);

describe("BookingCta (play v9, Part 5)", () => {
  it("links the button to the Fillout form with the report's domain and keeps the texts", () => {
    render(
      <NextIntlClientProvider locale="nl" messages={nl}>
        <BookingCta domain="jansen.nl" className="mb-8" />
      </NextIntlClientProvider>,
    );
    const link = screen.getByRole("link", { name: nl.common.ctaBlock.button });
    expect(link.getAttribute("href")).toBe("https://adashi.fillout.com/kennismaking?domain=jansen.nl");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByRole("heading", { name: nl.common.ctaBlock.heading })).toBeTruthy();
    expect(screen.getByText(nl.common.ctaBlock.subheading)).toBeTruthy();
    expect(link.closest("[data-section='cta']")?.className).toContain("mb-8");
  });
});
