import { useEffect, useRef } from "react";
import * as THREE from "three";

interface HeroVideoCanvasProps {
  heroRef: React.RefObject<HTMLElement>;
}

const VERTEX_SHADER = /* glsl */ `
  uniform vec2 uMouse;
  uniform vec2 uDir;
  uniform float uAspect;
  uniform float uEnergy;
  uniform float uTime;

  varying vec2 vUv;
  varying float vFalloff;
  varying float vWave;
  varying vec2 vDelta;

  void main() {
    vUv = uv;
    vec3 pos = position;

    vec2 delta = (uv - uMouse) * vec2(uAspect, 1.0);
    float dist = length(delta);

    // Strictly localized 3D lens + ripple falloff (zero movement outside radius)
    float radiusMask = smoothstep(0.27, 0.015, dist);
    float gaussian = exp(-(dist * dist) / (2.0 * 0.088 * 0.088));
    float falloff = gaussian * radiusMask;

    float ripple = sin(dist * 46.0 - uTime * 7.5) * exp(-dist * 10.0);
    float bulge = falloff * (0.16 + 0.06 * ripple) * uEnergy;

    pos.z += bulge;
    pos.x += uDir.x * falloff * uEnergy * 0.018;
    pos.y += uDir.y * falloff * uEnergy * 0.018;

    vFalloff = falloff;
    vWave = ripple;
    vDelta = delta;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uTexture;
  uniform vec2 uDir;
  uniform float uAspect;
  uniform float uVideoAspect;
  uniform float uEnergy;
  uniform float uTime;

  varying vec2 vUv;
  varying float vFalloff;
  varying float vWave;
  varying vec2 vDelta;

  vec2 toCoverUv(vec2 uv) {
    vec2 scale = uAspect > uVideoAspect
      ? vec2(1.0, uVideoAspect / max(uAspect, 0.001))
      : vec2(uAspect / max(uVideoAspect, 0.001), 1.0);
    return (uv - 0.5) * scale + 0.5;
  }

  void main() {
    vec2 baseUv = toCoverUv(vUv);

    if (vFalloff * uEnergy <= 0.001) {
      gl_FragColor = texture2D(uTexture, clamp(baseUv, 0.001, 0.999));
      return;
    }

    float dist = length(vDelta);
    vec2 radialDir = dist > 0.0005 ? vDelta / dist : vec2(0.0);

    // Localized 3D spherical magnification + subtle motion jiggle inside cursor radius
    float strength = vFalloff * uEnergy;
    float rippleSlope = cos(dist * 46.0 - uTime * 7.5) * exp(-dist * 9.0);
    vec2 refractOffset =
      radialDir * (-0.022 * strength + 0.0085 * rippleSlope * strength) +
      uDir * (-0.016 * strength);

    vec2 sampleUv = clamp(baseUv + refractOffset, 0.001, 0.999);
    vec2 caShift = radialDir * (0.0028 * strength);

    float r = texture2D(uTexture, clamp(sampleUv + caShift, 0.001, 0.999)).r;
    float g = texture2D(uTexture, sampleUv).g;
    float b = texture2D(uTexture, clamp(sampleUv - caShift, 0.001, 0.999)).b;
    vec3 color = vec3(r, g, b);

    // Subtle 3D glass rim highlight on the local ripple crest
    vec3 normal3d = normalize(vec3(
      -radialDir.x * (0.55 + 0.35 * rippleSlope) * strength,
      -radialDir.y * (0.55 + 0.35 * rippleSlope) * strength,
      1.0
    ));
    vec3 lightDir = normalize(vec3(-0.35, 0.55, 0.75));
    float spec = pow(max(dot(normal3d, lightDir), 0.0), 16.0);
    float crest = max(0.0, rippleSlope) * strength;

    color += vec3(0.28, 0.62, 0.98) * (spec * 0.14 * strength + crest * 0.06);

    gl_FragColor = vec4(color, 1.0);
  }
`;

