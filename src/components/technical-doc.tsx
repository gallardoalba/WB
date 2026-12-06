import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { Locale } from "@/lib/i18n";
import { translate } from "@/lib/i18n";
import { localePath, pick } from "@/lib/locale";
import type { DocBlock, TechnicalDocument } from "@/lib/technical";
import { LocaleSwitcher } from "./locale-switcher";
import { SiteFooterNav } from "./site-footer-nav";
import { ThemeToggle } from "./theme-toggle";

/**
 * Pinta un texto con los fragmentos entre acentos graves como `código` y los
 * que van entre dobles asteriscos en negrita, igual que los escribiría un
 * README sin necesidad de un motor de Markdown.
 */
function Inline({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((part, index) => {
        if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
          return <code key={index}>{part.slice(1, -1)}</code>;
        }
        if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
          return <strong key={index}>{part.slice(2, -2)}</strong>;
        }
        return <span key={index}>{part}</span>;
      })}
    </>
  );
}

function Block({ block, locale }: { block: DocBlock; locale: Locale }) {
  if (block.kind === "p") {
    return (
      <p>
        <Inline text={block.text} />
      </p>
    );
  }
  if (block.kind === "list") {
    return (
      <ul>
        {block.items.map((item) => (
          <li key={item}>
            <Inline text={item} />
          </li>
        ))}
      </ul>
    );
  }
  if (block.kind === "terms") {
    return (
      <ul className="doc-terms">
        {block.items.map((item) => (
          <li key={item.label}>
            <strong>{item.label}</strong>{" "}
            <Inline text={item.text} />
          </li>
        ))}
      </ul>
    );
  }
  if (block.kind === "code") {
    return (
      <pre className="doc-code">
        <code>{block.lines.join("\n")}</code>
      </pre>
    );
  }
  if (block.kind === "table") {
    return (
      <div className="doc-table">
        <table>
          <thead>
            <tr>
              {block.head.map((cell) => (
                <th key={cell} scope="col">
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row) => (
              <tr key={row[0]}>
                {row.map((cell, index) => (
                  <td key={`${row[0]}-${index}`}>
                    <Inline text={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <ul className="doc-links">
      {block.items.map((item) => {
        const internal = item.href.startsWith("/");
        return (
          <li key={item.href}>
            <a
              href={internal ? localePath(locale, item.href) : item.href}
              {...(internal ? {} : { target: "_blank", rel: "noreferrer" })}
            >
              {item.label}
            </a>
            <span>{item.note}</span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Marco de la documentación técnica. Es pública y no necesita sesión: quien va
 * a desplegar o auditar la instancia tiene que poder leerla antes de entrar.
 */
export function TechnicalDoc({
  locale,
  document,
}: {
  locale: Locale;
  document: TechnicalDocument;
}) {
  const t = (text: string) => translate(locale, text);
  return (
    <main className="page-shell doc-shell" id="main-content" tabIndex={-1}>
      <a className="skip-link" href="#main-content">
        {t("Saltar al contenido")}
      </a>
      <div className="page-topbar">
        <Link className="back-link" href={localePath(locale, "/")}>
          <ArrowLeft size={16} /> {t("Inicio")}
        </Link>
        <div className="page-topbar-actions">
          <LocaleSwitcher locale={locale} />
          <ThemeToggle />
        </div>
      </div>

      <div className="doc-layout">
        <aside className="doc-aside">
          <nav className="doc-toc" aria-label={t("En esta página")}>
            <p className="doc-toc-title">{t("En esta página")}</p>
            <ol>
              {document.sections.map((section) => (
                <li key={section.id}>
                  <Link href={`#${section.id}`}>{section.heading}</Link>
                </li>
              ))}
            </ol>
          </nav>
        </aside>

        <article className="tech-doc">
          <h1>{document.title}</h1>
          <p className="doc-updated">
            {pick(locale, {
              es: "Última revisión",
              de: "Stand",
              en: "Last reviewed",
            })}
            : {document.updated}
          </p>

          {document.intro.map((paragraph) => (
            <p key={paragraph} className="doc-lead">
              <Inline text={paragraph} />
            </p>
          ))}

          {document.sections.map((section) => (
            <section key={section.id} id={section.id}>
              <h2>{section.heading}</h2>
              {section.blocks.map((block, index) => (
                <Block key={`${section.id}-${index}`} block={block} locale={locale} />
              ))}
            </section>
          ))}
        </article>
      </div>
      {/* Un documento largo también necesita una salida: sin esto, desde Ayuda
          solo se podía volver con el botón «Inicio». Sin sesión no se conoce el
          estado de la cuenta, así que el pie va sin la sección de la comunidad
          y solo con los enlaces informativos, los mismos que el resto. */}
      <footer className="page-footer doc-footer">
        <SiteFooterNav locale={locale} signedIn={false} />
      </footer>
    </main>
  );
}
