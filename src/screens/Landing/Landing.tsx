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

type IntroStep = "line" | "panel" | "reveal" | "stagger" | "done";

const INTRO_DURATION_MS = 4000;
const PHASE_1_MS = 1000;
const PHASE_2_MS = 1200;
const PHASE_3_MS = 1000;
const PHASE_4_MS = 800;

interface IntroOverlayProps {
  step: IntroStep;
  progress: number;
  staggerIndex: number;
  onSkip: () => void;
}

function IntroOverlay({ step, progress, staggerIndex, onSkip }: IntroOverlayProps) {
  const isLinePhase = step === "line";
  const isRevealPhase = step === "reveal" || step === "stagger";

  const lineWidth = isLinePhase ? Math.min((progress / 25) * 100, 100) : 100;
  const revealClip = step === "reveal"
    ? `circle(${Math.min((progress / 40) * 150, 150)}% at 50% 50%)`
    : step === "stagger" || step === "done"
    ? `circle(150% at 50% 50%)`
    : `circle(0% at 50% 50%)`;

  const showLinePhase = step === "line" || step === "panel";
  const showCircularPhase = step === "panel";

  return (
    <div
      className="lp-intro"
      role="status"
      aria-label="A carregar Audeo X"
      aria-busy={step !== "done"}
    >
      <svg style={{ position: "absolute", width: 0, height: 0 }} aria-hidden="true">
        <defs>
          <linearGradient id="lp-intro-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#2563eb" />
            <stop offset="100%" stopColor="#0ea5e9" />
          </linearGradient>
        </defs>
      </svg>

      <div className={`lp-intro__bg${isRevealPhase ? " lp-intro__bg--visible" : ""}`} style={{ clipPath: revealClip }} />

      {/* Minimal center content - no panel/card */}
      <div className="lp-intro__center" style={{ opacity: showLinePhase ? 1 : 0 }}>
        {/* Phase 1: Line & Brand */}
        <div className="lp-intro__line-wrap">
          <div className="lp-intro__line" style={{ width: `${lineWidth}%` }} />
          <div className="lp-intro__status">
            <span className="lp-intro__brand">ÀUDEO<span>X</span></span>
            <div className="lp-intro__bar" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}>
              <div className="lp-intro__bar-fill" style={{ width: `${lineWidth}%` }} />
            </div>
          </div>
        </div>
      </div>

      {/* Phase 2: Circular Progress (replaces panel) */}
      <div className="lp-intro__progress-wrap" style={{ opacity: showCircularPhase ? 1 : 0 }}>
        <svg className="lp-intro__ring" viewBox="0 0 140 140" role="img" aria-label={`Progresso ${Math.round(progress)}%`}>
          <circle
            className="lp-intro__ring-track"
            cx="70"
            cy="70"
            r="64"
            fill="none"
            strokeWidth="3"
          />
          <circle
            className="lp-intro__ring-fill"
            cx="70"
            cy="70"
            r="64"
            fill="none"
            strokeWidth="3"
            strokeDasharray="402.12"
            strokeDashoffset={402.12 * (1 - progress / 100)}
            strokeLinecap="round"
            style={{ transform: "rotate(-90deg)", transformOrigin: "70px 70px" }}
          />
        </svg>
        <div className="lp-intro__pct">{Math.round(progress)}%</div>
      </div>

      {/* Skip button */}
      <button
        type="button"
        className="lp-intro__skip"
        onClick={onSkip}
        aria-label="Pular introdução"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="10 17 17 12 10 7" />
          <line x1="17" y1="12" x2="21" y2="12" />
        </svg>
      </button>

      {/* Hero stagger proxy */}
      <div className="lp-intro__stagger-proxy" data-stagger={staggerIndex} aria-hidden="true" />
    </div>
  );
}

