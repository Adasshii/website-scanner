import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import en from "@/messages/en.json";
import { PrivacyContent } from "@/components/privacy/privacy-content";

afterEach(cleanup);

describe("the privacy page text (play v9, Part 6)", () => {
  it("renders Dutch text with lang nl, also when the visitor's locale is English", () => {
    const { container } = render(
      <NextIntlClientProvider locale="en" messages={en}>
        <PrivacyContent />
      </NextIntlClientProvider>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Privacybeleid" })).toBeTruthy();
    expect(container.querySelector("article")?.getAttribute("lang")).toBe("nl");
  });

  it("covers the cold email: source, what is kept, basis, the e-mail service, how long, rights and the AP", () => {
    const { container } = render(<PrivacyContent />);
    const text = container.textContent ?? "";
    for (const part of [
      "Uw e-mailadres vonden wij op de website van uw bedrijf of via Hunter.io",
      "Hunter.io krijgt van ons alleen het webadres van uw bedrijf",
      "de naam van uw bedrijf, de website, het e-mailadres, uw naam als die op de website staat",
      "wat onze scan op de website zag",
      "gerechtvaardigd belang",
      "Onze e-maildienst verwerkt het bericht",
      "maximaal twee jaar",
      "bezwaar maken",
      "inzien",
      "wissen",
      "scan@adashi.io",
      "Autoriteit Persoonsgegevens",
      "Paasheuvelweg 33, 1105 BG Amsterdam",
      "KvK onder nummer 94689954",
    ]) expect([part, text.includes(part)]).toEqual([part, true]);
  });

  it("covers the scanner's own data flows", () => {
    const { container } = render(<PrivacyContent />);
    const text = container.textContent ?? "";
    for (const part of ["hashwaarde van uw IP-adres", "Ook die code is een persoonsgegeven", "volledige rapport aanvraagt", "Drie dagen later", "ontving, opende en aanklikte", "boekingsformulier van Fillout", "De scan zelf bewaart uw boeking niet", "taalcookie", "(Notion)", "AI-diensten", "door te antwoorden", "buiten de Europese Economische Ruimte", "standaardcontractbepalingen"]) {
      expect([part, text.includes(part)]).toEqual([part, true]);
    }
    // Claims the code cannot back (review 2026-12-13): no business-only promise, no "we never keep your IP", and no
    // booking mark (the Fillout form has no webhook, spec decision 16).
    for (const gone of ["alleen als bedrijf", "IP-adres zelf bewaren wij niet", "zolang dit contact loopt", "niet langer dan nodig", "tenzij u al een gesprek heeft geboekt", "noteren dat u heeft geboekt"]) expect([gone, text.includes(gone)]).toEqual([gone, false]);
    expect(text).not.toMatch(/\u2014/);
  });
});