export function HeroVideoCanvas({ heroRef }: HeroVideoCanvasProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const heroEl = heroRef.current;
    const mountEl = mountRef.current;
    const videoEl = videoRef.current;
    if (!heroEl || !mountEl || !videoEl) return;

    videoEl.muted = true;
    videoEl.defaultMuted = true;
    videoEl.loop = true;
    void videoEl.play().catch(() => {});

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement("canvas");
        const gl = probe.getContext("webgl2") || probe.getContext("webgl");
        if (!gl) return true;
        const ext = gl.getExtension("WEBGL_debug_renderer_info");
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param) || "");
        gl.getExtension("WEBGL_lose_context")?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));

    const canvas = renderer.domElement;
    canvas.className = "lp-hero__webgl-canvas";
    canvas.style.opacity = "0";
    mountEl.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 2;

    const videoTexture = new THREE.VideoTexture(videoEl);
    videoTexture.colorSpace = THREE.NoColorSpace;
    videoTexture.minFilter = THREE.LinearFilter;
    videoTexture.magFilter = THREE.LinearFilter;
    videoTexture.generateMipmaps = false;

    const initialRect = heroEl.getBoundingClientRect();
    const initialAspect = Math.max(initialRect.width, 1) / Math.max(initialRect.height, 1);

    const uniforms = {
      uTexture: { value: videoTexture },
      uMouse: { value: new THREE.Vector2(0.5, 0.5) },
      uDir: { value: new THREE.Vector2(0, 0) },
      uAspect: { value: initialAspect },
      uVideoAspect: { value: 16 / 9 },
      uEnergy: { value: 0 },
      uTime: { value: 0 },
    };

    const geometry = new THREE.PlaneGeometry(2, 2, isSoftwareGl ? 48 : 96, isSoftwareGl ? 32 : 64);
    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      depthWrite: false,
      depthTest: false,
    });

    const mesh = new THREE.Mesh(geometry, material);
    scene.add(mesh);

    const updateSize = () => {
      const rect = heroEl.getBoundingClientRect();
      const w = Math.max(Math.round(rect.width), 1);
      const h = Math.max(Math.round(rect.height), 1);
      renderer.setSize(w, h, false);
      uniforms.uAspect.value = w / h;
    };
    updateSize();

    const onLoadedMetadata = () => {
      if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
        uniforms.uVideoAspect.value = videoEl.videoWidth / videoEl.videoHeight;
      }
    };
    videoEl.addEventListener("loadedmetadata", onLoadedMetadata);
    onLoadedMetadata();

    const targetMouse = new THREE.Vector2(0.5, 0.5);
    const prevMouse = new THREE.Vector2(0.5, 0.5);
    const smoothDir = new THREE.Vector2(0, 0);
    let targetEnergy = 0;
    let isHovered = false;
    let inViewport = true;
    let contextLost = false;
    let frameId = 0;
    let canvasShown = false;

    const onPointerMove = (event: PointerEvent) => {
      const rect = heroEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = THREE.MathUtils.clamp((event.clientX - rect.left) / rect.width, 0, 1);
      const ny = THREE.MathUtils.clamp(1 - (event.clientY - rect.top) / rect.height, 0, 1);

      const dx = nx - targetMouse.x;
      const dy = ny - targetMouse.y;
      const speed = Math.min(Math.hypot(dx, dy) * 28, 1);

      targetMouse.set(nx, ny);
      if (!isHovered) {
        uniforms.uMouse.value.set(nx, ny);
        prevMouse.set(nx, ny);
      }
      isHovered = true;
      targetEnergy = Math.max(0.65, Math.min(1.0, 0.65 + speed * 0.45));
    };

    const onPointerLeave = () => {
      isHovered = false;
      targetEnergy = 0;
    };

    heroEl.addEventListener("pointermove", onPointerMove, { passive: true });
    heroEl.addEventListener("pointerleave", onPointerLeave, { passive: true });

    const resizeObserver = new ResizeObserver(updateSize);
    resizeObserver.observe(heroEl);

    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        inViewport = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.01 },
    );
    intersectionObserver.observe(heroEl);

    const onContextLost = (event: Event) => {
      event.preventDefault();
      contextLost = true;
      canvas.style.opacity = "0";
    };

    const onContextRestored = () => {
      contextLost = false;
      if (canvasShown) canvas.style.opacity = "1";
    };

    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

    const clock = new THREE.Clock();

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = typeof gl.fenceSync === "function" ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      if (!sync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      gl.flush();
      const poll = () => {
        const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      const dt = Math.min(clock.getDelta(), 0.05);
      uniforms.uTime.value += dt;

      const dampMouse = 1 - Math.exp(-16 * dt);
      prevMouse.copy(uniforms.uMouse.value);
      uniforms.uMouse.value.lerp(targetMouse, dampMouse);

      const moveDx = (uniforms.uMouse.value.x - prevMouse.x) / Math.max(dt, 0.008);
      const moveDy = (uniforms.uMouse.value.y - prevMouse.y) / Math.max(dt, 0.008);
      smoothDir.x = THREE.MathUtils.damp(smoothDir.x, THREE.MathUtils.clamp(moveDx * 0.25, -1, 1), 10, dt);
      smoothDir.y = THREE.MathUtils.damp(smoothDir.y, THREE.MathUtils.clamp(moveDy * 0.25, -1, 1), 10, dt);
      uniforms.uDir.value.copy(smoothDir);

      // Gentle decay back to calm hover resting bump
      if (isHovered) {
        targetEnergy = THREE.MathUtils.damp(targetEnergy, 0.58, 3.5, dt);
      }
      uniforms.uEnergy.value = THREE.MathUtils.damp(uniforms.uEnergy.value, targetEnergy, 8, dt);

      if (!contextLost && inViewport && videoEl.readyState >= 2) {
        if (uniforms.uEnergy.value > 0.005) {
          if (!canvasShown) {
            canvasShown = true;
          }
          canvas.style.opacity = "1";
          renderer.render(scene, camera);
        } else if (canvasShown) {
          canvas.style.opacity = "0";
        }
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = window.requestAnimationFrame(tick);
      }
    };

    if (isSoftwareGl) {
      afterDraw(tick);
    } else {
      frameId = window.requestAnimationFrame(tick);
    }

    return () => {
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      heroEl.removeEventListener("pointermove", onPointerMove);
      heroEl.removeEventListener("pointerleave", onPointerLeave);
      videoEl.removeEventListener("loadedmetadata", onLoadedMetadata);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);

      geometry.dispose();
      material.dispose();
      videoTexture.dispose();
      renderer.dispose();
      if (canvas.parentNode === mountEl) {
        mountEl.removeChild(canvas);
      }
    };
  }, [heroRef]);

  return (
    <>
      <video
        ref={videoRef}
        className="lp-hero__bg-video"
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        aria-hidden="true"
      >
        <source src="/video-de-fundo.webm?v=loop1" type="video/webm" />
        <source src="/video-de-fundo.mp4?v=loop1" type="video/mp4" />
      </video>
      <div ref={mountRef} className="lp-hero__webgl-mount" aria-hidden="true" />
    </>
  );
}