export function Landing() {
  const [activePackage, setActivePackage] = useState<TokenPackage | null>(null);
  const [openFaq, setOpenFaq] = useState<number>(0);
  const [navVisible, setNavVisible] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [activePipelineStep, setActivePipelineStep] = useState<PipelineStep>(0);
  const [introStep, setIntroStep] = useState<IntroStep>("line");
  const [introProgress, setIntroProgress] = useState(0);
  const [heroStaggerIndex, setHeroStaggerIndex] = useState(-1);
  const [skipIntro, setSkipIntro] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLElement>(null);
  const heroInnerRef = useRef<HTMLDivElement>(null);
  const recursosRef = useRef<HTMLElement>(null);
  const recursosInnerRef = useRef<HTMLDivElement>(null);
  const precosRef = useRef<HTMLElement>(null);

  const toggleFaq = (index: number) => {
    setOpenFaq((prev) => (prev === index ? -1 : index));
  };

  // Check for force intro via URL param (stable across renders)
  const forceIntro = typeof window !== "undefined" && new URLSearchParams(window.location.search).has("intro");

  // Intro sequence controller
  useEffect(() => {
    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReduced && !forceIntro) {
      setIntroStep("done");
      setIntroProgress(100);
      setHeroStaggerIndex(4);
      return;
    }

    // Lock scroll during intro
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    let rafId: number;
    let startTime = performance.now();
    let phaseStart = startTime;

    const stepOrder: IntroStep[] = ["line", "panel", "reveal", "stagger", "done"];
    let currentStepIndex = 0;

    const phaseDurations: Record<IntroStep, number> = {
      line: PHASE_1_MS,
      panel: PHASE_2_MS,
      reveal: PHASE_3_MS,
      stagger: PHASE_4_MS,
      done: 0,
    };

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const phaseElapsed = now - phaseStart;
      const currentStep = stepOrder[currentStepIndex];
      const phaseDuration = phaseDurations[currentStep];

      if (currentStep !== "done") {
        const phaseProgress = Math.min(phaseElapsed / phaseDuration, 1);
        const overallProgress = ((currentStepIndex + phaseProgress) / (stepOrder.length - 1)) * 100;
        setIntroProgress(overallProgress);

        if (phaseProgress >= 1 && currentStepIndex < stepOrder.length - 1) {
          currentStepIndex++;
          phaseStart = now;
          setIntroStep(stepOrder[currentStepIndex]);
        }
      }

      // Hero stagger during stagger phase
      if (currentStep === "stagger") {
        const staggerProgress = phaseElapsed / phaseDuration;
        const staggerIndex = Math.min(Math.floor(staggerProgress * 5), 4);
        setHeroStaggerIndex(staggerIndex);
      }

      if (elapsed < INTRO_DURATION_MS) {
        rafId = requestAnimationFrame(tick);
      } else {
        setIntroStep("done");
        setIntroProgress(100);
        setHeroStaggerIndex(4);
        document.body.style.overflow = prevOverflow;
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      document.body.style.overflow = prevOverflow;
    };
  }, [skipIntro]);

  // Apply hero stagger classes when intro completes
  useEffect(() => {
    if (introStep === "done" && heroRef.current) {
      heroRef.current.dataset.staggerReady = "true";
      // Trigger stagger with delays based on staggerIndex
      const delays = [0, 100, 200, 300, 400];
      const delay = delays[Math.min(heroStaggerIndex, 4)] || 0;
      heroRef.current.style.setProperty("--stagger-delay", `${delay}ms`);
    } else if (heroRef.current) {
      heroRef.current.dataset.staggerReady = "false";
    }
  }, [introStep, heroStaggerIndex]);

  // Smart Navbar: Hidden at initial hero screen, slides in on scroll down, slides up out of view on scroll up
  useEffect(() => {
    let lastScrollY = window.scrollY;
    let ticking = false;

    const handleScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        const currentScrollY = window.scrollY;
        // On initial screen/hero, navbar is never visible
        if (currentScrollY <= 80) {
          setNavVisible(false);
        } else if (currentScrollY > lastScrollY + 4) {
          // Scrolling down: navbar appears
          setNavVisible(true);
        } else if (currentScrollY < lastScrollY - 4) {
          // Scrolling up: navbar disappears sliding up
          setNavVisible(false);
        }
        lastScrollY = currentScrollY;
        ticking = false;
      });
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Smooth scroll reveal animations throughout page
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      document.querySelectorAll(".lp-reveal").forEach((el) => {
        el.classList.add("is-revealed");
      });
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-revealed");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08, rootMargin: "0px 0px -30px 0px" }
    );

    document.querySelectorAll(".lp-reveal").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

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

      {introStep !== "done" ? (
        <IntroOverlay
          step={introStep}
          progress={introProgress}
          staggerIndex={heroStaggerIndex}
          onSkip={() => setSkipIntro(true)}
        />
      ) : null}

      <header className={`lp-topbar${navVisible || menuOpen ? " is-visible" : ""}`}>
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

          <div className="lp-container lp-hero__inner" ref={heroInnerRef}>
            <div className="lp-hero__copy">
              <h1>Transforma som em vídeo.</h1>
              <p className="lp-hero__text">
                Visuais sonoros reativos prontos para o TikTok.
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
            <div className="lp-section__head lp-reveal">
              <h2 className="lp-section__title">Do áudio ao TikTok em três passos.</h2>
              <p className="lp-section__subtitle">
                Sem curvas de aprendizagem e sem mensalidades.
              </p>
            </div>

            <div className="lp-reveal lp-reveal--delay-1">
              <Pipeline3DScene
                activeStep={activePipelineStep}
                onSelectStep={setActivePipelineStep}
              />
            </div>

            <ol className="lp-steps lp-reveal lp-reveal--delay-2" onMouseLeave={() => setActivePipelineStep(0)}>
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
            <div className="lp-section__head lp-reveal">
              <h2 className="lp-section__title">Feito para criar rápido.</h2>
              <p className="lp-section__subtitle">
                Uma ferramenta focada em áudio, efeitos e publicação — sem complicação.
              </p>
            </div>

            <ul className="lp-features">
              <li className="lp-feature lp-reveal lp-reveal--delay-1">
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
              <li className="lp-feature lp-reveal lp-reveal--delay-2">
                <span className="lp-feature__icon">
                  <FeatureIcon name="export" />
                </span>
                <div>
                  <h3>Exportação rápida</h3>
                  <p>Fica um ficheiro pronto a partilhar, com o visual e o áudio alinhados.</p>
                </div>
              </li>
              <li className="lp-feature lp-reveal lp-reveal--delay-3">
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
              <li className="lp-feature lp-reveal lp-reveal--delay-4">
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
            <div className="lp-section__head lp-reveal">
              <h2 className="lp-section__title">Tokens avulsos, sem mensalidade.</h2>
              <p className="lp-section__subtitle">
                Compra tokens avulsos uma vez e usa quando quiseres.
              </p>
            </div>

            <div className="lp-cost-note lp-reveal lp-reveal--delay-1">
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
              {TOKEN_PACKAGES.map((pack, idx) => (
                <article
                  key={pack.slug}
                  className={`lp-package lp-reveal lp-reveal--delay-${(idx % 3) + 1}${pack.popular ? " lp-package--popular" : ""}`}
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
            <div className="lp-section__head lp-reveal">
              <p className="lp-eyebrow">FAQ</p>
              <h2 className="lp-section__title">Perguntas frequentes</h2>
              <p className="lp-section__subtitle">
                Tudo o que precisas de saber sobre tokens, exportações e a integração com o TikTok.
              </p>
            </div>

            <div className="lp-faq">
              {FAQ_ITEMS.map((item, index) => {
                const isOpen = openFaq === index;

                return (
                  <div
                    key={item.question}
                    className={`lp-faq__item${isOpen ? " is-open" : ""}`}
                  >
                    <h3>
                      <button
                        type="button"
                        className="lp-faq__question"
                        onClick={() => toggleFaq(index)}
                        aria-expanded={isOpen}
                      >
                        <span>{item.question}</span>
                        <span className="lp-faq__icon" aria-hidden="true">+</span>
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

        <footer className="lp-footer" id="rodape">
          <div className="lp-container">
            {/* Structured Banner */}
            <div className="lp-footer__banner lp-reveal">
              <div className="lp-footer__banner-content">
                <h3>Pronto para transformar o teu som em vídeo?</h3>
                <p>Experimenta com 3 exportações gratuitas. Sem cartão de crédito nem fidelização.</p>
              </div>
              <div className="lp-footer__banner-action">
                <Link className="lp-btn lp-btn--primary lp-btn--lg" to="/editor">
                  Abrir Editor Grátis
                </Link>
              </div>
            </div>

            {/* Organized 4-Column Grid */}
            <div className="lp-footer__grid lp-reveal">
              <div className="lp-footer__col lp-footer__col--brand">
                <Link className="lp-logo" to="/">
                  ÀUDEO<span>X</span>
                </Link>
                <p className="lp-footer__desc">
                  Motor de visualização de áudio reativo com renderização acelerada por GPU para TikTok e redes sociais.
                </p>
                <div className="lp-footer__badge">
                  <span className="lp-footer__badge-dot" />
                  Sistema Online · v1.0
                </div>
              </div>

              <div className="lp-footer__col">
                <h4 className="lp-footer__heading">Navegação</h4>
                <ul className="lp-footer__menu">
                  <li><a href="#conteudo">Início</a></li>
                  <li><a href="#como-funciona">Como funciona</a></li>
                  <li><a href="#recursos">Recursos</a></li>
                  <li><a href="#precos">Preços & Packs</a></li>
                  <li><a href="#faq">Perguntas Frequentes</a></li>
                </ul>
              </div>

              <div className="lp-footer__col">
                <h4 className="lp-footer__heading">Criadores</h4>
                <ul className="lp-footer__menu">
                  <li><Link to="/editor">Estúdio de Criação</Link></li>
                  <li><a href="#precos">Comprar Tokens</a></li>
                  <li><a href="#como-funciona">Fluxo de Exportação</a></li>
                  <li><Link to="/editor">Integração TikTok</Link></li>
                </ul>
              </div>

              <div className="lp-footer__col">
                <h4 className="lp-footer__heading">Informações</h4>
                <ul className="lp-footer__menu">
                  <li><Link to="/termos">Termos de Serviço</Link></li>
                  <li><Link to="/privacidade">Política de Privacidade</Link></li>
                  <li><a href="mailto:silviok5000@gmail.com">Suporte Técnico</a></li>
                  <li><span className="lp-footer__subinfo">WebCodecs & Canvas 2D</span></li>
                </ul>
              </div>
            </div>

            {/* Bottom Bar */}
            <div className="lp-footer__bottom">
              <div className="lp-footer__copy">
                <span>© {new Date().getFullYear()} Àudeo X. Todos os direitos reservados.</span>
                <span className="lp-footer__sep">•</span>
                <span>Feito para músicos, DJs e produtores de conteúdo.</span>
              </div>
              <button
                type="button"
                className="lp-footer__back-top"
                onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
              >
                Voltar ao topo ↑
              </button>
            </div>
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