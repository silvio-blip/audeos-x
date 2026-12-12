import { ReactNode } from "react";
import { Link } from "react-router-dom";

interface LegalPageProps {
  title: string;
  updatedAt: string;
  crossLabel: string;
  crossTo: string;
  children: ReactNode;
}

export function LegalPage({ title, updatedAt, crossLabel, crossTo, children }: LegalPageProps) {
  return (
    <main className="legal-page">
      <div className="legal-shell">
        <div className="legal-top">
          <span className="legal-brand" aria-label="Àudeo X">
            ÀUDEO <b>X</b>
          </span>
          <Link to="/" className="legal-back morf-button">
            ← Voltar ao início
          </Link>
        </div>

        <header>
          <h1 className="legal-title">{title}</h1>
          <p className="legal-updated">Última atualização: {updatedAt}</p>
        </header>

        <article className="legal-card morf-card">{children}</article>

        <nav className="legal-cross" aria-label="Páginas legais">
          <Link to={crossTo}>{crossLabel}</Link>
          <Link to="/">Início</Link>
        </nav>
      </div>
    </main>
  );
}
