/**
 * The privacy page text (play v9, Part 6). Always Dutch, whatever the visitor's locale: the cold emails that link here
 * are Dutch, and `/privacy` takes its locale from the cookie or the browser (middleware.ts only handles /report/*).
 * The lawyer signed off on this text on 2026-12-13 (spec Part 6, point 8). Data is kept up to two years (decision 16).
 * 2026-12-25: Hunter.io added as a source of the e-mail address, on Joshua's word. The lawyer has not seen that sentence.
 */
export const PRIVACY_UPDATED = "december 2026";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-8">
      <h2 className="font-display text-xl text-adashi-gulf mb-3">{title}</h2>
      <div className="space-y-3 text-gray-600 leading-relaxed">{children}</div>
    </section>
  );
}

export function PrivacyContent() {
  return (
    <article lang="nl" className="mx-auto max-w-3xl px-4 sm:px-6 py-12">
      <h1 className="font-display text-3xl text-adashi-gulf mb-2">Privacybeleid</h1>
      <p className="text-sm text-gray-400 mb-8">Laatst bijgewerkt: {PRIVACY_UPDATED}</p>

      <p className="text-gray-600 leading-relaxed mb-8">
        Adashi bouwt websites en systemen voor bedrijven. Op deze pagina leest u welke gegevens wij verwerken als wij u een
        e-mail sturen, en als u onze websitescan gebruikt. Vragen? Mail naar{" "}
        <a href="mailto:scan@adashi.io" className="text-adashi-blue hover:underline">scan@adashi.io</a>.
      </p>

      <Section title="Wie wij zijn">
        <p>
          Adashi, gevestigd aan Paasheuvelweg 33, 1105 BG Amsterdam, ingeschreven bij de KvK onder nummer 94689954, is
          verantwoordelijk voor de verwerking van de gegevens op deze pagina. U bereikt ons via scan@adashi.io.
        </p>
      </Section>

      <Section title="U kreeg een e-mail van ons">
        <p>
          Wij mailen bedrijven over hun website. Uw e-mailadres vonden wij op de website van uw bedrijf of via Hunter.io,
          een dienst die zakelijke e-mailadressen van openbare webpagina&apos;s verzamelt. Hunter.io krijgt van ons alleen het
          webadres van uw bedrijf. Wij gebruiken uw e-mailadres alleen om u over uw website te mailen.
        </p>
        <p>
          Wij bewaren de naam van uw bedrijf, de website, het e-mailadres, uw naam als die op de website staat (zodat wij u
          met uw naam kunnen aanspreken) en wat onze scan op de website zag. Met die scan maken wij het rapport waar de
          e-mail naar verwijst.
        </p>
        <p>
          Wij mailen u op basis van gerechtvaardigd belang: wij denken dat wat wij op uw website zagen nuttig voor u is.
        </p>
        <p>
          Onze e-maildienst verwerkt het bericht voor ons. Wij bewaren uw gegevens maximaal twee jaar. Meldt u
          zich af, dan zetten wij uw e-mailadres en domein op onze stoplijst, zodat wij u nooit meer mailen. Die stoplijst
          bewaren wij daarvoor.
        </p>
        <p>
          Afmelden kan altijd via de link onder elke e-mail, of door te antwoorden dat u geen e-mail meer wilt.
        </p>
      </Section>

      <Section title="U gebruikte onze websitescan">
        <p>Als u een website scant of een rapport opent, verwerken wij het volgende:</p>
        <ul className="list-disc pl-6 space-y-2">
          <li>
            <strong>De website die u scant.</strong> Wij bewaren het adres en de uitkomst van de scan, zodat het rapport te
            openen blijft.
          </li>
          <li>
            <strong>Een hashwaarde van uw IP-adres.</strong> Wij zetten uw IP-adres om in een verkorte code (een hash) en
            bewaren die bij de scan. Daarmee beperken wij het aantal scans per uur, tegen misbruik. Ook die code is een
            persoonsgegeven.
          </li>
          <li>
            <strong>Uw e-mailadres, als u het volledige rapport aanvraagt.</strong> Wij bewaren het met uw toestemming, het
            moment van die toestemming, de taal van de site en, als u die invult, de grootte van uw bedrijf. Wij sturen het
            rapport naar dat adres. Drie dagen later sturen wij u één herinnering.
          </li>
          <li>
            <strong>Of u onze e-mails ontving, opende en aanklikte.</strong> Onze e-maildienst meldt ons dat.
          </li>
          <li>
            <strong>Een gesprek dat u boekt.</strong> Boekt u via het rapport een kennismaking, dan vult u uw naam en
            e-mailadres in op het boekingsformulier van Fillout. Fillout verwerkt die gegevens voor ons. De scan zelf
            bewaart uw boeking niet.
          </li>
          <li>
            <strong>Een taalcookie.</strong> Die onthoudt of u de site in het Nederlands of het Engels leest. Wij gebruiken
            geen cookies om u te volgen en geen advertentiecookies.
          </li>
        </ul>
        <p>
          Het rapport en de herinnering sturen wij op basis van uw toestemming. U kunt die altijd intrekken via
          scan@adashi.io. De beperking van het aantal scans doen wij op basis van gerechtvaardigd belang.
        </p>
        <p>
          Wij bewaren deze gegevens maximaal twee jaar, en verwijderen ze eerder als u daarom vraagt.
        </p>
      </Section>

      <Section title="Wie uw gegevens nog meer verwerkt">
        <p>
          Wij verkopen uw gegevens niet. Een paar diensten verwerken ze voor ons: onze e-maildienst, onze hosting- en
          databasediensten, de dienst die de scans uitvoert, ons boekingssysteem (Fillout), onze klantenadministratie
          (Notion) en AI-diensten die onze e-mails en scanrapporten helpen opstellen. Zij gebruiken uw gegevens alleen
          voor ons.
        </p>
        <p>
          Sommige van deze diensten bewaren gegevens buiten de Europese Economische Ruimte, bijvoorbeeld in de Verenigde
          Staten. Daarvoor gelden de standaardcontractbepalingen van de Europese Commissie of een vergelijkbare waarborg.
        </p>
      </Section>

      <Section title="Uw rechten">
        <p>
          U mag bezwaar maken tegen het gebruik van uw gegevens, uw gegevens inzien en ze laten verbeteren of wissen. Mail
          daarvoor naar scan@adashi.io. Wij antwoorden binnen een maand. Wilt u geen e-mail meer van ons, dan kunt u ook
          gewoon op een van onze e-mails antwoorden dat u wilt stoppen.
        </p>
        <p>
          Bent u niet tevreden over hoe wij met uw gegevens omgaan? Dan heeft u het recht een klacht in te dienen bij de
          Autoriteit Persoonsgegevens (autoriteitpersoonsgegevens.nl).
        </p>
      </Section>
    </article>
  );
}
