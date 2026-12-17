import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { createPortal } from "react-dom";
import {
  EXPORT_AND_PUBLISH_COST_TOKENS,
  EXPORT_COST_TOKENS,
  TOKEN_PACKAGES,
  formatPrice,
  type TokenPackage,
} from "../../lib/pricing";
import "./landing.css";

function LogoMark() {
  return (
    <svg width="30" height="30" viewBox="0 0 32 32" fill="none" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="10" fill="#0f172a" />
      <path
        d="M7 16h3.2l1.7-5 3.1 10 2.6-7.2L19 16h6"
        stroke="#67e8f9"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M3 8.5 6.4 12 13 4.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const FAQ_ITEMS = [
  {
    question: "Os tokens expiram?",
    answer:
      "Não. Os tokens que compres ficam guardados na tua conta e não têm data de validade. Usas apenas o que precisares, quando quiseres.",
  },
  {
    question: "Tenho de pagar uma assinatura mensal?",
    answer:
      "Não. Não há mensalidade. Compras packs de tokens uma vez e usas o saldo para exportações e publicações conforme o custo de cada ação.",
  },
  {
    question: "Posso testar antes de comprar?",
    answer:
      "Sim. Tens 3 exportações grátis para testar o visualizador, a exportação e o fluxo antes de comprar tokens.",
  },
  {
    question: "Como publico no TikTok?",
    answer:
      "Liga a tua conta de TikTok no editor, exporta o vídeo e escolhe enviar como rascunho ou publicar diretamente, conforme a opção disponível no momento.",
  },
];

export function Landing() {
  const [activePackage, setActivePackage] = useState<TokenPackage | null>(null);
  const [openFaq, setOpenFaq] = useState(0);

  useEffect(() => {
    if (!activePackage) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setActivePackage(null);
    };

    document.addEventListener("keydown", handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [activePackage]);

  return (
    <div className="lp-root">
      <a className="lp-skip-link" href="#conteudo">
        Ir para o conteúdo
      </a>

      <header className="lp-nav">
        <div className="lp-nav__inner">
          <Link className="lp-brand" to="/" aria-label="Àudeo X — página inicial">
            <LogoMark />
            <span>Àudeo X</span>
          </Link>

          <nav className="lp-nav__links" aria-label="Navegação principal">
            <a href="#como-funciona">Como funciona</a>
            <a href="#recursos">Recursos</a>
            <a href="#precos">Preços</a>
            <a href="#faq">FAQ</a>
          </nav>

          <div className="lp-nav__actions">
            <Link className="lp-btn lp-btn--ghost" to="/editor">
              Entrar
            </Link>
            <Link className="lp-btn lp-btn--primary" to="/editor">
              Abrir Editor
            </Link>
          </div>
        </div>
      </header>

      <main id="conteudo">
        <section className="lp-hero">
          <div className="lp-container lp-hero__grid">
            <div className="lp-hero__copy">
              <p className="lp-eyebrow">Visualizador de Áudio Reativo</p>
              <h1>Transforma qualquer música em vídeos prontos para o TikTok.</h1>
              <p className="lp-hero__text">
                Carrega o áudio, ajusta o efeito e exporta em poucos cliques. Sem assinatura: compra
                tokens avulsos e usa quando quiseres.
              </p>

              <div className="lp-hero__actions">
                <Link className="lp-btn lp-btn--primary lp-btn--large" to="/editor">
                  Começar Grátis
                </Link>
                <a className="lp-btn lp-btn--ghost lp-btn--large" href="#precos">
                  Ver Pacotes de Tokens
                </a>
              </div>

              <p className="lp-hero__badge">3 exportações grátis para começar</p>
            </div>

            <div className="lp-preview" aria-hidden="true">
              <div className="lp-phone">
                <div className="lp-phone__screen">
                  <div className="lp-phone__bars">
                    {Array.from({ length: 28 }, (_, index) => (
                      <span
                        key={index}
                        className="lp-phone__bar"
                        style={{
                          height: `${28 + ((index * 37) % 62)}%`,
                          animationDelay: `${index * 0.055}s`,
                        }}
                      />
                    ))}
                  </div>

                  <div className="lp-phone__ui">
                    <div className="lp-phone__top">
                      <span className="lp-phone__handle">@audeo.x</span>
                      <span className="lp-phone__pill">TikTok-ready</span>
                    </div>
                    <div className="lp-phone__caption">
                      <span className="lp-phone__caption-title">Áudio reativo</span>
                      <span className="lp-phone__caption-sub">Exportação pronta para partilhar</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="como-funciona" className="lp-section">
          <div className="lp-container">
            <div className="lp-section__head">
              <p className="lp-eyebrow">Como funciona</p>
              <h2 className="lp-section__title">Do áudio ao TikTok em três passos.</h2>
              <p className="lp-section__subtitle">Sem curvas de aprendizagem e sem mensalidades.</p>
            </div>

            <div className="lp-steps">
              <article className="lp-step">
                <span className="lp-step__number">01</span>
                <h3>Carrega a Música</h3>
                <p>Seleciona um ficheiro de áudio ou vídeo e o visualizador reage em tempo real.</p>
              </article>

              <article className="lp-step">
                <span className="lp-step__number">02</span>
                <h3>Ajusta o Efeito</h3>
                <p>Escolhe estilos, cores e intensidade para o resultado ficar à tua maneira.</p>
              </article>

              <article className="lp-step">
                <span className="lp-step__number">03</span>
                <h3>Exporta e Publica</h3>
                <p>Exporta o vídeo e envia para o TikTok como rascunho ou diretamente, conforme a opção.</p>
              </article>
            </div>
          </div>
        </section>

        <section id="recursos" className="lp-section lp-section--muted">
          <div className="lp-container">
            <div className="lp-section__head">
              <p className="lp-eyebrow">Recursos</p>
              <h2 className="lp-section__title">Feito para criar rápido.</h2>
              <p className="lp-section__subtitle">
                Uma ferramenta focada em áudio, efeitos e publicação — sem complicação.
              </p>
            </div>

            <div className="lp-resources">
              <article className="lp-resource">
                <span className="lp-resource__icon">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
                    <path
                      d="M4 12h3l2-5 3 10 2-5h6"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
                <h3>Reatividade em tempo real</h3>
                <p>O visual acompanha o áudio enquanto ajustas o efeito, sem esperar por processamentos.</p>
              </article>

              <article className="lp-resource">
                <span className="lp-resource__icon">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
                    <path
                      d="M13 2 4.5 13.5H11l-1 8.5 8.5-11.5H12l1-8.5Z"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
                <h3>Exportação rápida</h3>
                <p>Fica um ficheiro pronto a partilhar, com o visual e o áudio alinhados.</p>
              </article>

              <article className="lp-resource">
                <span className="lp-resource__icon">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
                    <path
                      d="M4 12c0-3.3 3.6-6 8-6s8 2.7 8 6-3.6 6-8 6-8-2.7-8-6Z"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                    <path d="M4 12h3l1.5-3 2 6 1.5-4h5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
                <h3>Publicação direta para o TikTok</h3>
                <p>Envia o vídeo como rascunho ou publica diretamente depois de ligar a conta.</p>
              </article>

              <article className="lp-resource">
                <span className="lp-resource__icon">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
                    <path
                      d="M12 3v18M3 12h18"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                    <path
                      d="M12 3c2.5 0 4 1.8 4 4.5S14.5 12 12 12s-4-1.8-4-4.5S9.5 3 12 3Zm0 18c-2.5 0-4-1.8-4-4.5s1.5-4.5 4-4.5 4 1.8 4 4.5-1.5 4.5-4 4.5Z"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
                <h3>Sem mensalidade, com tokens avulsos</h3>
                <p>Compras o pack que precisas e usas o saldo quando quiseres, sem compromisso mensal.</p>
              </article>
            </div>
          </div>
        </section>

        <section id="precos" className="lp-section">
          <div className="lp-container">
            <div className="lp-section__head">
              <p className="lp-eyebrow">Preços</p>
              <h2 className="lp-section__title">Tokens avulsos, sem mensalidade.</h2>
              <p className="lp-section__subtitle">
                Sem mensalidades. Compra tokens avulsos uma vez e usa quando quiseres.
              </p>
            </div>

            <div className="lp-cost-note">
              <span>
                Exportação de vídeo: <strong>{EXPORT_COST_TOKENS} token</strong>
              </span>
              <span className="lp-cost-note__dot" aria-hidden="true">
                •
              </span>
              <span>
                Exportação + envio direto para TikTok:{" "}
                <strong>{EXPORT_AND_PUBLISH_COST_TOKENS} tokens</strong>
              </span>
            </div>

            <div className="lp-pricing__grid">
              {TOKEN_PACKAGES.map((pack) => (
                <article
                  key={pack.slug}
                  className={`lp-package${pack.popular ? " lp-package--popular" : ""}`}
                >
                  {pack.popular && <span className="lp-package__badge">Mais Popular</span>}

                  <h3>{pack.name}</h3>
                  <p className="lp-package__tokens">{pack.tokens} tokens</p>
                  <p className="lp-package__price">
                    {formatPrice(pack.priceCents, pack.currency)}
                  </p>

                  <ul className="lp-package__features">
                    <li>
                      <CheckIcon />
                      Exportações de vídeo
                    </li>
                    <li>
                      <CheckIcon />
                      Envio direto para o TikTok
                    </li>
                    <li>
                      <CheckIcon />
                      Saldo guardado na conta
                    </li>
                  </ul>

                  <button
                    type="button"
                    className={`lp-btn lp-btn--block ${
                      pack.popular ? "lp-btn--light" : "lp-btn--primary"
                    }`}
                    onClick={() => setActivePackage(pack)}
                  >
                    Comprar Pack
                  </button>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="faq" className="lp-section lp-section--muted">
          <div className="lp-container">
            <div className="lp-section__head">
              <p className="lp-eyebrow">FAQ</p>
              <h2 className="lp-section__title">Perguntas frequentes</h2>
            </div>

            <div className="lp-faq">
              {FAQ_ITEMS.map((item, index) => {
                const isOpen = openFaq === index;

                return (
                  <div key={item.question} className={`lp-faq__item${isOpen ? " is-open" : ""}`}>
                    <h3>
                      <button
                        type="button"
                        className="lp-faq__question"
                        id={`faq-question-${index}`}
                        aria-expanded={isOpen}
                        aria-controls={`faq-answer-${index}`}
                        onClick={() => setOpenFaq(isOpen ? -1 : index)}
                      >
                        <span>{item.question}</span>
                        <span className="lp-faq__icon" aria-hidden="true">
                          +
                        </span>
                      </button>
                    </h3>
                    <div
                      id={`faq-answer-${index}`}
                      className="lp-faq__answer"
                      role="region"
                      aria-labelledby={`faq-question-${index}`}
                      aria-hidden={!isOpen}
                    >
                      <div>
                        <p>{item.answer}</p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-container lp-footer__inner">
          <div className="lp-footer__brand">
            <Link className="lp-brand" to="/" aria-label="Àudeo X — página inicial">
              <LogoMark />
              <span>Àudeo X</span>
            </Link>
            <p>Visualizador de áudio reativo para vídeos prontos para o TikTok.</p>
          </div>

          <nav className="lp-footer__links" aria-label="Links de rodapé">
            <Link to="/termos">Termos</Link>
            <Link to="/privacidade">Privacidade</Link>
            <Link to="/editor">Abrir Editor</Link>
          </nav>
        </div>

        <div className="lp-container lp-footer__bottom">
          <span>© {new Date().getFullYear()} Àudeo X</span>
          <span>Feito para criadores.</span>
        </div>
      </footer>

      {activePackage
        ? createPortal(
            <div
              className="lp-modal__overlay"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) setActivePackage(null);
              }}
            >
              <div
                className="lp-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="lp-modal-title"
              >
                <button
                  type="button"
                  className="lp-modal__close"
                  onClick={() => setActivePackage(null)}
                  aria-label="Fechar"
                  autoFocus
                >
                  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" focusable="false">
                    <path
                      d="m4 4 10 10M14 4 4 14"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>

                <p className="lp-modal__eyebrow">Pagamentos em breve</p>
                <h2 id="lp-modal-title">Pagamentos em breve</h2>
                <p className="lp-modal__text">
                  Pagamentos em breve — os teus dados de pacote já estão preparados.
                </p>

                <div className="lp-modal__summary">
                  <span>{activePackage.name}</span>
                  <span>{activePackage.tokens} tokens</span>
                  <span>{formatPrice(activePackage.priceCents, activePackage.currency)}</span>
                </div>

                <p className="lp-modal__text">
                  Quando o checkout estiver disponível, vais poder comprar este pack sem perder a
                  seleção. Neste momento não processamos pagamentos.
                </p>

                <button
                  type="button"
                  className="lp-btn lp-btn--primary lp-btn--large lp-btn--block"
                  onClick={() => setActivePackage(null)}
                >
                  Entendi
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}