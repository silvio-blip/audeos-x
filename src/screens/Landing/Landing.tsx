import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { createPortal } from "react-dom";
import {
  TOKEN_PACKAGES,
  formatPrice,
  type TokenPackage,
} from "../../lib/pricing";
import { HeroVideoCanvas } from "../../components/Landing/HeroVideoCanvas";
import { GooeyNav, type GooeyNavItem } from "../../components/Landing/GooeyNav";
import { IntroSequence } from "../../components/Landing/IntroSequence";
import { LaserFlow } from "../../components/Landing/LaserFlow";
import { PixelCard } from "../../components/Landing/PixelCard";
import { Pipeline3DScene, type PipelineStep } from "../../components/Landing/Pipeline3DScene";
import { ScrollFloat } from "../../components/Landing/ScrollFloat";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { LandingAudioEngine } from "../../lib/introAudio";
import "./landing.css";

gsap.registerPlugin(ScrollTrigger);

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

const NAV_ITEMS: GooeyNavItem[] = [
  { label: "Início", href: "#conteudo" },
  { label: "Como funciona", href: "#como-funciona" },
  { label: "Recursos", href: "#recursos" },
  { label: "Preço", href: "#precos" },
  { label: "FAQ", href: "#faq" },
];

export function Landing() {
  const [activePackage, setActivePackage] = useState<TokenPackage | null>(null);
  const [openFaq, setOpenFaq] = useState<number>(0);
  const [navVisible, setNavVisible] = useState(false);
  const [activeNavIndex, setActiveNavIndex] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [activePipelineStep, setActivePipelineStep] = useState<PipelineStep>(0);
  const navLockUntilRef = useRef(0);
  const [showIntro, setShowIntro] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    const force = new URLSearchParams(window.location.search).has("intro");
    if (force) return true;
    return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });
  const rootRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLElement>(null);
  const heroInnerRef = useRef<HTMLDivElement>(null);
  const recursosRef = useRef<HTMLElement>(null);
  const recursosInnerRef = useRef<HTMLDivElement>(null);
  const precosRef = useRef<HTMLElement>(null);
  const lowerStageRef = useRef<HTMLDivElement>(null);
  const packagesGridRef = useRef<HTMLDivElement>(null);
  const [pricingLaserActive, setPricingLaserActive] = useState(false);

  const audioEngineRef = useRef<LandingAudioEngine | null>(null);
  if (!audioEngineRef.current) {
    audioEngineRef.current = new LandingAudioEngine();
  }

  const toggleFaq = (index: number) => {
    setOpenFaq((prev) => (prev === index ? -1 : index));
  };

  useEffect(() => {
    const engine = audioEngineRef.current;
    engine?.start();
    return () => {
      engine?.dispose();
    };
  }, []);

  useEffect(() => {
    const stageEl = lowerStageRef.current;
    if (!stageEl) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setPricingLaserActive(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        const isVisible = entries.some((entry) => entry.isIntersecting);
        setPricingLaserActive(isVisible);
      },
      { rootMargin: "80px 0px 80px 0px", threshold: 0 }
    );
    obs.observe(stageEl);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!showIntro) {
      if (heroRef.current) heroRef.current.dataset.staggerReady = "true";
      const id = window.requestAnimationFrame(() => ScrollTrigger.refresh());
      return () => window.cancelAnimationFrame(id);
    }
    if (heroRef.current) heroRef.current.dataset.staggerReady = "false";
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [showIntro]);

  const navProgrammaticRef = useRef<{
    active: boolean;
    arrived: boolean;
    targetId: string;
    lastMoveAt: number;
    startedAt: number;
    hovering: boolean;
    hideTimer: number | null;
    settleTimer: number | null;
  }>({
    active: false,
    arrived: false,
    targetId: "",
    lastMoveAt: 0,
    startedAt: 0,
    hovering: false,
    hideTimer: null,
    settleTimer: null,
  });

  const clearNavTimers = () => {
    const state = navProgrammaticRef.current;
    if (state.hideTimer !== null) {
      window.clearTimeout(state.hideTimer);
      state.hideTimer = null;
    }
    if (state.settleTimer !== null) {
      window.clearTimeout(state.settleTimer);
      state.settleTimer = null;
    }
  };

  const scheduleProgrammaticHide = (delayMs = 2500) => {
    const state = navProgrammaticRef.current;
    if (state.hideTimer !== null) window.clearTimeout(state.hideTimer);
    state.arrived = true;
    state.hideTimer = window.setTimeout(() => {
      state.hideTimer = null;
      if (state.hovering) return;
      state.active = false;
      state.arrived = false;
      setNavVisible(false);
    }, delayMs);
  };

  // Smart Navbar: Hidden on Hero and when scrolling down; slides into view when scrolling up.
  // When clicking a nav button, stays visible until the destination section appears + 2.5s delay.
  useEffect(() => {
    let lastScrollY = window.scrollY;
    let ticking = false;

    const handleScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        const currentScrollY = window.scrollY;
        const prog = navProgrammaticRef.current;

        if (prog.active) {
          prog.lastMoveAt = performance.now();
          lastScrollY = currentScrollY;
          if (!prog.arrived) {
            if (prog.settleTimer !== null) window.clearTimeout(prog.settleTimer);
            prog.settleTimer = window.setTimeout(() => {
              prog.settleTimer = null;
              if (prog.active && !prog.arrived) {
                scheduleProgrammaticHide(2500);
              }
            }, 180);
          }
          ticking = false;
          return;
        }

        if (currentScrollY <= 80) {
          setNavVisible(false);
          lastScrollY = currentScrollY;
        } else if (currentScrollY > lastScrollY + 4) {
          // Scroll para baixo: barra desaparece
          setNavVisible(false);
          lastScrollY = currentScrollY;
        } else if (currentScrollY < lastScrollY - 4) {
          // Scroll para cima: barra aparece
          setNavVisible(true);
          lastScrollY = currentScrollY;
        }
        ticking = false;
      });
    };

    const cancelOnManualInput = () => {
      const prog = navProgrammaticRef.current;
      if (!prog.active) return;
      // Only cancel programmatic hold once arrival wait has started or user scrolls manually
      if (prog.arrived || performance.now() - prog.startedAt > 180) {
        clearNavTimers();
        prog.active = false;
        prog.arrived = false;
      }
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("wheel", cancelOnManualInput, { passive: true });
    window.addEventListener("touchstart", cancelOnManualInput, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      window.removeEventListener("wheel", cancelOnManualInput);
      window.removeEventListener("touchstart", cancelOnManualInput);
      clearNavTimers();
    };
  }, []);

  // Sincroniza a secção ativa da GooeyNav com a posição atual de scroll
  useEffect(() => {
    const ids = ["como-funciona", "recursos", "precos", "faq"] as const;
    let rafId = 0;

    const syncActiveNav = () => {
      rafId = 0;
      const prog = navProgrammaticRef.current;
      if (prog.active && !prog.arrived) return;
      if (performance.now() < navLockUntilRef.current) return;
      const vh = Math.max(window.innerHeight, 1);
      const scrollY = window.scrollY;
      if (scrollY < vh * 0.55) {
        setActiveNavIndex((prev) => (prev === 0 ? prev : 0));
        return;
      }
      if (scrollY + vh >= document.documentElement.scrollHeight - 40) {
        setActiveNavIndex((prev) => (prev === 4 ? prev : 4));
        return;
      }
      let matched = 0;
      const probeY = vh * 0.42;
      for (let i = 0; i < ids.length; i++) {
        const el = document.getElementById(ids[i]);
        if (el && el.getBoundingClientRect().top <= probeY) {
          matched = i + 1;
        }
      }
      setActiveNavIndex((prev) => (prev === matched ? prev : matched));
    };

    const onScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(syncActiveNav);
    };

    syncActiveNav();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  const handleNavChange = (index: number, item?: GooeyNavItem) => {
    navLockUntilRef.current = performance.now() + 950;
    setActiveNavIndex(index);
    setMenuOpen(false);
    setNavVisible(true);

    clearNavTimers();
    const prog = navProgrammaticRef.current;
    prog.active = true;
    prog.arrived = false;
    prog.targetId = (item?.href ?? "").replace(/^#/, "");
    prog.startedAt = performance.now();
    prog.lastMoveAt = prog.startedAt;

    // Se a página já estiver na secção ou não houver scroll longo, inicia a contagem após um breve momento
    prog.settleTimer = window.setTimeout(() => {
      prog.settleTimer = null;
      if (prog.active && !prog.arrived) {
        scheduleProgrammaticHide(2500);
      }
    }, 650);
  };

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

    let prevHeroKey = "";
    let prevRecKey = "";

    const applyParallax = () => {
      rafId = 0;
      const vh = Math.max(window.innerHeight, 1);
      const rawScrollY = Math.max(window.scrollY, 0);
      const scrollY = Math.min(rawScrollY, vh);
      const progress = scrollY / vh;
      const heroKey = progress >= 1 ? "done" : scrollY.toFixed(1);
      if (heroKey !== prevHeroKey) {
        prevHeroKey = heroKey;
        const translateY = -scrollY * 0.25;
        const scale = 1 - progress * 0.04;
        const opacity = 1 - progress * 0.65;
        heroInner.style.transform = `translate3d(0, ${translateY.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
        heroInner.style.opacity = opacity.toFixed(3);
        root.style.setProperty("--lp-parallax", progress.toFixed(4));
      }

      const recursos = recursosRef.current;
      const recursosInner = recursosInnerRef.current;
      const precos = precosRef.current;
      if (recursos && recursosInner && precos) {
        if (rawScrollY < vh * 3.5) {
          const recursosHeight = Math.max(recursos.offsetHeight, 1);
          const recursosTop = recursos.getBoundingClientRect().top;
          const precosTop = precos.getBoundingClientRect().top;
          const covered = Math.min(
            Math.max(recursosHeight - (precosTop - recursosTop), 0),
            recursosHeight,
          );
          const recProgress = covered / recursosHeight;
          const recKey = recProgress >= 1 ? "done" : recProgress <= 0 ? "top" : covered.toFixed(1);
          if (recKey !== prevRecKey) {
            prevRecKey = recKey;
            const recTranslateY = -covered * 0.25;
            const recScale = 1 - recProgress * 0.04;
            const recOpacity = 1 - recProgress * 0.65;
            recursosInner.style.transform = `translate3d(0, ${recTranslateY.toFixed(2)}px, 0) scale(${recScale.toFixed(4)})`;
            recursosInner.style.opacity = recOpacity.toFixed(3);
          }
        }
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

      {showIntro && audioEngineRef.current ? (
        <IntroSequence
          audioEngine={audioEngineRef.current}
          onComplete={() => setShowIntro(false)}
        />
      ) : null}

      <header
        className={`lp-topbar${navVisible || menuOpen ? " is-visible" : ""}`}
        onMouseEnter={() => {
          navProgrammaticRef.current.hovering = true;
        }}
        onMouseLeave={() => {
          const prog = navProgrammaticRef.current;
          prog.hovering = false;
          if (prog.active && prog.arrived && prog.hideTimer === null) {
            scheduleProgrammaticHide(1500);
          }
        }}
      >
        <div className="lp-topbar__inner">
          <Link className="lp-logo" to="/">
            ÁUDEO<span>X</span>
          </Link>

          <GooeyNav
            items={NAV_ITEMS}
            activeIndex={activeNavIndex}
            onChange={handleNavChange}
            theme="light"
            color="#2563eb"
            activeTextColor="#ffffff"
            colors={["#38bdf8", "#2563eb", "#3847ff", "#7dd3fc"]}
            size="md"
            frame
            particleCount={15}
            spread={52}
            animationTime={600}
            timeVariance={280}
            gooeyness={0.55}
            wobble={0.5}
            hoverEffect
            className="lp-gooey-nav"
          />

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
            {NAV_ITEMS.map((item, idx) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => handleNavChange(idx, item)}
              >
                {item.label}
              </a>
            ))}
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
            <div className="lp-section__head">
              <ScrollFloat
                as="h2"
                containerClassName="lp-scroll-float lp-section__title"
                animationDuration={1}
                ease="back.inOut(2)"
                scrollStart="center bottom+=50%"
                scrollEnd="bottom bottom-=40%"
                stagger={0.03}
              >
                Do áudio ao TikTok em três passos.
              </ScrollFloat>
              <p className="lp-section__subtitle lp-reveal">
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
                  <ScrollFloat
                    as="h3"
                    containerClassName="lp-scroll-float"
                    animationDuration={0.9}
                    ease="back.inOut(2)"
                    scrollStart="center bottom+=50%"
                    scrollEnd="bottom bottom-=32%"
                    stagger={0.02}
                    distance={90}
                    stretch={1.8}
                  >
                    Carrega a música
                  </ScrollFloat>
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
                  <ScrollFloat
                    as="h3"
                    containerClassName="lp-scroll-float"
                    animationDuration={0.9}
                    ease="back.inOut(2)"
                    scrollStart="center bottom+=50%"
                    scrollEnd="bottom bottom-=32%"
                    stagger={0.02}
                    distance={90}
                    stretch={1.8}
                  >
                    Ajusta o efeito
                  </ScrollFloat>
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
                  <ScrollFloat
                    as="h3"
                    containerClassName="lp-scroll-float"
                    animationDuration={0.9}
                    ease="back.inOut(2)"
                    scrollStart="center bottom+=50%"
                    scrollEnd="bottom bottom-=32%"
                    stagger={0.02}
                    distance={90}
                    stretch={1.8}
                  >
                    Exporta e publica
                  </ScrollFloat>
                </button>
              </li>
            </ol>
          </div>
        </section>

        <section id="recursos" className="lp-section lp-recursos" ref={recursosRef}>
          <div className="lp-container lp-recursos__inner" ref={recursosInnerRef}>
            <div className="lp-section__head">
              <ScrollFloat
                as="h2"
                containerClassName="lp-scroll-float lp-section__title"
                animationDuration={1}
                ease="back.inOut(2)"
                scrollStart="center bottom+=50%"
                scrollEnd="bottom bottom-=40%"
                stagger={0.03}
              >
                Feito para criar rápido.
              </ScrollFloat>
              <p className="lp-section__subtitle lp-reveal">
                Uma ferramenta focada em áudio, efeitos e publicação — sem complicação.
              </p>
            </div>

            <ul className="lp-features">
              <li className="lp-feature lp-reveal lp-reveal--delay-1">
                <span className="lp-feature__icon">
                  <FeatureIcon name="wave" />
                </span>
                <div>
                  <ScrollFloat
                    as="h3"
                    containerClassName="lp-scroll-float lp-feature__title"
                    animationDuration={0.95}
                    ease="back.inOut(2)"
                    scrollStart="center bottom+=50%"
                    scrollEnd="bottom bottom-=35%"
                    stagger={0.02}
                    distance={90}
                    stretch={1.8}
                  >
                    Reatividade em tempo real
                  </ScrollFloat>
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
                  <ScrollFloat
                    as="h3"
                    containerClassName="lp-scroll-float lp-feature__title"
                    animationDuration={0.95}
                    ease="back.inOut(2)"
                    scrollStart="center bottom+=50%"
                    scrollEnd="bottom bottom-=35%"
                    stagger={0.02}
                    distance={90}
                    stretch={1.8}
                  >
                    Exportação rápida
                  </ScrollFloat>
                  <p>Fica um ficheiro pronto a partilhar, com o visual e o áudio alinhados.</p>
                </div>
              </li>
              <li className="lp-feature lp-reveal lp-reveal--delay-3">
                <span className="lp-feature__icon">
                  <FeatureIcon name="tiktok" />
                </span>
                <div>
                  <ScrollFloat
                    as="h3"
                    containerClassName="lp-scroll-float lp-feature__title"
                    animationDuration={0.95}
                    ease="back.inOut(2)"
                    scrollStart="center bottom+=50%"
                    scrollEnd="bottom bottom-=35%"
                    stagger={0.02}
                    distance={90}
                    stretch={1.8}
                  >
                    Publicação direta para o TikTok
                  </ScrollFloat>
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
                  <ScrollFloat
                    as="h3"
                    containerClassName="lp-scroll-float lp-feature__title"
                    animationDuration={0.95}
                    ease="back.inOut(2)"
                    scrollStart="center bottom+=50%"
                    scrollEnd="bottom bottom-=35%"
                    stagger={0.02}
                    distance={90}
                    stretch={1.8}
                  >
                    Sem mensalidade, com tokens avulsos
                  </ScrollFloat>
                  <p>
                    Compras o pack que precisas e usas o saldo quando quiseres, sem compromisso
                    mensal.
                  </p>
                </div>
              </li>
            </ul>
          </div>
        </section>

        <div className="lp-lower-stage" ref={lowerStageRef}>
          <div
            className={`lp-lower-laser-fx${pricingLaserActive ? "" : " is-inactive"}`}
            aria-hidden="true"
          >
            <LaserFlow
              surfaceRef={packagesGridRef}
              active={pricingLaserActive}
              cascade
              beamPosition={0.5}
              color="#3847ff"
              intensity={1.75}
              beamWidth={1.55}
              flare={1.65}
              spread={2.35}
              spill={1.25}
              fog={0}
              dust={0}
              streaks={1.15}
              dots={0}
              pulse={1.3}
              speed={1.4}
              seed={3}
              mouseInteraction={false}
              dpr={0.65}
              intro
              theme="light"
            />
          </div>

          <section id="precos" className="lp-section lp-precos" ref={precosRef}>
            <div className="lp-container">
              <div className="lp-section__head">
                <ScrollFloat
                  as="h2"
                  containerClassName="lp-scroll-float lp-section__title"
                  animationDuration={1}
                  ease="back.inOut(2)"
                  scrollStart="center bottom+=50%"
                  scrollEnd="bottom bottom-=40%"
                  stagger={0.03}
                >
                  Tokens avulsos, sem mensalidade.
                </ScrollFloat>
                <p className="lp-section__subtitle lp-reveal">
                  Compra tokens avulsos uma vez e usa quando quiseres.
                </p>
              </div>

              <div className="lp-packages" ref={packagesGridRef}>
                {TOKEN_PACKAGES.map((pack, idx) => (
                  <article
                    key={pack.slug}
                    className={`lp-package lp-reveal lp-reveal--delay-${(idx % 3) + 1}${pack.popular ? " lp-package--popular" : ""}`}
                  >
                    {pack.popular && (
                      <span className="lp-package__badge">
                        {pack.badgeLabel ?? "Mais Popular"}
                      </span>
                    )}

                    <PixelCard
                      className={`lp-package__card${pack.popular ? " lp-package__card--popular" : ""}`}
                      colors={
                        pack.popular
                          ? ["#3847ff", "#2563eb", "#38bdf8", "#7dd3fc"]
                          : ["#38bdf8", "#2563eb", "#93c5fd", "#1d4ed8"]
                      }
                      glowColor={pack.popular ? "#2563eb" : "#38bdf8"}
                      shape="square"
                      origin="center"
                      gap={8}
                      pixelSize={pack.popular ? 2.6 : 2.2}
                      speed={pack.popular ? 38 : 30}
                      revealDuration={600}
                      spotlight={pack.popular ? 0.65 : 0.45}
                      glow={pack.popular ? 0.65 : 0.45}
                      opacity={pack.popular ? 0.48 : 0.28}
                      fade={pack.popular ? 0.46 : 0.56}
                      trigger="hover"
                      radius={28}
                      clickPulse
                      intro
                      introDelay={idx * 140}
                      noFocus
                      theme="light"
                    >
                      <div className="lp-package__head">
                        <p className="lp-package__audience">{pack.audience}</p>
                        <ScrollFloat
                          as="h3"
                          containerClassName="lp-scroll-float"
                          animationDuration={0.95}
                          ease="back.inOut(2)"
                          scrollStart="center bottom+=50%"
                          scrollEnd="bottom bottom-=35%"
                          stagger={0.025}
                          distance={95}
                          stretch={1.9}
                        >
                          {pack.name}
                        </ScrollFloat>
                        <div className="lp-package__meta">
                          <span className="lp-package__tokens">{pack.tokens} tokens</span>
                          <span className="lp-package__unit">{pack.unitPriceLabel}</span>
                          {pack.savingsLabel ? (
                            <span className="lp-package__savings">{pack.savingsLabel}</span>
                          ) : null}
                        </div>
                      </div>

                      <div className="lp-package__price-row">
                        <p className="lp-package__price">
                          {formatPrice(pack.priceCents, pack.currency)}
                        </p>
                        <span className="lp-package__billing">pagamento único</span>
                      </div>

                      <div className="lp-package__divider" aria-hidden="true" />

                      <ul className="lp-package__features">
                        {pack.features.map((feat) => (
                          <li
                            key={feat.text}
                            className={feat.accent ? "is-accent" : undefined}
                          >
                            <span className="lp-package__check">
                              <CheckIcon />
                            </span>
                            <span>{feat.text}</span>
                          </li>
                        ))}
                      </ul>

                      <button
                        type="button"
                        className={`lp-btn lp-btn--block ${pack.popular ? "lp-btn--pack-featured" : "lp-btn--pack-secondary"}`}
                        onClick={() => setActivePackage(pack)}
                      >
                        <span className="lp-btn__label">{pack.ctaLabel}</span>
                        <span className="lp-btn__arrow" aria-hidden="true">→</span>
                      </button>
                    </PixelCard>
                  </article>
                ))}
              </div>
            </div>
          </section>

        <section id="faq" className="lp-section">
          <div className="lp-container">
            <div className="lp-section__head">
              <p className="lp-eyebrow lp-reveal">FAQ</p>
              <ScrollFloat
                as="h2"
                containerClassName="lp-scroll-float lp-section__title"
                animationDuration={1}
                ease="back.inOut(2)"
                scrollStart="center bottom+=50%"
                scrollEnd="bottom bottom-=40%"
                stagger={0.03}
              >
                Perguntas frequentes
              </ScrollFloat>
              <p className="lp-section__subtitle lp-reveal">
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
            <div className="lp-footer__banner">
              <div className="lp-footer__banner-content">
                <ScrollFloat
                  as="h3"
                  containerClassName="lp-scroll-float lp-footer__banner-title"
                  animationDuration={1}
                  ease="back.inOut(2)"
                  scrollStart="center bottom+=50%"
                  scrollEnd="bottom bottom-=30%"
                  stagger={0.025}
                  distance={110}
                  stretch={2.1}
                >
                  Pronto para transformar o teu som em vídeo?
                </ScrollFloat>
                <p className="lp-reveal">Experimenta com 3 exportações gratuitas. Sem cartão de crédito nem fidelização.</p>
              </div>
              <div className="lp-footer__banner-action lp-reveal">
                <Link className="lp-btn lp-btn--primary lp-btn--lg" to="/editor">
                  Abrir Editor Grátis
                </Link>
              </div>
            </div>

            {/* Organized 4-Column Grid */}
            <div className="lp-footer__grid lp-reveal">
              <div className="lp-footer__col lp-footer__col--brand">
                <Link className="lp-logo" to="/">
                  ÁUDEO<span>X</span>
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
                <span>© {new Date().getFullYear()} Áudeo X. Todos os direitos reservados.</span>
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