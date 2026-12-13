import type { Metadata } from "next";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { PrivacyContent } from "@/components/privacy/privacy-content";

export const metadata: Metadata = {
  title: "Privacybeleid | Adashi",
  description: "Hoe Adashi omgaat met uw gegevens als wij u mailen of als u de websitescan gebruikt.",
};

/** Play v9, Part 6: the privacy page the cold emails and the scanner footer link to. The text is Dutch for every locale. */
export default function PrivacyPage() {
  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1">
        <PrivacyContent />
      </main>
      <Footer />
    </div>
  );
}
