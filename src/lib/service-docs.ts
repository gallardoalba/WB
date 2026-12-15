import { REPOSITORY } from "./brand";
import { pick, type Locale } from "./locale";
import type { TechnicalDocument } from "./technical";

const updated = "2026-12-15";
const t = (locale: Locale, es: string, de: string, en: string) => pick(locale, { es, de, en });

export function helpDocument(locale: Locale): TechnicalDocument {
  return {
    title: t(locale, "Ayuda", "Hilfe", "Help"),
    updated,
    intro: [
      t(
        locale,
        "Wanderbibliothek es un catálogo de libros en papel que pasan de mano en mano: quien tiene un ejemplar lo ofrece a la comunidad y quien lo quiere lo pide. Nadie paga por el intercambio y no hay publicidad.",
        "Wanderbibliothek ist ein Katalog gedruckter Bücher, die von Hand zu Hand gehen: Wer ein Exemplar hat, stellt es der Gemeinschaft zur Verfügung, und wer es lesen möchte, fragt danach. Für den Tausch zahlt niemand, und es gibt keine Werbung.",
        "Wanderbibliothek is a catalogue of physical books that pass from hand to hand: whoever owns a copy offers it to the community, and whoever wants it asks for it. Nobody pays for the exchange and there is no advertising.",
      ),
    ],
    sections: [
      {
        id: "que-es",
        heading: t(locale, "Cómo está organizado", "Wie alles aufgebaut ist", "How it is organised"),
        blocks: [
          {
            kind: "terms",
            items: [
              {
                label: t(locale, "Obra", "Werk", "Work"),
                text: t(
                  locale,
                  "el libro como tal. Su ficha es pública y muestra título, autoría y las ciudades donde hay ejemplares, nunca quién los tiene.",
                  "das Buch als solches. Die Werkseite ist öffentlich und zeigt Titel, Autor:in und die Städte, in denen es Exemplare gibt – nie, wer sie hat.",
                  "the book itself. Its page is public and shows title, author and the cities where copies are available, never who owns them.",
                ),
              },
              {
                label: t(locale, "Ejemplar", "Exemplar", "Copy"),
                text: t(
                  locale,
                  "cada copia concreta que una persona ofrece, con su estado y su ciudad.",
                  "jedes konkrete Stück, das jemand anbietet, mit Zustand und Stadt.",
                  "each concrete copy someone offers, with its condition and city.",
                ),
              },
              {
                label: t(locale, "Estantería", "Regal", "Shelf"),
                text: t(
                  locale,
                  "tus ejemplares, tus solicitudes y el recorrido de los libros que ya han pasado por tus manos.",
                  "deine Exemplare, deine Anfragen und der Weg der Bücher, die schon bei dir waren.",
                  "your copies, your requests and the journey of the books that have already been in your hands.",
                ),
              },
              {
                label: t(locale, "Intercambio", "Tausch", "Exchange"),
                text: t(
                  locale,
                  "el acuerdo entre dos personas para entregar un ejemplar. No hay pagos ni envíos gestionados por la plataforma.",
                  "die Absprache zwischen zwei Personen, ein Exemplar zu übergeben. Es gibt keine Zahlungen und keinen von der Plattform organisierten Versand.",
                  "the agreement between two people to hand over a copy. There are no payments and no shipping arranged by the platform.",
                ),
              },
            ],
          },
        ],
      },
      {
        id: "empezar",
        heading: t(locale, "Primeros pasos", "Erste Schritte", "Getting started"),
        blocks: [
          {
            kind: "list",
            items: [
              t(
                locale,
                "Sin cuenta puedes ver el catálogo y la ficha pública de cada obra. Para ver un ejemplar concreto, pedirlo o publicar hace falta entrar.",
                "Ohne Konto kannst du den Katalog und die öffentliche Werkseite ansehen. Um ein konkretes Exemplar zu sehen, es anzufragen oder selbst eines einzustellen, musst du dich anmelden.",
                "Without an account you can browse the catalogue and each work's public page. To see a specific copy, request it or list one, you need to sign in.",
              ),
              t(locale, "Crea una cuenta y confirma el correo: sin esa confirmación no se puede publicar ni pedir.", "Erstelle ein Konto und bestätige die E-Mail-Adresse: ohne Bestätigung lässt sich nichts einstellen oder anfragen.", "Create an account and confirm your email: without that confirmation you cannot list or request anything."),
              t(locale, "Publica un libro con su estado y su ciudad.", "Stelle ein Buch mit Zustand und Stadt ein.", "List a book with its condition and city."),
              t(locale, "Busca un ejemplar y envía una solicitud; la otra persona decide.", "Suche ein Exemplar und sende eine Anfrage; die andere Person entscheidet.", "Find a copy and send a request; the other person decides."),
            ],
          },
          {
            kind: "links",
            items: [
              {
                label: t(locale, "Descubrir el catálogo", "Katalog entdecken", "Browse the catalogue"),
                href: "/descubrir",
                note: t(locale, "Buscar por título, autoría, género, idioma, etiqueta, ciudad y distancia.", "Nach Titel, Autor:in, Genre, Sprache, Tag, Stadt und Entfernung suchen.", "Search by title, author, genre, language, tag, city and distance."),
              },
              {
                label: t(locale, "Publicar un ejemplar", "Ein Exemplar einstellen", "List a copy"),
                href: "/ofrecer",
                note: t(locale, "Con ISBN la ficha se rellena sola; si no lo tiene, se escribe a mano.", "Mit ISBN füllt sich der Eintrag selbst; ohne ISBN trägst du ihn von Hand ein.", "With an ISBN the record fills itself in; without one you type it yourself."),
              },
            ],
          },
        ],
      },
      {
        id: "intercambio",
        heading: t(locale, "Cómo funciona un intercambio", "Wie ein Tausch abläuft", "How an exchange works"),
        blocks: [
          {
            kind: "list",
            items: [
              t(locale, "Encuentras un ejemplar y envías una solicitud, con un mensaje si quieres explicar algo.", "Du findest ein Exemplar und sendest eine Anfrage, mit einer Nachricht, wenn du etwas erklären möchtest.", "You find a copy and send a request, with a message if you want to explain something."),
              t(locale, "Quien lo tiene acepta o rechaza. Mientras no acepta, el ejemplar sigue visible para el resto.", "Wer es hat, nimmt an oder lehnt ab. Bis zur Annahme bleibt das Exemplar für alle sichtbar.", "Whoever owns it accepts or declines. Until they accept, the copy stays visible to everyone else."),
              t(locale, "Si acepta, el ejemplar queda reservado y acordáis por mensajes dónde y cuándo entregarlo.", "Bei Annahme wird das Exemplar reserviert; wo und wann die Übergabe stattfindet, klärt ihr per Nachricht.", "If they accept, the copy becomes reserved and you agree by message where and when to hand it over."),
              t(locale, "Quien entrega confirma la entrega; quien lo recibe confirma la recepción. El intercambio se cierra cuando han confirmado las dos partes.", "Wer übergibt, bestätigt die Übergabe; wer erhält, bestätigt den Erhalt. Der Tausch ist abgeschlossen, wenn beide bestätigt haben.", "Whoever hands it over confirms the handover; whoever receives it confirms receipt. The exchange closes when both sides have confirmed."),
              t(locale, "El ejemplar pasa a tu estantería y puede volver a viajar.", "Das Exemplar wandert in deinen Regal und kann weiterreisen.", "The copy moves to your shelf and can travel on."),
            ],
          },
          {
            kind: "p",
            text: t(
              locale,
              "Una entrega confirmada ya no se puede deshacer: si algo se tuerce antes, se cancela la solicitud y el ejemplar vuelve a estar disponible.",
              "Eine bestätigte Übergabe lässt sich nicht mehr rückgängig machen: Geht vorher etwas schief, wird die Anfrage storniert und das Exemplar ist wieder verfügbar.",
              "A confirmed handover cannot be undone: if something goes wrong before that, the request is cancelled and the copy becomes available again.",
            ),
          },
        ],
      },
      {
        id: "buscar",
        heading: t(locale, "Buscar y descubrir", "Suchen und entdecken", "Search and discover"),
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "El catálogo se filtra por género, idioma, etiqueta, ciudad y distancia. El estado de cada ejemplar se muestra en su tarjeta. Los filtros se combinan con la búsqueda por título o autoría.",
              "Der Katalog lässt sich nach Genre, Sprache, Tag, Stadt und Entfernung filtern. Der Zustand jedes Exemplars steht auf der Karte. Die Filter lassen sich mit der Suche nach Titel oder Autor:in kombinieren.",
              "The catalogue can be filtered by genre, language, tag, city and distance. Each copy's condition is shown on its card. The filters combine with the title or author search.",
            ),
          },
          {
            kind: "p",
            text: t(
              locale,
              "La distancia se elige con un control deslizante, en pasos de 10, 25, 50 y 100 km alrededor de tu ciudad. Sin límite, se ve todo el catálogo.",
              "Die Entfernung wählst du mit einem Schieberegler in Stufen von 10, 25, 50 und 100 km rund um deine Stadt. Ohne Begrenzung siehst du den ganzen Katalog.",
              "Distance is chosen with a slider, in steps of 10, 25, 50 and 100 km around your city. With no limit you see the whole catalogue.",
            ),
          },
          {
            kind: "p",
            text: t(
              locale,
              "Si una búsqueda no devuelve resultados, la página propone etiquetas, obras parecidas y filtros que puedes quitar para ampliarla.",
              "Findet eine Suche nichts, schlägt die Seite Tags, ähnliche Werke und Filter zum Entfernen vor, damit die Suche weiter wird.",
              "If a search returns nothing, the page suggests tags, similar works and filters you can remove to broaden it.",
            ),
          },
        ],
      },
      {
        id: "publicar",
        heading: t(locale, "Publicar un ejemplar", "Ein Exemplar einstellen", "Listing a copy"),
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Con el ISBN, el título, la autoría y el idioma se rellenan con los datos de la Biblioteca Nacional Alemana (DNB) o de Open Library. Si el libro no tiene ISBN, se escribe a mano.",
              "Mit der ISBN füllen sich Titel, Autor:in und Sprache aus den Daten der Deutschen Nationalbibliothek (DNB) oder von Open Library. Hat das Buch keine ISBN, trägst du alles von Hand ein.",
              "With the ISBN, title, author and language fill in from the German National Library (DNB) or Open Library. If the book has no ISBN, you type it yourself.",
            ),
          },
          {
            kind: "list",
            items: [
              t(locale, "Estado del ejemplar: como nuevo, muy buen estado, buen estado o con señales de uso.", "Zustand des Exemplars: wie neu, sehr gut, gut oder mit Gebrauchsspuren.", "Condition of the copy: like new, very good, good or with signs of use."),
              t(locale, "Ciudad: es lo que usa la búsqueda por distancia. Se puede ocultar la dirección exacta y mostrar solo la ciudad.", "Stadt: danach sucht die Entfernungssuche. Die genaue Adresse lässt sich ausblenden, sodass nur die Stadt erscheint.", "City: this is what the distance search uses. You can hide the exact address and show only the city."),
              t(locale, "Foto de la portada: es obligatoria. La sirve la propia plataforma, sin pasar por servicios externos.", "Ein Foto des Covers: verpflichtend. Es wird von der Plattform selbst ausgeliefert, ohne externe Dienste.", "A photo of the cover: required. It is served by the platform itself, without external services."),
              t(locale, "Notas: opcionales, para avisar de un desperfecto o de una edición concreta.", "Notizen: optional, etwa für einen Mangel oder eine bestimmte Ausgabe.", "Notes: optional, to mention a flaw or a particular edition."),
            ],
          },
          {
            kind: "p",
            text: t(
              locale,
              "Puedes pausar un ejemplar para que deje de aparecer en el catálogo, y retirarlo cuando ya no lo ofrezcas.",
              "Du kannst ein Exemplar pausieren, damit es im Katalog nicht mehr erscheint, und es zurückziehen, wenn du es nicht mehr anbietest.",
              "You can pause a copy so it stops appearing in the catalogue, and withdraw it once you no longer offer it.",
            ),
          },
        ],
      },
      {
        id: "mensajes",
        heading: t(locale, "Mensajes", "Nachrichten", "Messages"),
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Puedes escribir a quien te sigue de vuelta y a quien ya ha intercambiado un libro contigo. No hay mensajes de desconocidos.",
              "Du kannst allen schreiben, die dir zurückfolgen, und allen, mit denen du schon ein Buch getauscht hast. Nachrichten von Unbekannten gibt es nicht.",
              "You can message people who follow you back and people you have already exchanged a book with. There are no messages from strangers.",
            ),
          },
          {
            kind: "p",
            text: t(
              locale,
              "Las conversaciones se cifran en el navegador: el servidor guarda el texto cifrado y no acepta mensajes sin cifrar. Las claves viven en tus dispositivos, no en el servidor.",
              "Unterhaltungen werden im Browser verschlüsselt: der Server speichert nur den Geheimtext und nimmt keine unverschlüsselten Nachrichten an. Die Schlüssel liegen auf deinen Geräten, nicht auf dem Server.",
              "Conversations are encrypted in the browser: the server stores ciphertext and does not accept unencrypted messages. Keys live on your devices, not on the server.",
            ),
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
              "Puedes guardar una búsqueda y recibir un aviso cuando aparezca un ejemplar que encaje con esos filtros.",
              "Du kannst eine Suche speichern und einen Hinweis erhalten, wenn ein Exemplar erscheint, das zu diesen Filtern passt.",
              "You can save a search and get a notice when a copy matching those filters appears.",
            ),
          },
          {
            kind: "links",
            items: [
              {
                label: t(locale, "Búsquedas guardadas", "Gespeicherte Suchen", "Saved searches"),
                href: "/cuenta/busquedas",
                note: t(locale, "Están en tu cuenta, junto al menú de la persona.", "Sie liegen in deinem Konto, im Menü der Person.", "They live in your account, in the account menu."),
              },
            ],
          },
        ],
      },
      {
        id: "cuenta",
        heading: t(locale, "Tu cuenta", "Dein Konto", "Your account"),
        blocks: [
          {
            kind: "list",
            items: [
              t(locale, "Confirmar el correo es obligatorio para publicar, pedir y escribir.", "Die E-Mail-Bestätigung ist Pflicht, um einzustellen, anzufragen und zu schreiben.", "Confirming your email is required to list, request and write."),
              t(locale, "Los avisos por correo se pueden desactivar en la cuenta; los de seguridad no.", "E-Mail-Hinweise lassen sich im Konto abschalten; Sicherheitsmeldungen nicht.", "Email notifications can be turned off in your account; security notices cannot."),
              t(locale, "Puedes exportar todos tus datos en JSON y borrar la cuenta cuando quieras.", "Du kannst alle deine Daten als JSON exportieren und das Konto jederzeit löschen.", "You can export all your data as JSON and delete your account whenever you want."),
              t(locale, "La verificación en dos pasos es opcional y recomendable si publicas mucho.", "Die Zwei-Faktor-Authentifizierung ist freiwillig und empfehlenswert, wenn du viel einstellst.", "Two-factor authentication is optional and worth it if you list a lot."),
            ],
          },
          {
            kind: "p",
            text: t(
              locale,
              "Al borrar la cuenta, el perfil se anonimiza y desaparecen sesiones, avisos, listas y valoraciones. Las conversaciones directas se borran enteras; los mensajes de un intercambio se conservan con la autoría anonimizada porque forman parte del historial de la otra persona.",
              "Beim Löschen des Kontos wird das Profil anonymisiert; Sitzungen, Hinweise, Listen und Bewertungen verschwinden. Direkte Unterhaltungen werden vollständig gelöscht; Nachrichten eines Tauschs bleiben mit anonymer Autor:innenschaft erhalten, weil sie zur Geschichte der anderen Person gehören.",
              "When you delete your account the profile is anonymised and sessions, notifications, lists and reviews disappear. Direct conversations are deleted entirely; exchange messages are kept with an anonymised author because they are part of the other person's history.",
            ),
          },
        ],
      },
      {
        id: "boletin",
        heading: t(locale, "Boletín", "Newsletter", "Newsletter"),
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "El boletín resume novedades del catálogo y de la comunidad. Usa doble confirmación: solo se envía a direcciones que han abierto el enlace del correo de confirmación, y cada envío lleva un enlace de baja.",
              "Der Newsletter fasst Neuigkeiten aus Katalog und Gemeinschaft zusammen. Er nutzt Double-Opt-in: Er geht nur an Adressen, die den Link in der Bestätigungsmail geöffnet haben, und jede Ausgabe enthält einen Abmeldelink.",
              "The newsletter summarises catalogue and community news. It uses double opt-in: it is only sent to addresses that opened the link in the confirmation email, and every issue carries an unsubscribe link.",
            ),
          },
          {
            kind: "p",
            text: t(
              locale,
              "No hay seguimiento ni publicidad, y los correos son texto plano: sin píxeles ni enlaces de medición. La dirección solo se usa para enviarte el boletín; no se vende ni se cede para otros fines.",
              "Es gibt kein Tracking und keine Werbung, und die Mails sind reiner Text: ohne Zählpixel oder Messlinks. Die Adresse wird nur für den Newsletter verwendet; sie wird nicht verkauft und nicht für andere Zwecke weitergegeben.",
              "There is no tracking or advertising, and the emails are plain text: no pixels and no measurement links. The address is used only to send you the newsletter; it is not sold or handed over for other purposes.",
            ),
          },
          {
            kind: "links",
            items: [
              {
                label: t(locale, "Suscripción y baja", "Anmeldung und Abmeldung", "Subscribe and unsubscribe"),
                href: "/newsletter",
                note: t(locale, "Alta con confirmación por correo y baja en un clic.", "Anmeldung mit E-Mail-Bestätigung und Abmeldung mit einem Klick.", "Sign-up with email confirmation and one-click unsubscribe."),
              },
              {
                label: t(locale, "Privacidad", "Datenschutz", "Privacy"),
                href: "/datenschutz",
                note: t(locale, "Qué datos se tratan y durante cuánto tiempo.", "Welche Daten wie lange verarbeitet werden.", "Which data is processed and for how long."),
              },
            ],
          },
        ],
      },
      {
        id: "problemas",
        heading: t(locale, "Si algo no va", "Wenn etwas nicht klappt", "If something goes wrong"),
        blocks: [
          {
            kind: "terms",
            items: [
              {
                label: t(locale, "No llega el correo de confirmación", "Die Bestätigungsmail kommt nicht an", "The confirmation email does not arrive"),
                text: t(
                  locale,
                  "mira en la carpeta de correo no deseado y espera unos minutos: el envío depende de la cola, y el estado del servicio dice si va con retraso.",
                  "schau im Spam-Ordner nach und warte einige Minuten: der Versand hängt an der Warteschlange, und der Dienststatus zeigt, ob sie verzögert ist.",
                  "check the spam folder and wait a few minutes: delivery depends on the queue, and the service status shows whether it is delayed.",
                ),
              },
              {
                label: t(locale, "El enlace ha caducado", "Der Link ist abgelaufen", "The link has expired"),
                text: t(
                  locale,
                  "los enlaces de confirmación y de restablecimiento duran 24 horas y 1 hora. Pide uno nuevo desde la página que te lo envió.",
                  "Bestätigungs- und Zurücksetzen-Links gelten 24 Stunden bzw. 1 Stunde. Fordere auf der Seite, die ihn geschickt hat, einen neuen an.",
                  "confirmation and reset links last 24 hours and 1 hour. Request a new one from the page that sent it.",
                ),
              },
              {
                label: t(locale, "No puedo escribir a alguien", "Ich kann niemandem schreiben", "I cannot message someone"),
                text: t(
                  locale,
                  "solo se escribe a quien te sigue de vuelta o a quien ya ha intercambiado contigo. Si os habéis bloqueado, tampoco aparece.",
                  "schreiben kannst du nur denen, die dir zurückfolgen oder schon mit dir getauscht haben. Wer euch blockiert hat, erscheint ebenfalls nicht.",
                  "you can only message people who follow you back or who have already exchanged with you. If either of you has blocked the other, nothing appears.",
                ),
              },
              {
                label: t(locale, "Un dato de la ficha está mal", "Eine Angabe stimmt nicht", "A detail in the record is wrong"),
                text: t(
                  locale,
                  "abre la ficha de la obra y usa «Informar de un error en la ficha». Hace falta una cuenta lectora; el aviso llega al equipo de revisión y no cambia la ficha por sí solo.",
                  "öffne die Werkseite und nutze „Fehler in den Angaben melden“. Dafür ist ein Lesekonto nötig; die Meldung geht an die Prüfung und ändert die Angaben nicht automatisch.",
                  "open the work page and use “Report a metadata error”. A reader account is required; the report goes to the review team and does not change the record by itself.",
                ),
              },
              {
                label: t(locale, "Mi ejemplar no aparece en el catálogo", "Mein Exemplar erscheint nicht im Katalog", "My copy does not show in the catalogue"),
                text: t(
                  locale,
                  "puede estar pausado, reservado o entregado. Se cambia desde tu estantería.",
                  "es ist vielleicht pausiert, reserviert oder vergeben. Das änderst du in deinem Regal.",
                  "it may be paused, reserved or already given away. You change that from your shelf.",
                ),
              },
            ],
          },
          {
            kind: "links",
            items: [
              {
                label: t(locale, "Estado del servicio", "Dienststatus", "Service status"),
                href: "/status",
                note: t(locale, "Si la base de datos y el correo responden ahora mismo.", "Ob Datenbank und E-Mail gerade antworten.", "Whether the database and email are responding right now."),
              },
            ],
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
              "Las conversaciones van cifradas de extremo a extremo y el servidor no acepta mensajes sin cifrar. No hay analítica de terceros, ni fuentes externas, ni píxeles de seguimiento.",
              "Unterhaltungen sind Ende-zu-Ende verschlüsselt, und der Server nimmt keine unverschlüsselten Nachrichten an. Es gibt keine Analyse durch Dritte, keine externen Schriften und keine Zählpixel.",
              "Conversations are end-to-end encrypted and the server does not accept unencrypted messages. There is no third-party analytics, no external fonts and no tracking pixels.",
            ),
          },
          {
            kind: "links",
            items: [
              {
                label: t(locale, "Privacidad", "Datenschutz", "Privacy"),
                href: "/datenschutz",
                note: t(locale, "Qué datos se tratan, para qué y durante cuánto tiempo.", "Welche Daten wie lange und wofür verarbeitet werden.", "Which data is processed, what for and for how long."),
              },
            ],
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
              "Para dudas sobre el proyecto, usa el correo del responsable que aparece en el aviso legal.",
              "Für Fragen zum Projekt nutze die E-Mail der verantwortlichen Stelle im Impressum.",
              "For questions about the project, use the controller's email in the legal notice.",
            ),
          },
          {
            kind: "links",
            items: [
              {
                label: t(locale, "Aviso legal", "Impressum", "Legal notice"),
                href: "/aviso-legal",
                note: t(locale, "Responsable y datos de contacto.", "Verantwortliche Stelle und Kontaktdaten.", "Controller and contact details."),
              },
            ],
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
              "Las pruebas automáticas con axe forman parte de la integración continua y cubren portada, catálogo, ficha, ayuda, accesibilidad, novedades, estado, boletín y cuenta. Lo que ninguna herramienta demuestra sola —recorrido con teclado, lectores de pantalla, zoom al 200 % y contraste de estados— está en una lista de revisión manual que se actualiza en cada pasada.",
              "Automatische axe-Tests laufen in der CI und decken Startseite, Katalog, Werkseite, Hilfe, Barrierefreiheit, Neues, Status, Newsletter und Konto ab. Was kein Werkzeug allein belegt – Tastaturweg, Screenreader, Zoom auf 200 % und Kontrast von Zuständen –, steht in einer Liste zur manuellen Prüfung, die bei jedem Durchgang aktualisiert wird.",
              "Automated axe tests run in CI and cover the home page, catalogue, work page, help, accessibility, what's new, status, newsletter and account. What no tool can prove on its own — keyboard path, screen readers, 200 % zoom and state contrast — sits in a manual checklist that is updated on every pass.",
            ),
          },
        ],
      },
      {
        id: "que-hacemos",
        heading: t(locale, "Qué hacemos", "Was wir umsetzen", "What we implement"),
        blocks: [
          {
            kind: "list",
            items: [
              t(
                locale,
                "Enlace para saltar al contenido, estructura semántica y un solo `h1` por página.",
                "Sprunglink zum Inhalt, semantische Struktur und genau ein `h1` pro Seite.",
                "Skip link to the content, semantic structure and a single `h1` per page.",
              ),
              t(
                locale,
                "Foco visible, navegación completa con teclado y diálogos que se cierran con Escape.",
                "Sichtbarer Fokus, vollständige Tastaturbedienung und Dialoge, die sich mit Escape schließen.",
                "Visible focus, full keyboard navigation and dialogs that close with Escape.",
              ),
              t(
                locale,
                "Etiquetas visibles en los formularios, errores anunciados y contraste comprobado en los dos temas.",
                "Sichtbare Formularbeschriftungen, angekündigte Fehler und geprüfter Kontrast in beiden Themes.",
                "Visible form labels, announced errors and checked contrast in both themes.",
              ),
              t(
                locale,
                "Zoom sin pérdida de contenido, textos alternativos en las portadas y respeto a `prefers-reduced-motion`.",
                "Zoom ohne Inhaltsverlust, Alternativtexte für Cover und Rücksicht auf `prefers-reduced-motion`.",
                "Zoom without losing content, alternative text for covers and respect for `prefers-reduced-motion`.",
              ),
            ],
          },
        ],
      },
      {
        id: "limites",
        heading: t(locale, "Limitaciones conocidas", "Bekannte Grenzen", "Known limitations"),
        blocks: [
          {
            kind: "list",
            items: [
              t(
                locale,
                "La revisión manual con teclado, lectores de pantalla y personas usuarias reales sigue pendiente; las pruebas automáticas no detectan todas las barreras.",
                "Die manuelle Prüfung mit Tastatur, Screenreadern und echten Nutzer:innen steht noch aus; automatische Tests finden nicht alle Barrieren.",
                "Manual review with keyboard, screen readers and real users is still pending; automated tests do not catch every barrier.",
              ),
              t(
                locale,
                "Las portadas son fotos que sube la comunidad. Su texto alternativo es el título («Portada de …»), no una descripción de la imagen.",
                "Die Cover sind Fotos aus der Gemeinschaft. Ihr Alternativtext ist der Titel („Cover von …“), keine Beschreibung des Bildes.",
                "Covers are photos uploaded by the community. Their alternative text is the title (“Cover of …”), not a description of the image.",
              ),
              t(
                locale,
                "Una conversación cifrada solo se puede leer con la clave del dispositivo. Sin ella no hay texto que anunciar, tampoco con lector de pantalla.",
                "Eine verschlüsselte Unterhaltung lässt sich nur mit dem Geräteschlüssel lesen. Ohne ihn gibt es keinen Text anzukündigen, auch nicht für Screenreader.",
                "An encrypted conversation can only be read with the device key. Without it there is no text to announce, not even for a screen reader.",
              ),
            ],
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
          {
            kind: "links",
            items: [
              {
                label: t(locale, "Aviso legal", "Impressum", "Legal notice"),
                href: "/aviso-legal",
                note: t(locale, "Responsable y datos de contacto.", "Verantwortliche Stelle und Kontaktdaten.", "Controller and contact details."),
              },
            ],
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
        "Cambios recientes que afectan a cómo se usa o se comparte Wanderbibliothek. Cada entrada reúne lo acumulado desde la release mayor anterior.",
        "Neuere Änderungen, die die Nutzung oder das Teilen von Wanderbibliothek betreffen. Jeder Eintrag fasst zusammen, was seit dem vorigen größeren Release zusammengekommen ist.",
        "Recent changes that affect how Wanderbibliothek is used or shared. Each entry gathers what has accumulated since the previous major release.",
      ),
    ],
    sections: [
      {
        id: "1-3-10",
        heading: "1.3.10",
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Se elimina el límite diario para retirar ejemplares del catálogo: cada propietario puede retirar sus publicaciones sin tope de 20 al día, manteniendo la sesión, la comprobación de origen y la propiedad del ejemplar. Se actualiza además el plan técnico de federación con la revisión de seguridad y privacidad.",
              "Das Tageslimit für das Zurückziehen von Exemplaren aus dem Katalog entfällt: Jede Eigentümerin und jeder Eigentümer kann eigene Anzeigen ohne die Grenze von 20 pro Tag zurückziehen; Sitzung, Herkunftsprüfung und Eigentum am Exemplar bleiben erhalten. Außerdem wird der technische Föderationsplan mit der Sicherheits- und Datenschutzprüfung aktualisiert.",
              "The daily limit for withdrawing copies from the catalogue is removed: each owner can withdraw their listings without the 20-per-day cap while keeping session, origin checks and copy ownership. The technical federation plan is also updated with the security and privacy review.",
            ),
          },
        ],
      },
      {
        id: "1-3-9",
        heading: "1.3.9",
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Auditoría de seguridad y privacidad, sin cambios de protocolo:",
              "Sicherheits- und Datenschutzprüfung, ohne Protokolländerungen:",
              "Security and privacy audit, with no protocol changes:",
            ),
          },
          {
            kind: "list",
            items: [
              t(
                locale,
                "La lista de contraseñas prohibidas se amplía y normaliza tildes y puntuación exterior; la política de privacidad explica que los mensajes de intercambio conservan sus metadatos al borrar la cuenta.",
                "Die Liste verbotener Passwörter wird erweitert und normalisiert Akzente sowie äußere Satzzeichen; die Datenschutzerklärung erklärt, dass Nachrichten zu Tauschvorgängen beim Löschen des Kontos ihre Metadaten behalten.",
                "The forbidden-password list is expanded and normalises accents and outer punctuation; the privacy policy explains that exchange messages keep their metadata when an account is deleted.",
              ),
              t(
                locale,
                "Las pruebas y la integración continua revisan también el historial de git en busca de secretos; Turnstile queda documentado como requisito antes de abrir el registro público.",
                "Tests und kontinuierliche Integration prüfen auch die Git-Historie auf Geheimnisse; Turnstile ist als Voraussetzung dokumentiert, bevor die öffentliche Registrierung geöffnet wird.",
                "Tests and continuous integration also scan git history for secrets; Turnstile is documented as a requirement before opening public registration.",
              ),
              t(
                locale,
                "Una pre-clave libolm movida a otra conversación ya no inutiliza la sesión entrante después de consumir la clave de un solo uso.",
                "Ein in eine andere Unterhaltung verschobener libolm-Pre-Key macht die eingehende Sitzung nach dem Verbrauch des Einmalschlüssels nicht mehr unbrauchbar.",
                "A libolm pre-key moved to another conversation no longer breaks the inbound session after the one-time key has been consumed.",
              ),
            ],
          },
        ],
      },
      {
        id: "1-3-8",
        heading: "1.3.8",
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Corrección de las tarjetas sociales y documentación técnica al día: las URL canónicas sin prefijo (/projekt, /techdoc) comparten tarjeta en alemán aunque el rastreador pida otro idioma; /es y /en conservan la suya. La página técnica amplía funciones, API pública, transparencia, seguridad y pruebas.",
              "Korrektur der sozialen Karten und aktuelle technische Dokumentation: kanonische URLs ohne Präfix (/projekt, /techdoc) teilen eine deutsche Karte, auch wenn der Crawler eine andere Sprache anfordert; /es und /en behalten ihre Sprache. Die technische Seite erweitert Funktionen, öffentliche API, Transparenz, Sicherheit und Tests.",
              "Social card fix and up-to-date technical documentation: canonical unprefixed URLs (/projekt, /techdoc) share a German card even when the crawler asks for another language; /es and /en keep theirs. The technical page expands features, public API, transparency, security and tests.",
            ),
          },
        ],
      },
      {
        id: "1-3-7",
        heading: "1.3.7",
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Correcciones y endurecimiento del cifrado y del intercambio de mensajes, sin cambios de protocolo:",
              "Korrekturen und Härtung der Verschlüsselung und des Nachrichtenaustauschs, ohne Protokolländerungen:",
              "Corrections and hardening for encryption and message exchange, with no protocol changes:",
            ),
          },
          {
            kind: "list",
            items: [
              t(
                locale,
                "El texto descifrado en caché queda ligado a su remitente y dispositivo; reatribuir una fila desde el servidor ya no basta para cambiar el autor mostrado.",
                "Der zwischengespeicherte Klartext ist an Absender und Gerät gebunden; eine Zeile auf dem Server umzuschreiben reicht nicht mehr, um den angezeigten Autor zu ändern.",
                "Cached plaintext is bound to its sender and device; rewriting a row on the server is no longer enough to change the displayed author.",
              ),
              t(
                locale,
                "La interfaz v2 ya no depende de claves v1 para leer o escribir, pagina mensajes v2 antiguos y bloquea el envío cuando cambia la huella de seguridad hasta confirmarla.",
                "Die v2-Oberfläche hängt beim Lesen und Schreiben nicht mehr von v1-Schlüsseln ab, lädt ältere v2-Nachrichten nach und blockiert das Senden bei geändertem Sicherheitsfingerabdruck bis zur Bestätigung.",
                "The v2 interface no longer depends on v1 keys to read or write, paginates older v2 messages and blocks sending when the safety fingerprint changes until it is confirmed.",
              ),
              t(
                locale,
                "Los dispositivos nuevos usan vodozemac directamente, las pre-claves libolm vuelven a comprobar el directorio y los mensajes v1 antiguos siguen siendo legibles tras rotar una clave.",
                "Neue Geräte verwenden direkt vodozemac, libolm-Pre-Keys prüfen das Verzeichnis erneut und ältere v1-Nachrichten bleiben nach einer Schlüsselrotation lesbar.",
                "New devices use vodozemac directly, libolm pre-keys recheck the directory and older v1 messages remain readable after a key rotation.",
              ),
            ],
          },
        ],
      },
      {
        id: "1-3-6",
        heading: "1.3.6",
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Endurecimiento y pruebas tras la auditoría, sin cambios de protocolo:",
              "Härtung und Tests nach der Prüfung, ohne Protokolländerungen:",
              "Hardening and tests after the audit, with no protocol changes:",
            ),
          },
          {
            kind: "list",
            items: [
              t(
                locale,
                "Un guardado interrumpido del dispositivo no avanza el estado ni la marca de generación; una sesión restaurada después de cifrar continúa y rechaza el replay.",
                "Ein unterbrochenes Speichern des Geräts erhöht weder Zustand noch Generationsmarke; eine nach dem Verschlüsseln wiederhergestellte Sitzung läuft weiter und weist Replays zurück.",
                "An interrupted device save advances neither the state nor the generation marker; a session restored after encrypting continues and rejects replays.",
              ),
              t(
                locale,
                "En la migración se compara el id de sesión libolm con el importado; si no coincide, la sesión queda solo para recibir.",
                "Bei der Migration wird die libolm-Sitzungs-ID mit der importierten verglichen; stimmen sie nicht überein, bleibt die Sitzung nur zum Empfangen.",
                "During migration the libolm session id is compared with the imported one; if they differ, the session is receive-only.",
              ),
              t(
                locale,
                "Los hashes del WASM y del JS quedan fijados en el propio bundle además del manifiesto de integridad; la build falla si no coinciden.",
                "Die Hashes von WASM und JS sind zusätzlich zum Integritätsmanifest im Bundle fixiert; der Build schlägt fehl, wenn sie nicht übereinstimmen.",
                "The WASM and JS hashes are pinned in the bundle itself in addition to the integrity manifest; the build fails if they do not match.",
              ),
            ],
          },
        ],
      },
      {
        id: "1-3-5",
        heading: "1.3.5",
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Corrección de disponibilidad en mensajes de pre-clave: si el contenido de aplicación de un prekey no es válido, la OTK ya consumida no impide conservar la sesión. El wrapper devuelve la sesión aunque el plaintext no sea UTF-8 y el cliente la guarda antes de validar el sobre, de modo que los mensajes posteriores del mismo peer se pueden seguir leyendo.",
              "Verfügbarkeitskorrektur bei Pre-Key-Nachrichten: Ist der Anwendungsinhalt eines Prekeys ungültig, verhindert die bereits verbrauchte OTK nicht den Erhalt der Sitzung. Der Wrapper gibt die Sitzung auch bei nicht-UTF-8-Plaintext zurück, und der Client speichert sie vor der Validierung des Umschlags, sodass spätere Nachrichten desselben Peers weiterhin lesbar bleiben.",
              "Availability fix for pre-key messages: if a prekey's application payload is invalid, the already-consumed OTK no longer prevents keeping the session. The wrapper returns the session even for non-UTF-8 plaintext and the client stores it before validating the envelope, so later messages from the same peer remain readable.",
            ),
          },
        ],
      },
      {
        id: "1-3-4",
        heading: "1.3.4",
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Actualización de documentación: se refleja el estado real de la migración a vodozemac (backend, rollout activo, fallback legacy y auditoría externa pendiente), el hash reproducible del WASM, el SBOM de Rust y el procedimiento de despliegue. Sin cambios de protocolo ni de comportamiento.",
              "Dokumentationsaktualisierung: Der tatsächliche Stand der vodozemac-Migration (Backend, aktiver Rollout, Legacy-Fallback und ausstehende externe Prüfung), der reproduzierbare WASM-Hash, das Rust-SBOM und das Deployment-Verfahren werden wiedergegeben. Keine Änderungen am Protokoll oder Verhalten.",
              "Documentation update: reflects the actual state of the vodozemac migration (backend, active rollout, legacy fallback and pending external audit), the reproducible WASM hash, the Rust SBOM and the deployment procedure. No protocol or behaviour changes.",
            ),
          },
        ],
      },
      {
        id: "1-3-3",
        heading: "1.3.3",
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Corrección del fallback de descifrado tras la auditoría profunda:",
              "Korrektur des Entschlüsselungs-Fallbacks nach der eingehenden Prüfung:",
              "Decryption fallback fix after the in-depth audit:",
            ),
          },
          {
            kind: "list",
            items: [
              t(
                locale,
                "Un mensaje de una sesión libolm antigua ya no descarta una sesión vodozemac nueva: solo se retira una sesión importada que aún no ha demostrado que puede descifrar.",
                "Eine Nachricht einer alten libolm-Sitzung verwirft keine neue vodozemac-Sitzung mehr: Nur eine importierte Sitzung, die noch nicht entschlüsselt hat, wird entfernt.",
                "A message from an old libolm session no longer discards a new vodozemac session: only an imported session that has not yet proven it can decrypt is removed.",
              ),
              t(
                locale,
                "El artefacto WASM se publica con un hash reproducible y un SBOM de sus dependencias Rust; el hash de referencia se verifica en CI y en la release.",
                "Das WASM-Artefakt wird mit einem reproduzierbaren Hash und einem SBOM seiner Rust-Abhängigkeiten veröffentlicht; der Referenzhash wird in CI und bei der Release geprüft.",
                "The WASM artifact is published with a reproducible hash and an SBOM of its Rust dependencies; the reference hash is verified in CI and at release time.",
              ),
            ],
          },
        ],
      },
      {
        id: "1-3-2",
        heading: "1.3.2",
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Correcciones del cifrado vodozemac tras la auditoría del camino de descifrado y migración:",
              "Korrekturen der vodozemac-Verschlüsselung nach der Prüfung von Entschlüsselung und Migration:",
              "Fixes to vodozemac encryption after auditing decryption and migration:",
            ),
          },
          {
            kind: "list",
            items: [
              t(
                locale,
                "Si una sesión migrada no se puede abrir con vodozemac y se recupera con la copia libolm, se descarta la sesión vodozemac rota: el siguiente envío abre una sesión nueva y el otro extremo puede leer los mensajes.",
                "Kann eine migrierte Sitzung nicht mit vodozemac geöffnet werden und wird über die libolm-Kopie wiederhergestellt, wird die defekte vodozemac-Sitzung verworfen: Der nächste Versand öffnet eine neue Sitzung und die Gegenseite kann die Nachrichten lesen.",
                "If a migrated session cannot be opened with vodozemac and is recovered via the libolm copy, the broken vodozemac session is discarded: the next send opens a new session and the other side can read the messages.",
              ),
              t(
                locale,
                "La recuperación de identidad se persiste y sobrevive a una recarga, incluida la que se ofrece tras detectar un estado local restaurado; el formulario avisa de que la identidad y el número de seguridad cambian.",
                "Die Identitätswiederherstellung wird gespeichert und übersteht ein Neuladen, auch die nach einem erkannten wiederhergestellten lokalen Zustand; das Formular weist darauf hin, dass sich Identität und Sicherheitsnummer ändern.",
                "Identity recovery is persisted and survives a reload, including the one offered after detecting a restored local state; the form warns that the identity and safety number change.",
              ),
              t(
                locale,
                "Si la migración termina pero las claves de un solo uso quedan pendientes, el mensaje de éxito lo dice en vez de dar la migración por completa.",
                "Wenn die Migration endet, aber Einmal-Schlüssel ausstehen, sagt die Erfolgsmeldung dies, statt die Migration als vollständig darzustellen.",
                "If migration finishes but one-time keys are still pending, the success message says so instead of presenting the migration as complete.",
              ),
            ],
          },
        ],
      },
      {
        id: "1-3-1",
        heading: "1.3.1",
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "La migración de libolm a vodozemac queda activada por defecto. Sigue siendo una acción explícita en «Mi cuenta»: cada persona decide cuándo migrar este navegador.",
              "Die Migration von libolm auf vodozemac ist standardmäßig aktiviert. Sie bleibt eine ausdrückliche Aktion unter „Mein Konto“: Jede Person entscheidet, wann dieser Browser migriert wird.",
              "The migration from libolm to vodozemac is enabled by default. It remains an explicit action in “My account”: each person decides when to migrate this browser.",
            ),
          },
          {
            kind: "list",
            items: [
              t(
                locale,
                "La cohorte se incrusta al compilar la imagen; cambiarla en el entorno del contenedor no basta. Para apagarla hay que publicar una imagen nueva con el flag en «off».",
                "Die Kohorte wird beim Bauen des Images eingebettet; eine Änderung in der Container-Umgebung reicht nicht. Zum Abschalten muss ein neues Image mit dem Flag auf „off“ veröffentlicht werden.",
                "The cohort is baked in when the image is built; changing the container environment is not enough. Disabling it requires publishing a new image with the flag set to “off”.",
              ),
              t(
                locale,
                "El dispositivo migrado conserva identidad y sesiones; la recuperación interrumpida se reanuda y los avisos de migración persisten.",
                "Das migrierte Gerät behält Identität und Sitzungen; eine unterbrochene Wiederherstellung wird fortgesetzt und Migrationshinweise bleiben erhalten.",
                "The migrated device keeps its identity and sessions; an interrupted recovery resumes and migration notices persist.",
              ),
            ],
          },
        ],
      },
      {
        id: "1-3-0",
        heading: "1.3.0",
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "El cifrado de extremo a extremo incorpora un backend vodozemac y una migración explícita. La migración solo se ofrece si el operador activa la cohorte; por defecto este navegador sigue con libolm.",
              "Die Ende-zu-Ende-Verschlüsselung erhält ein vodozemac-Backend und eine ausdrückliche Migration. Sie wird nur angeboten, wenn der Betrieb die Kohorte aktiviert; standardmäßig bleibt dieser Browser bei libolm.",
              "End-to-end encryption gains a vodozemac backend and an explicit migration. It is only offered when the operator enables the cohort; by default this browser stays on libolm.",
            ),
          },
          {
            kind: "list",
            items: [
              t(
                locale,
                "El checkpoint de estado va firmado y el servidor rechaza uno manipulado; una restauración local antigua falla cerrada.",
                "Der Zustands-Checkpoint wird signiert und der Server weist manipulierte Werte zurück; eine ältere lokale Wiederherstellung schlägt geschlossen fehl.",
                "The state checkpoint is signed and the server rejects tampered values; an older local restore fails closed.",
              ),
              t(
                locale,
                "Las claves de un solo uso se reponen también en el camino vodozemac, con la operación pendiente persistida antes de publicar.",
                "Einmal-Schlüssel werden auch im vodozemac-Pfad erneuert; der ausstehende Vorgang wird vor dem Veröffentlichen gespeichert.",
                "One-time keys are replenished in the vodozemac path too, with the pending operation persisted before publishing.",
              ),
              t(
                locale,
                "La recuperación de identidad se reanuda si se cierra la pestaña y los avisos de migración ya no se pierden al recargar.",
                "Die Identitätswiederherstellung wird nach dem Schließen des Tabs fortgesetzt, und Migrationshinweise gehen beim Neuladen nicht mehr verloren.",
                "Identity recovery resumes after closing the tab, and migration notices are no longer lost on reload.",
              ),
              t(
                locale,
                "IndexedDB maneja los bloqueos entre pestañas y versiones, y el WASM de vodozemac se verifica contra su manifiesto de integridad antes de cargarse.",
                "IndexedDB behandelt Sperren zwischen Tabs und Versionen, und das vodozemac-WASM wird vor dem Laden gegen sein Integritätsmanifest geprüft.",
                "IndexedDB handles tab and version locking, and the vodozemac WASM is checked against its integrity manifest before loading.",
              ),
            ],
          },
        ],
      },
      {
        id: "1-2-4",
        heading: "1.2.4",
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Correcciones de seguridad, privacidad y experiencia desde 1.2.3:",
              "Korrekturen zu Sicherheit, Datenschutz und Bedienung seit 1.2.3:",
              "Security, privacy and usability fixes since 1.2.3:",
            ),
          },
          {
            kind: "list",
            items: [
              t(
                locale,
                "Seguridad: exportar los datos de la cuenta exige ahora la contraseña y, con 2FA, el código; el antiguo GET que descargaba todo con solo la sesión ya no existe.",
                "Sicherheit: Der Export der Kontodaten verlangt jetzt das Passwort und bei 2FA den Code; das alte GET, das mit bloßer Sitzung alles herunterlud, gibt es nicht mehr.",
                "Security: exporting account data now requires the password and, with 2FA, the code; the old GET that downloaded everything with only the session no longer exists.",
              ),
              t(
                locale,
                "Retirar un dispositivo de cifrado con más de uno activo exige contraseña y, con 2FA, el código; retirar el último sigue disponible para quien perdió el aparato.",
                "Das Entfernen eines Verschlüsselungsgeräts verlangt bei mehr als einem aktiven Gerät das Passwort und bei 2FA den Code; das letzte Gerät lässt sich weiterhin für verlorene Geräte entfernen.",
                "Removing an encryption device now requires the password and, with 2FA, the code when more than one device is active; removing the last one stays available for lost-device recovery.",
              ),
              t(
                locale,
                "Privacidad: el directorio muestra la actividad por mes y las obras en común solo con seguimiento mutuo; las notas de las listas solo se devuelven a su dueño.",
                "Datenschutz: Das Verzeichnis zeigt Aktivität nur nach Monaten und gemeinsame Werke nur bei gegenseitigem Folgen; Listenhinweise werden nur der Eigentümerin oder dem Eigentümer zurückgegeben.",
                "Privacy: the directory shows activity by month and shared works only with mutual follows; list notes are returned only to their owner.",
              ),
              t(
                locale,
                "Borrar la cuenta elimina también la suscripción al boletín, que además aparece en la exportación, y las claves HMAC fallan en producción si falta APP_ENCRYPTION_KEY.",
                "Das Löschen des Kontos entfernt auch das Newsletter-Abonnement, das nun auch im Export erscheint; HMAC-Schlüssel schlagen in der Produktion fehl, wenn APP_ENCRYPTION_KEY fehlt.",
                "Deleting the account also removes the newsletter subscription, which now appears in the export; HMAC keys fail in production when APP_ENCRYPTION_KEY is missing.",
              ),
              t(
                locale,
                "Experiencia: el scroll del catálogo conserva ciudad y estado; crear la primera lista la selecciona; los avisos ya no saltan al paginar; el contador de comentarios incluye respuestas; se limpia la suscripción push huérfana y se distinguen los fallos parciales al guardar el perfil.",
                "Bedienung: Das Scrollen im Katalog behält Stadt und Zustand; die erste erstellte Liste wird ausgewählt; Hinweise überspringen beim Nachladen nichts mehr; der Kommentarzähler schließt Antworten ein; ein verwaistes Push-Abo wird entfernt und Teilfehler beim Speichern des Profils werden unterschieden.",
                "Usability: catalogue scrolling keeps city and condition; creating the first list selects it; notifications no longer skip an item when loading more; the comment counter includes replies; orphan push subscriptions are cleaned up and partial profile-save failures are distinguished.",
              ),
              t(
                locale,
                "El boletín pasa del pie al menú de cuenta, y el lema y el estado de la comunidad comparten fila en el pie.",
                "Der Newsletter wechselt aus der Fußzeile in das Kontomenü, und Leitsatz und Gemeinschaftsstatus teilen sich eine Zeile in der Fußzeile.",
                "The newsletter moves from the footer to the account menu, and the tagline and community status share a row in the footer.",
              ),
            ],
          },
        ],
      },
      {
        id: "1-2-3",
        heading: "1.2.3",
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Correcciones de registro, sesión y subida de portadas desde 1.2.2:",
              "Korrekturen zu Protokollierung, Sitzung und Titelbild-Upload seit 1.2.2:",
              "Logging, session and cover-upload fixes since 1.2.2:",
            ),
          },
          {
            kind: "list",
            items: [
              t(
                locale,
                "En producción el registro de peticiones se acota a las lentas y a los errores; `LOG_REQUESTS=1` recupera el detalle completo para diagnosticar, sin que el tráfico alto llene el journal.",
                "In der Produktion werden nur langsame Anfragen und Fehler protokolliert; `LOG_REQUESTS=1` stellt die vollständigen Details zur Diagnose wieder her, ohne dass hoher Verkehr das Journal füllt.",
                "In production, request logging is limited to slow requests and errors; `LOG_REQUESTS=1` restores full detail for diagnosis without high traffic filling the journal.",
              ),
              t(
                locale,
                "La subida de portadas se lee por streaming: un cuerpo sin `content-length` fiable ya no se carga entero en memoria antes de rechazarlo.",
                "Der Titelbild-Upload wird gestreamt gelesen: Ein Body ohne verlässlichen `content-length` wird nicht mehr vollständig in den Speicher geladen, bevor er abgelehnt wird.",
                "Cover uploads are read as a stream: a body without a reliable `content-length` is no longer fully buffered in memory before being rejected.",
              ),
              t(
                locale,
                "La cookie de sesión dura hasta el tope absoluto de 30 días, así la renovación deslizante funciona también en el navegador; la inactividad de 14 días la sigue cortando la base.",
                "Das Sitzungs-Cookie gilt bis zur absoluten Obergrenze von 30 Tagen, sodass die gleitende Verlängerung auch im Browser funktioniert; 14 Tage Inaktivität beendet die Sitzung weiterhin in der Datenbank.",
                "The session cookie now lasts up to the 30-day absolute cap, so sliding renewal also works in the browser; 14 days of inactivity still ends the session in the database.",
              ),
            ],
          },
        ],
      },
      {
        id: "1-2-2",
        heading: "1.2.2",
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Endurecimiento del contenedor, sin cambios visibles en la interfaz:",
              "Härtung des Containers, ohne sichtbare Änderungen an der Oberfläche:",
              "Container hardening, with no visible interface changes:",
            ),
          },
          {
            kind: "list",
            items: [
              t(
                locale,
                "El sistema de ficheros del contenedor pasa a solo lectura: la aplicación solo escribe en el volumen de datos, en la caché de Next y en `/tmp`. Un fallo o una dependencia comprometida no puede modificar el código en ejecución.",
                "Das Dateisystem des Containers ist jetzt schreibgeschützt: Die Anwendung schreibt nur in das Datenvolume, den Next-Cache und `/tmp`. Ein Fehler oder eine kompromittierte Abhängigkeit kann den laufenden Code nicht verändern.",
                "The container filesystem is now read-only: the application only writes to the data volume, the Next cache and `/tmp`. A bug or a compromised dependency cannot modify the running code.",
              ),
              t(
                locale,
                "La carpeta de copias se monta en solo lectura para la aplicación: las copias las sigue generando el servicio de backup dedicado, que la monta en lectura-escritura.",
                "Der Sicherungsordner wird für die Anwendung schreibgeschützt eingebunden: Die Sicherungen erzeugt weiterhin der eigene Backup-Dienst, der ihn mit Schreibrechten einbindet.",
                "The backup folder is mounted read-only for the application: backups are still produced by the dedicated backup service, which mounts it read-write.",
              ),
              t(
                locale,
                "El contenedor tiene un límite de CPU (1,5 vCPU por defecto, configurable con `WANDERBIBLIOTHEK_CPUS`) además de los límites de memoria y procesos que ya tenía.",
                "Der Container hat jetzt ein CPU-Limit (standardmäßig 1,5 vCPU, konfigurierbar über `WANDERBIBLIOTHEK_CPUS`) zusätzlich zu den bestehenden Speicher- und Prozesslimits.",
                "The container now has a CPU limit (1.5 vCPU by default, configurable with `WANDERBIBLIOTHEK_CPUS`) in addition to the existing memory and process limits.",
              ),
            ],
          },
        ],
      },
      {
        id: "1-2-1",
        heading: "1.2.1",
        blocks: [
          {
            kind: "p",
            text: t(
              locale,
              "Correcciones de privacidad, seguridad y rendimiento desde 1.2.0:",
              "Korrekturen zu Datenschutz, Sicherheit und Leistung seit 1.2.0:",
              "Privacy, security and performance fixes since 1.2.0:",
            ),
          },
          {
            kind: "list",
            items: [
              t(
                locale,
                "Privacidad: el hilo directo respeta «solo yo» y «solo a quienes me siguen»; el bloqueo también reserva el perfil y la actividad; la ciudad oculta no se filtra por APIs ni cachés.",
                "Datenschutz: Der Direktchat respektiert «Nur ich» und «Nur für Personen, die mir folgen»; eine Blockierung verbirgt auch Profil und Aktivität; eine versteckte Stadt wird nicht über APIs oder Caches preisgegeben.",
                "Privacy: direct threads respect “only me” and “only people who follow me”; blocking also hides the profile and activity; a hidden city no longer leaks through APIs or caches.",
              ),
              t(
                locale,
                "Seguridad: la cookie de sesión `__Host-` se borra de verdad al salir o eliminar la cuenta; los comentarios pseudonimizan la IP; Turnstile ya no recibe la IP del lector.",
                "Sicherheit: Das Sitzungs-Cookie `__Host-` wird beim Abmelden oder Löschen des Kontos wirklich entfernt; Kommentare pseudonymisieren die IP; Turnstile erhält nicht mehr die IP der lesenden Person.",
                "Security: the `__Host-` session cookie is really removed on logout or account deletion; comments pseudonymise the IP; Turnstile no longer receives the reader's IP.",
              ),
              t(
                locale,
                "Mensajería: el historial cifrado se conserva un año por defecto (`MESSAGE_RETENTION_DAYS`; 0 = conservar siempre) y los sobres E2E se podan con sus mensajes.",
                "Nachrichten: Der verschlüsselte Verlauf wird standardmäßig ein Jahr aufbewahrt (`MESSAGE_RETENTION_DAYS`; 0 = immer behalten), und E2E-Umschläge werden mit ihren Nachrichten gelöscht.",
                "Messaging: encrypted history is kept for one year by default (`MESSAGE_RETENTION_DAYS`; 0 = keep forever), and E2E envelopes are pruned with their messages.",
              ),
              t(
                locale,
                "Rendimiento: menos consultas en intercambios, catálogo y directorio; nuevos índices (esquema v85); pruebas Merkle cacheadas; avisos bajo demanda; el diccionario completo ya no viaja al cliente; miniaturas optimizadas y WASM comprimido.",
                "Leistung: weniger Abfragen für Tausch, Katalog und Verzeichnis; neue Indizes (Schema v85); zwischengespeicherte Merkle-Nachweise; Hinweise auf Abruf; das vollständige Wörterbuch wird nicht mehr an den Client gesendet; optimierte Vorschaubilder und komprimiertes WASM.",
                "Performance: fewer queries for exchanges, catalogue and directory; new indexes (schema v85); cached Merkle proofs; on-demand notifications; the full dictionary no longer ships to the client; optimised thumbnails and compressed WASM.",
              ),
              t(
                locale,
                "Se corrige responder a un comentario de otra edición de la misma obra y la validación de `limit`/`offset` de la API pública.",
                "Das Antworten auf einen Kommentar einer anderen Ausgabe desselben Werks und die Validierung von `limit`/`offset` der öffentlichen API wurden korrigiert.",
                "Responding to a comment on another edition of the same work and the public API's `limit`/`offset` validation are fixed.",
              ),
            ],
          },
        ],
      },
      {
        id: "1-2-0",
        heading: "1.2.0",
        blocks: [
          {
            kind: "p",
            text: t(locale, "Lo más destacado desde 1.1.0:", "Das Wichtigste seit 1.1.0:", "Highlights since 1.1.0:"),
          },
          {
            kind: "list",
            items: [
              t(
                locale,
                "La mensajería cifrada de extremo a extremo funciona por dispositivo: puedes usar varios aparatos, comprobar su huella de seguridad y retirar los que ya no uses. Intercambios y mensajes directos van cifrados, y la bandeja privada de «Mensajes» permite cargar conversaciones anteriores.",
                "Die Ende-zu-Ende-Verschlüsselung arbeitet pro Gerät: Du kannst mehrere Geräte nutzen, ihren Sicherheits-Fingerabdruck prüfen und nicht mehr verwendete entfernen. Tausch und Direktnachrichten sind verschlüsselt, und der private Posteingang «Nachrichten» lädt auch ältere Unterhaltungen.",
                "End-to-end messaging works per device: you can use several devices, check their safety fingerprint and remove the ones you no longer use. Exchanges and direct messages are encrypted, and the private “Messages” inbox can load older conversations.",
              ),
              t(
                locale,
                "La cuenta es más segura: el cambio de correo se confirma desde el buzón nuevo, el segundo factor entrega códigos de recuperación y se exige 2FA para claves, dispositivos, exportación, cambio de contraseña y borrado.",
                "Das Konto ist sicherer: Eine neue E-Mail-Adresse wird aus dem neuen Postfach bestätigt, der zweite Faktor liefert Wiederherstellungscodes, und 2FA ist für Schlüssel, Geräte, Export, Passwortänderung und Löschung Pflicht.",
                "The account is safer: an email change is confirmed from the new mailbox, the second factor provides recovery codes, and 2FA is required for keys, devices, export, password change and deletion.",
              ),
              t(
                locale,
                "Los intercambios se separan en Activos, Historial y Archivados, con recuentos, estados vacíos y filtros etiquetados.",
                "Tausche sind in Aktiv, Verlauf und Archiviert getrennt, mit Zählern, leeren Zuständen und beschrifteten Filtern.",
                "Exchanges are split into Active, History and Archived, with counts, empty states and labelled filters.",
              ),
              t(
                locale,
                "Privacidad: la opción «Solo a quienes me siguen», la ciudad oculta ya no revela la distancia y los avisos a terceros no muestran la identidad de la otra persona.",
                "Datenschutz: die Option «Nur für Personen, die mir folgen», eine versteckte Stadt verrät die Entfernung nicht mehr, und Hinweise an Dritte zeigen nicht die Identität der anderen Person.",
                "Privacy: the “Only people who follow me” option, a hidden city no longer reveals distance, and notices to third parties do not show the other person's identity.",
              ),
              t(
                locale,
                "La búsqueda conserva alfabetos no latinos (CJK, árabe, cirílico y griego), y la administración puede corregir fichas y portadas ajenas.",
                "Die Suche erhält nicht-lateinische Schriftsysteme (CJK, Arabisch, Kyrillisch und Griechisch), und die Verwaltung kann fremde Einträge und Cover korrigieren.",
                "Search keeps non-Latin scripts (CJK, Arabic, Cyrillic and Greek), and admins can correct other people's records and covers.",
              ),
              t(
                locale,
                "Modo noche con paleta propia y contraste revisado, portadas con borde fino y llamadas a la acción coherentes en claro y oscuro.",
                "Nachtmodus mit eigener Palette und geprüftem Kontrast, Cover mit feinem Rand und stimmigen Call-to-Action-Flächen in Hell und Dunkel.",
                "Night mode with its own palette and reviewed contrast, covers with a fine border and coherent calls to action in light and dark.",
              ),
            ],
          },
          {
            kind: "p",
            text: t(locale, "Novedades de 1.2.0:", "Neu in 1.2.0:", "New in 1.2.0:"),
          },
          {
            kind: "list",
            items: [
              t(
                locale,
                "El catálogo se filtra por género, idioma, etiqueta, ciudad, estado y disponibilidad, con un control de distancia de 10, 25, 50 y 100 km. Cuando una búsqueda no encuentra nada, sugiere etiquetas, obras parecidas y filtros que ampliar.",
                "Der Katalog lässt sich nach Genre, Sprache, Tag, Stadt, Zustand und Verfügbarkeit filtern, mit einem Entfernungsregler für 10, 25, 50 und 100 km. Findet eine Suche nichts, schlägt er Tags, ähnliche Werke und Filter zum Erweitern vor.",
                "The catalogue can be filtered by genre, language, tag, city, condition and availability, with a distance control for 10, 25, 50 and 100 km. When a search finds nothing, it suggests tags, similar works and filters to broaden it.",
              ),
              t(
                locale,
                "Las cuentas lectoras pueden guardar búsquedas y recibir un aviso cuando aparezca un ejemplar que encaje, con un límite por cuenta.",
                "Lesekonten können Suchen speichern und einen Hinweis erhalten, wenn ein passendes Exemplar erscheint – mit einem Limit pro Konto.",
                "Reader accounts can save searches and get a notice when a matching copy appears, with a limit per account.",
              ),
              t(
                locale,
                "Las fichas muestran identificadores verificables (GND, Wikidata, ISBN…) y los datos de autoría con enlaces, y distinguen mejor entre obra y edición.",
                "Die Werkseiten zeigen prüfbare Identifikatoren (GND, Wikidata, ISBN …) und Autor:innen mit Links und unterscheiden klarer zwischen Werk und Ausgabe.",
                "Work pages show verifiable identifiers (GND, Wikidata, ISBN…) and author/contributor links, and distinguish more clearly between work and edition.",
              ),
              t(
                locale,
                "Cualquier cuenta lectora puede informar de un error en la ficha; la administración revisa el aviso y responde a quien lo envió.",
                "Jedes Lesekonto kann einen Fehler im Eintrag melden; die Verwaltung prüft die Meldung und antwortet der meldenden Person.",
                "Any reader account can report an error on a page; the admin team reviews the report and replies to the person who sent it.",
              ),
              t(
                locale,
                "Nuevo boletín con doble confirmación, baja en un clic mediante un enlace con token y sin seguimiento ni publicidad; no se escribe a direcciones sin confirmar.",
                "Neuer Newsletter mit Double-Opt-in, Abmeldung mit einem Klick über einen Token-Link, ohne Tracking oder Werbung; unbestätigte Adressen erhalten keine Mail.",
                "New newsletter with double opt-in, one-click unsubscribe through a token link, and no tracking or advertising; unconfirmed addresses are never mailed.",
              ),
              t(
                locale,
                "La API pública ofrece obras y detalle en solo lectura, exportación CSV/JSON paginada y OpenAPI, sin datos personales ni obras sin ejemplares.",
                "Die öffentliche API bietet Werke und Details schreibgeschützt, paginierten CSV/JSON-Export und OpenAPI – ohne personenbezogene Daten und ohne Werke ohne Exemplare.",
                "The public API offers read-only works and detail, paginated CSV/JSON export and OpenAPI, with no personal data and no works without copies.",
              ),
              t(
                locale,
                "Nueva declaración de accesibilidad, centro de ayuda y página de estado del servicio, con mejoras de teclado, foco y contraste.",
                "Neue Erklärung zur Barrierefreiheit, Hilfecenter und Dienststatus-Seite, mit Verbesserungen bei Tastatur, Fokus und Kontrast.",
                "New accessibility statement, help centre and service status page, with improvements to keyboard, focus and contrast.",
              ),
              t(
                locale,
                "Sugerencias deterministas de duplicados y etiquetas, con la confianza explicada y revisión humana: no se usa IA generativa ni se envían datos a terceros.",
                "Deterministische Vorschläge für Duplikate und Tags, mit erklärter Sicherheit und menschlicher Prüfung: keine generative KI und keine Daten an Dritte.",
                "Deterministic duplicate and tag suggestions, with explained confidence and human review: no generative AI and no data sent to third parties.",
              ),
              t(
                locale,
                "Las tarjetas sociales de los enlaces se generan por adelantado, con título y autoría limpios y disponibilidad más clara; anteponen «En circulación» al título, conservan la ciudad y la tarjeta del enlace canónico se queda en alemán.",
                "Die sozialen Karten der Links werden vorab erzeugt, mit sauberem Titel und Autor:in und klarerer Verfügbarkeit; sie stellen «Im Umlauf» voran, behalten die Stadt bei, und die Karte des kanonischen Links bleibt auf Deutsch.",
                "Social link cards are generated ahead of time, with clean titles and authorship and clearer availability; they prefix “In circulation”, keep the city, and the canonical link card stays in German.",
              ),
              t(
                locale,
                "Se retiran la exportación de citas RIS, BibTeX y CSL-JSON y el bloque «Cómo citar» de la ficha.",
                "Der Export von RIS-, BibTeX- und CSL-JSON-Zitaten und der Block «So zitieren» auf der Werkseite entfallen.",
                "The RIS, BibTeX and CSL-JSON citation export and the “How to cite” block are removed.",
              ),
            ],
          },
          {
            kind: "p",
            text: t(locale, "Páginas nuevas:", "Neue Seiten:", "New pages:"),
          },
          {
            kind: "links",
            items: [
              {
                label: t(locale, "Ayuda", "Hilfe", "Help"),
                href: "/hilfe",
                note: t(
                  locale,
                  "Cómo funciona un intercambio, qué hace falta para publicar y qué hacer si algo falla.",
                  "Wie ein Tausch abläuft, was zum Einstellen nötig ist und was bei Problemen hilft.",
                  "How an exchange works, what you need to list a copy and what to do when something fails.",
                ),
              },
              {
                label: t(locale, "Barrierefreiheit", "Barrierefreiheit", "Accessibility"),
                href: "/barrierefreiheit",
                note: t(
                  locale,
                  "Qué está cubierto, qué se revisa a mano y qué límites quedan.",
                  "Was abgedeckt ist, was manuell geprüft wird und welche Grenzen bleiben.",
                  "What is covered, what is reviewed by hand and which limits remain.",
                ),
              },
              {
                label: t(locale, "Estado del servicio", "Dienststatus", "Service status"),
                href: "/status",
                note: t(
                  locale,
                  "Si la base de datos y el envío de correo responden ahora mismo.",
                  "Ob Datenbank und E-Mail-Versand gerade antworten.",
                  "Whether the database and email delivery are responding right now.",
                ),
              },
            ],
          },
          {
            kind: "p",
            text: t(
              locale,
              "Estas mejoras se inspiran en el Handbuch IT in Bibliotheken y en la auditoría final del proyecto. El detalle completo está en el PR:",
              "Diese Verbesserungen orientieren sich am Handbuch IT in Bibliotheken und an der abschließenden Prüfung des Projekts. Alle Details stehen im PR:",
              "These improvements are inspired by the Handbuch IT in Bibliotheken and the project's final audit. Full details are in the PR:",
            ),
          },
          {
            kind: "links",
            items: [
              {
                label: t(locale, "PR #87 en GitHub", "PR #87 auf GitHub", "PR #87 on GitHub"),
                href: `${REPOSITORY}/pull/87`,
                note: t(
                  locale,
                  "Lista completa de mejoras y correcciones de esta versión.",
                  "Vollständige Liste der Verbesserungen und Korrekturen dieser Version.",
                  "Full list of improvements and fixes in this release.",
                ),
              },
              {
                label: "Handbuch IT in Bibliotheken",
                href: "https://it-in-bibliotheken.de/",
                note: t(
                  locale,
                  "Manual en el que se inspira esta versión (CC BY 4.0).",
                  "Handbuch, an dem sich diese Version orientiert (CC BY 4.0).",
                  "Handbook that inspired this release (CC BY 4.0).",
                ),
              },
            ],
          },
        ],
      },
    ],
  };
}
