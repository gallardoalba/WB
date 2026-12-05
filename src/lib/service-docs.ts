import { pick, type Locale } from "./locale";
import type { TechnicalDocument } from "./technical";

const updated = "2026-12-05";
const t = (locale: Locale, es: string, de: string, en: string) => pick(locale, { es, de, en });

export function helpDocument(locale: Locale): TechnicalDocument {
  return {
    title: t(locale, "Ayuda", "Hilfe", "Help"),
    updated,
    intro: [
      t(
        locale,
        "Guía breve para usar Wanderbibliothek: buscar, pedir, intercambiar y cuidar los datos.",
        "Kurze Anleitung für Wanderbibliothek: suchen, anfragen, tauschen und Daten schützen.",
        "A short guide to Wanderbibliothek: search, request, exchange and protect your data.",
      ),
    ],
    sections: [
      {
        id: "empezar",
        heading: t(locale, "Primeros pasos", "Erste Schritte", "Getting started"),
        blocks: [
          {
            kind: "list",
            items: [
              t(locale, "Crea una cuenta y confirma tu correo.", "Erstelle ein Konto und bestätige deine E-Mail.", "Create an account and confirm your email."),
              t(locale, "Publica un libro con su estado y ciudad.", "Stelle ein Buch mit Zustand und Stadt ein.", "List a book with its condition and city."),
              t(locale, "Busca un ejemplar y envía una solicitud; la otra persona decide.", "Suche ein Exemplar und sende eine Anfrage; die andere Person entscheidet.", "Find a copy and send a request; the other person decides."),
            ],
          },
        ],
      },
      {
        id: "busquedas",
        heading: t(locale, "Búsquedas guardadas", "Gespeicherte Suchen", "Saved searches"),
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Puedes guardar una búsqueda desde tu cuenta y recibir un aviso cuando aparezca un ejemplar que encaje.",
              "Du kannst eine Suche in deinem Konto speichern und einen Hinweis erhalten, wenn ein passendes Exemplar erscheint.",
              "You can save a search from your account and get a notice when a matching copy appears.",
            ),
          },
        ],
      },
      {
        id: "citar",
        heading: t(locale, "Citar y corregir", "Zitieren und korrigieren", "Cite and correct"),
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Cada ficha ofrece RIS, BibTeX y CSL-JSON. Si ves un dato incorrecto, usa «Informar de un error en la ficha».",
              "Jede Fiche bietet RIS, BibTeX und CSL-JSON. Wenn eine Angabe falsch ist, nutze „Fehler in den Angaben melden“.",
              "Each record offers RIS, BibTeX and CSL-JSON. If something is wrong, use “Report a metadata error”.",
            ),
          },
        ],
      },
      {
        id: "privacidad",
        heading: t(locale, "Privacidad", "Datenschutz", "Privacy"),
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Las conversaciones van cifradas de extremo a extremo. No hay analítica de terceros. Puedes exportar tus datos o borrar la cuenta.",
              "Unterhaltungen sind Ende-zu-Ende verschlüsselt. Es gibt keine Analyse durch Dritte. Du kannst deine Daten exportieren oder das Konto löschen.",
              "Conversations are end-to-end encrypted. There is no third-party analytics. You can export your data or delete your account.",
            ),
          },
        ],
      },
    ],
  };
}

export function accessibilityDocument(locale: Locale): TechnicalDocument {
  return {
    title: t(locale, "Barrierefreiheit", "Barrierefreiheit", "Accessibility"),
    updated,
    intro: [
      t(
        locale,
        "Wanderbibliothek quiere ser usable por el mayor número de personas posible. Trabajamos con WCAG 2.2 AA como referencia.",
        "Wanderbibliothek soll für möglichst viele Menschen nutzbar sein. Wir orientieren uns an WCAG 2.2 AA.",
        "Wanderbibliothek aims to be usable by as many people as possible. We use WCAG 2.2 AA as a reference.",
      ),
    ],
    sections: [
      {
        id: "compromiso",
        heading: t(locale, "Compromiso", "Verpflichtung", "Commitment"),
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Contemplamos teclado, contraste, zoom, textos alternativos y estructura semántica. Las pruebas automáticas con axe forman parte de la integración continua; la revisión manual figura como pendiente en la guía de accesibilidad.",
              "Wir berücksichtigen Tastaturbedienung, Kontrast, Zoom, Alternativtexte und semantische Struktur. Automatische axe-Tests laufen in der CI; die manuelle Prüfung ist im Barrierefreiheitsleitfaden als ausstehend dokumentiert.",
              "We consider keyboard use, contrast, zoom, alternative text and semantic structure. Automated axe tests run in CI; manual review is documented as pending in the accessibility guide.",
            ),
          },
        ],
      },
      {
        id: "limites",
        heading: t(locale, "Limitaciones conocidas", "Bekannte Grenzen", "Known limitations"),
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Algunos contenidos de terceros y mensajes cifrados pueden no ser accesibles para lectores de pantalla. Si encuentras una barrera, escríbenos.",
              "Einige Inhalte Dritter und verschlüsselte Nachrichten sind für Screenreader möglicherweise nicht zugänglich. Melde dich, wenn du auf eine Barriere stößt.",
              "Some third-party content and encrypted messages may not be accessible to screen readers. Contact us if you hit a barrier.",
            ),
          },
        ],
      },
      {
        id: "contacto",
        heading: t(locale, "Contacto", "Kontakt", "Contact"),
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Usa el correo del responsable que aparece en el aviso legal o el enlace de contacto del proyecto.",
              "Nutze die E-Mail der verantwortlichen Stelle im Impressum oder den Kontaktlink des Projekts.",
              "Use the email of the controller in the legal notice or the project contact link.",
            ),
          },
        ],
      },
    ],
  };
}

export function whatsNewDocument(locale: Locale): TechnicalDocument {
  return {
    title: t(locale, "Novedades", "Neues", "What's new"),
    updated,
    intro: [
      t(
        locale,
        "Cambios recientes que afectan a cómo se usa o se comparte Wanderbibliothek.",
        "Neuere Änderungen, die die Nutzung oder das Teilen von Wanderbibliothek betreffen.",
        "Recent changes that affect how Wanderbibliothek is used or shared.",
      ),
    ],
    sections: [
      {
        id: "1-1-20",
        heading: "1.1.20",
        blocks: [
          {
            kind: "list",
            items: [
              t(locale, "Disponibilidad más clara en alemán y castellano.", "Klarere Verfügbarkeit auf Deutsch und Spanisch.", "Clearer availability wording in German and Spanish."),
              t(locale, "La tarjeta del enlace canónico se queda en alemán.", "Die Karte des kanonischen Links bleibt auf Deutsch.", "The canonical link card stays in German."),
            ],
          },
        ],
      },
      {
        id: "1-1-18",
        heading: "1.1.18",
        blocks: [
          {
            kind: "list",
            items: [
              t(locale, "Espacios limpios en el título y la autoría de las tarjetas.", "Saubere Leerzeichen in Titel und Autor der Karten.", "Clean whitespace in card titles and authors."),
              t(locale, "Tarjetas sociales regeneradas por versión.", "Soziale Karten werden je Version neu erzeugt.", "Social cards are regenerated per version."),
            ],
          },
        ],
      },
    ],
  };
}
