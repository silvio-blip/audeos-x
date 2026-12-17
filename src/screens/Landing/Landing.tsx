import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { createPortal } from "react-dom";
import {
  EXPORT_AND_PUBLISH_COST_TOKENS,
  EXPORT_COST_TOKENS,
  TOKEN_PACKAGES,
  formatPrice,
  type TokenPackage,
} from "../../lib/pricing";
import { HeroVideoCanvas } from "../../components/Landing/HeroVideoCanvas";
import { Pipeline3DScene, type PipelineStep } from "../../components/Landing/Pipeline3DScene";
import "./landing.css";

function CheckIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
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

function FeatureIcon({ name }: { name: "wave" | "export" | "tiktok" | "tokens" }) {
  const paths: Record<string, React.ReactNode> = {
    wave: (
      <>
        <path d="M4 12h3l2-5 3 10 2-5h6" />
      </>
    ),
    export: (
      <>
        <path d="M12 3v10m0 0 4-4m-4 4-4-4" />
        <path d="M4 17h16" />
      </>
    ),
    tiktok: (
      <>
        <path d="M14 8.5a4 4 0 1 1-3-3.9" />
        <path d="M14 3v6a4 4 0 1 1-3 3.9" />
        <path d="M11 12.5 14 9" />
      </>
    ),
    tokens: (
      <>
        <rect x="3" y="8" width="12" height="8" rx="2" />
        <path d="M6 8V6a3 3 0 0 1 3-3h4a3 3 0 0 1 3 3v2" />
        <path d="M3 12h12" />
      </>
    ),
  };

  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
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
  const [menuOpen, setMenuOpen] = useState(false);
  const [activePipelineStep, setActivePipelineStep] = useState<PipelineStep>(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLElement>(null);
  const heroInnerRef = useRef<HTMLDivElement>(null);
  const recursosRef = useRef<HTMLElement>(null);
  const recursosInnerRef = useRef<HTMLDivElement>(null);
  const precosRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const heroInner = heroInnerRef.current;
    if (!root || !heroInner) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let rafId = 0;

    const applyParallax = () => {
      rafId = 0;
      const vh = Math.max(window.innerHeight, 1);
      const scrollY = Math.min(Math.max(window.scrollY, 0), vh);
      const progress = scrollY / vh;
      const translateY = -scrollY * 0.25;
      const scale = 1 - progress * 0.04;
      const opacity = 1 - progress * 0.65;

      heroInner.style.transform = `translate3d(0, ${translateY.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
      heroInner.style.opacity = opacity.toFixed(3);
      root.style.setProperty("--lp-parallax", progress.toFixed(4));

      const recursos = recursosRef.current;
      const recursosInner = recursosInnerRef.current;
      const precos = precosRef.current;
      if (recursos && recursosInner && precos) {
        const recursosHeight = Math.max(recursos.offsetHeight, 1);
        const recursosTop = recursos.getBoundingClientRect().top;
        const precosTop = precos.getBoundingClientRect().top;
        const covered = Math.min(
          Math.max(recursosHeight - (precosTop - recursosTop), 0),
          recursosHeight,
        );
        const recProgress = covered / recursosHeight;
        const recTranslateY = -covered * 0.25;
        const recScale = 1 - recProgress * 0.04;
        const recOpacity = 1 - recProgress * 0.65;

        recursosInner.style.transform = `translate3d(0, ${recTranslateY.toFixed(2)}px, 0) scale(${recScale.toFixed(4)})`;
        recursosInner.style.opacity = recOpacity.toFixed(3);
      }
    };

    const onScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(applyParallax);
    };

    applyParallax();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });

    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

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
    <div className="lp-root" ref={rootRef}>
      <a className="lp-skip-link" href="#conteudo">
        Ir para o conteúdo
      </a>

      <header className="lp-topbar">
        <div className="lp-topbar__inner">
          <Link className="lp-logo" to="/">
            ÀUDEO<span>X</span>
          </Link>

          <nav className="lp-nav">
            <a href="#conteudo" onClick={() => setMenuOpen(false)}>
              Início
            </a>
            <a href="#como-funciona" onClick={() => setMenuOpen(false)}>
              Como funciona
            </a>
            <a href="#recursos" onClick={() => setMenuOpen(false)}>
              Recursos
            </a>
            <a href="#precos" onClick={() => setMenuOpen(false)}>
              Preço
            </a>
            <a href="#faq" onClick={() => setMenuOpen(false)}>
              FAQ
            </a>
          </nav>

          <div className="lp-topbar__actions">
            <Link className="lp-btn lp-btn--ghost" to="/editor">
              Entrar
            </Link>
          </div>

          <button
            type="button"
            className="lp-menu-toggle"
            onClick={() => setMenuOpen((value) => !value)}
          >
            {menuOpen ? "Fechar" : "Menu"}
          </button>
        </div>

        {menuOpen ? (
          <div className="lp-mobile-menu">
            <a href="#conteudo" onClick={() => setMenuOpen(false)}>
              Início
            </a>
            <a href="#como-funciona" onClick={() => setMenuOpen(false)}>
              Como funciona
            </a>
            <a href="#recursos" onClick={() => setMenuOpen(false)}>
              Recursos
            </a>
            <a href="#precos" onClick={() => setMenuOpen(false)}>
              Preço
            </a>
            <a href="#faq" onClick={() => setMenuOpen(false)}>
              FAQ
            </a>
            <div className="lp-mobile-menu__actions">
              <Link className="lp-btn lp-btn--ghost" to="/editor" onClick={() => setMenuOpen(false)}>
                Entrar
              </Link>
            </div>
          </div>
        ) : null}
      </header>

      <main id="conteudo">
        <section className="lp-hero" ref={heroRef}>
          <HeroVideoCanvas heroRef={heroRef} />
          <div className="lp-hero__scrim" aria-hidden="true" />

          <div className="lp-container lp-hero__inner" ref={heroInnerRef}>
            <div className="lp-hero__copy">
              <h1>Música vira vídeo para o TikTok.</h1>
              <p className="lp-hero__text">
                Junta a música, ajusta o visual reativo e publica no TikTok.
              </p>

              <div className="lp-hero__actions">
                <Link className="lp-btn lp-btn--primary lp-btn--lg" to="/editor">
                  Começar Grátis
                </Link>
                <a className="lp-btn lp-btn--ghost lp-btn--lg" href="#precos">
                  Ver Tokens
                </a>
              </div>

              <p className="lp-hero__note">3 exportações grátis para começar</p>
            </div>
          </div>
        </section>

        <div className="lp-content-layer">
          <section id="como-funciona" className="lp-section">
          <div className="lp-container">
            <div className="lp-section__head">
              <h2 className="lp-section__title">Do áudio ao TikTok em três passos.</h2>
              <p className="lp-section__subtitle">
                Sem curvas de aprendizagem e sem mensalidades.
              </p>
            </div>

            <Pipeline3DScene
              activeStep={activePipelineStep}
              onSelectStep={setActivePipelineStep}
            />

            <ol className="lp-steps" onMouseLeave={() => setActivePipelineStep(0)}>
              <li
                className={`lp-step${activePipelineStep === 1 ? " is-active" : ""}`}
                onMouseEnter={() => setActivePipelineStep(1)}
              >
                <button
                  type="button"
                  className="lp-step__trigger"
                  onClick={() => setActivePipelineStep((s) => (s === 1 ? 0 : 1))}
                >
                  <h3>Carrega a música</h3>
                </button>
              </li>
              <li
                className={`lp-step${activePipelineStep === 2 ? " is-active" : ""}`}
                onMouseEnter={() => setActivePipelineStep(2)}
              >
                <button
                  type="button"
                  className="lp-step__trigger"
                  onClick={() => setActivePipelineStep((s) => (s === 2 ? 0 : 2))}
                >
                  <h3>Ajusta o efeito</h3>
                </button>
              </li>
              <li
                className={`lp-step${activePipelineStep === 3 ? " is-active" : ""}`}
                onMouseEnter={() => setActivePipelineStep(3)}
              >
                <button
                  type="button"
                  className="lp-step__trigger"
                  onClick={() => setActivePipelineStep((s) => (s === 3 ? 0 : 3))}
                >
                  <h3>Exporta e publica</h3>
                </button>
              </li>
            </ol>
          </div>
        </section>

        <section id="recursos" className="lp-section lp-recursos" ref={recursosRef}>
          <div className="lp-container lp-recursos__inner" ref={recursosInnerRef}>
            <div className="lp-section__head">
              <h2 className="lp-section__title">Feito para criar rápido.</h2>
              <p className="lp-section__subtitle">
                Uma ferramenta focada em áudio, efeitos e publicação — sem complicação.
              </p>
            </div>

            <ul className="lp-features">
              <li className="lp-feature">
                <span className="lp-feature__icon">
                  <FeatureIcon name="wave" />
                </span>
                <div>
                  <h3>Reatividade em tempo real</h3>
                  <p>
                    O visual acompanha o áudio enquanto ajustas o efeito, sem esperar por
                    processamentos.
                  </p>
                </div>
              </li>
              <li className="lp-feature">
                <span className="lp-feature__icon">
                  <FeatureIcon name="export" />
                </span>
                <div>
                  <h3>Exportação rápida</h3>
                  <p>Fica um ficheiro pronto a partilhar, com o visual e o áudio alinhados.</p>
                </div>
              </li>
              <li className="lp-feature">
                <span className="lp-feature__icon">
                  <FeatureIcon name="tiktok" />
                </span>
                <div>
                  <h3>Publicação direta para o TikTok</h3>
                  <p>
                    Envia o vídeo como rascunho ou publica diretamente depois de ligar a conta.
                  </p>
                </div>
              </li>
              <li className="lp-feature">
                <span className="lp-feature__icon">
                  <FeatureIcon name="tokens" />
                </span>
                <div>
                  <h3>Sem mensalidade, com tokens avulsos</h3>
                  <p>
                    Compras o pack que precisas e usas o saldo quando quiseres, sem compromisso
                    mensal.
                  </p>
                </div>
              </li>
            </ul>
          </div>
        </section>

        <section id="precos" className="lp-section lp-precos" ref={precosRef}>
          <div className="lp-container">
            <div className="lp-section__head">
              <h2 className="lp-section__title">Tokens avulsos, sem mensalidade.</h2>
              <p className="lp-section__subtitle">
                Compra tokens avulsos uma vez e usa quando quiseres.
              </p>
            </div>

            <div className="lp-cost-note">
              <span>
                Exportação de vídeo: <strong>{EXPORT_COST_TOKENS} token</strong>
              </span>
              <span className="lp-cost-note__dot">•</span>
              <span>
                Exportação + envio direto para TikTok:{" "}
                <strong>{EXPORT_AND_PUBLISH_COST_TOKENS} tokens</strong>
              </span>
            </div>

            <div className="lp-packages">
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
                    className="lp-btn lp-btn--primary lp-btn--block"
                    onClick={() => setActivePackage(pack)}
                  >
                    Comprar Pack
                  </button>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="faq" className="lp-section">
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
                        onClick={() => setOpenFaq(isOpen ? -1 : index)}
                      >
                        <span>{item.question}</span>
                        <span className="lp-faq__icon">+</span>
                      </button>
                    </h3>
                    <div className="lp-faq__answer">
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

          <footer className="lp-footer">
            <div className="lp-container lp-footer__inner">
              <div className="lp-footer__brand">
                <Link className="lp-logo" to="/">
                  ÀUDEO<span>X</span>
                </Link>
                <p>Visualizador de áudio reativo para vídeos prontos para o TikTok.</p>
              </div>

              <nav className="lp-footer__links">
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
        </div>
      </main>

      {activePackage
        ? createPortal(
            <div
              className="lp-modal__overlay"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) setActivePackage(null);
              }}
            >
              <div className="lp-modal">
                <button
                  type="button"
                  className="lp-modal__close"
                  onClick={() => setActivePackage(null)}
                >
                  <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                    <path d="m4 4 10 10M14 4 4 14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                </button>

                <p className="lp-modal__eyebrow">Pagamentos em breve</p>
                <h2>Pagamentos em breve</h2>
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