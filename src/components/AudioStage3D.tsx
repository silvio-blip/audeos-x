import { useEffect, useRef, useState } from "react";
import * as THREE from "three";

export type Intensity = "calm" | "balanced" | "aggressive";

interface AudioStage3DProps {
  analyser: AnalyserNode | null;
  className?: string;
  intensity?: Intensity;
}

const INTENSITY_CONFIG: Record<Intensity, { base: number; peak: number; sensitivity: number }> = {
  calm: { base: 0.15, peak: 0.35, sensitivity: 0.6 },
  balanced: { base: 0.25, peak: 0.6, sensitivity: 1.0 },
  aggressive: { base: 0.4, peak: 1.0, sensitivity: 1.5 },
};

const PARTICLE_COUNT = 6000;
const GLOW_COUNT = 8;

function createTunnelParticles(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const positions = new Float32Array(PARTICLE_COUNT * 3);
  const sizes = new Float32Array(PARTICLE_COUNT);
  const alphas = new Float32Array(PARTICLE_COUNT);
  const speeds = new Float32Array(PARTICLE_COUNT);
  const phases = new Float32Array(PARTICLE_COUNT);

  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const theta = Math.random() * Math.PI * 2;
    const r = Math.pow(Math.random(), 0.6) * 0.95;
    positions[i * 3] = Math.cos(theta) * r;
    positions[i * 3 + 1] = Math.sin(theta) * r;
    positions[i * 3 + 2] = -Math.random() * 120;
    sizes[i] = 0.6 + Math.random() * 1.8;
    alphas[i] = 0.15 + Math.random() * 0.5;
    speeds[i] = 0.6 + Math.random() * 1.4;
    phases[i] = Math.random() * Math.PI * 2;
  }

  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("size", new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute("alpha", new THREE.BufferAttribute(alphas, 1));
  geo.setAttribute("speed", new THREE.BufferAttribute(speeds, 1));
  geo.setAttribute("phase", new THREE.BufferAttribute(phases, 1));
  return geo;
}

function createGlowGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const positions = new Float32Array(GLOW_COUNT * 3);
  const scales = new Float32Array(GLOW_COUNT);
  const rotations = new Float32Array(GLOW_COUNT);
  const hues = new Float32Array(GLOW_COUNT);

  for (let i = 0; i < GLOW_COUNT; i++) {
    const theta = (i / GLOW_COUNT) * Math.PI * 2 + Math.random() * 0.3;
    const r = 1.8 + Math.random() * 1.2;
    positions[i * 3] = Math.cos(theta) * r;
    positions[i * 3 + 1] = Math.sin(theta) * r;
    positions[i * 3 + 2] = -12 - Math.random() * 28;
    scales[i] = 2.5 + Math.random() * 3.5;
    rotations[i] = Math.random() * Math.PI * 2;
    hues[i] = Math.random() * 0.15 + 0.55;
  }

  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("scale", new THREE.BufferAttribute(scales, 1));
  geo.setAttribute("rotation", new THREE.BufferAttribute(rotations, 1));
  geo.setAttribute("hue", new THREE.BufferAttribute(hues, 1));
  return geo;
}

const PARTICLE_VERTEX = /* glsl */ `
  attribute float size;
  attribute float alpha;
  attribute float speed;
  attribute float phase;
  uniform float uTime;
  uniform float uEnergy;
  uniform float uIntensity;
  varying float vAlpha;
  varying float vDepth;
  void main() {
    vec3 pos = position;
    float tunnelSpeed = mix(0.8, 3.5, uIntensity) * speed;
    pos.z = mod(pos.z + uTime * tunnelSpeed + phase * 100.0, 120.0) - 120.0;
    float stretch = 1.0 + uEnergy * uIntensity * 2.5;
    pos.z -= uEnergy * uIntensity * 12.0 * smoothstep(0.0, 1.0, (pos.z + 120.0) / 120.0);
    float distCenter = length(pos.xy);
    float fade = smoothstep(1.0, 0.05, distCenter);
    vAlpha = alpha * fade * mix(0.3, 1.0, uEnergy);
    float pointSize = size * (1.0 + uEnergy * uIntensity * 0.8) * (300.0 / -pos.z);
    vDepth = -pos.z;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = max(1.0, pointSize);
  }
`;

const PARTICLE_FRAGMENT = /* glsl */ `
  varying float vAlpha;
  varying float vDepth;
  void main() {
    float dist = length(gl_PointCoord - 0.5);
    float circle = smoothstep(0.5, 0.0, dist);
    float depthFade = smoothstep(120.0, 20.0, vDepth);
    float a = vAlpha * circle * depthFade;
    vec3 color = mix(vec3(0.2, 0.5, 1.0), vec3(1.0, 0.9, 1.0), smoothstep(0.0, 1.0, vDepth / 120.0));
    gl_FragColor = vec4(color, a);
  }
`;

const GLOW_VERTEX = /* glsl */ `
  attribute float scale;
  attribute float rotation;
  attribute float hue;
  uniform float uTime;
  uniform float uEnergy;
  uniform float uIntensity;
  varying float vHue;
  varying float vScale;
  varying float vRotation;
  varying float vAlpha;
  void main() {
    vec3 pos = position;
    float pulse = sin(uTime * 0.8 + rotation * 3.0) * 0.15 + 1.0;
    float s = scale * pulse * mix(1.0, 1.6, uEnergy * uIntensity);
    vScale = s;
    vRotation = rotation + uTime * 0.15;
    vHue = hue;
    float distCenter = length(pos.xy);
    vAlpha = smoothstep(2.5, 0.8, distCenter) * mix(0.25, 0.9, uEnergy);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = s * (300.0 / -pos.z) * 1.5;
  }
`;

const GLOW_FRAGMENT = /* glsl */ `
  varying float vHue;
  varying float vScale;
  varying float vRotation;
  varying float vAlpha;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float dist = length(uv);
    float angle = atan(uv.y, uv.x) + vRotation;
    float rings = sin(dist * 18.0 - angle * 3.0) * 0.5 + 0.5;
    float core = smoothstep(0.5, 0.0, dist);
    float glow = pow(rings, 2.0) * core;
    vec3 color = vec3(0.1, 0.3, 1.0);
    float a = vAlpha * glow * 0.85;
    gl_FragColor = vec4(color, a);
  }
`;

export function AudioStage3D({ analyser, className = "", intensity = "balanced" }: AudioStage3DProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [webglError, setWebglError] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  useEffect(() => {
    if (!mountRef.current || webglError || reducedMotion) return;

    const container = mountRef.current;
    let renderer: THREE.WebGLRenderer;
    let scene: THREE.Scene;
    let camera: THREE.PerspectiveCamera;
    let particles: THREE.Points;
    let glows: THREE.Points;
    let animationId: number;
    let dataArray: Uint8Array | null = null;
    let fallbackTime = 0;

    const intensityCfg = INTENSITY_CONFIG[intensity];

    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "high-performance" });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(container.clientWidth, container.clientHeight);
      renderer.domElement.className = "audio-stage-canvas";
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";
      renderer.domElement.style.display = "block";
      container.appendChild(renderer.domElement);
    } catch {
      setWebglError(true);
      return;
    }

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(55, container.clientWidth / container.clientHeight, 0.1, 200);
    camera.position.set(0, 0, 8);

    const particleGeo = createTunnelParticles();
    const particleMat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERTEX,
      fragmentShader: PARTICLE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uEnergy: { value: 0 },
        uIntensity: { value: intensityCfg.sensitivity },
      },
    });
    particles = new THREE.Points(particleGeo, particleMat);
    scene.add(particles);

    const glowGeo = createGlowGeometry();
    const glowMat = new THREE.ShaderMaterial({
      vertexShader: GLOW_VERTEX,
      fragmentShader: GLOW_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uEnergy: { value: 0 },
        uIntensity: { value: intensityCfg.sensitivity },
      },
    });
    glows = new THREE.Points(glowGeo, glowMat);
    scene.add(glows);

    const ambient = new THREE.AmbientLight(0xffffff, 0.15);
    scene.add(ambient);

    const resize = () => {
      if (!container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    let lastEnergy = 0;
    let targetFov = 55;
    let currentFov = 55;
    let driftX = 0;
    let driftY = 0;

    const animate = (time: number) => {
      animationId = requestAnimationFrame(animate);
      const t = time * 0.001;

      let energy = 0;
      if (analyser && dataArray) {
        analyser.getByteFrequencyData(dataArray as Uint8Array<ArrayBuffer>);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
        energy = sum / (dataArray.length * 255);
      } else {
        fallbackTime += 1 / 60;
        energy = intensityCfg.base + Math.sin(fallbackTime * 0.7) * 0.15;
      }

      energy = THREE.MathUtils.lerp(lastEnergy, energy, 0.12);
      lastEnergy = energy;

      const boosted = THREE.MathUtils.clamp(energy * intensityCfg.sensitivity, 0, 1);

      targetFov = THREE.MathUtils.lerp(55, 70, boosted * intensityCfg.peak);
      currentFov = THREE.MathUtils.lerp(currentFov, targetFov, 0.05);
      camera.fov = currentFov;
      camera.updateProjectionMatrix();

      if (!reducedMotion) {
        const driftAmp = THREE.MathUtils.lerp(0.08, 0.35, boosted * intensityCfg.peak);
        driftX = THREE.MathUtils.lerp(driftX, (Math.sin(t * 0.3) - 0.5) * driftAmp, 0.02);
        driftY = THREE.MathUtils.lerp(driftY, (Math.cos(t * 0.22) - 0.5) * driftAmp, 0.02);
        camera.position.x = driftX;
        camera.position.y = driftY;
      }

      particleMat.uniforms.uTime.value = t;
      particleMat.uniforms.uEnergy.value = boosted;
      glowMat.uniforms.uTime.value = t;
      glowMat.uniforms.uEnergy.value = boosted;

      particles.rotation.z = -t * 0.015 * (1 + boosted * 0.5);
      glows.rotation.z = t * 0.025 * (1 + boosted * 0.3);

      renderer.render(scene, camera);
    };

    if (analyser) {
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.8;
      dataArray = new Uint8Array(analyser.frequencyBinCount);
    }

    const ro = new ResizeObserver(resize);
    ro.observe(container);
    window.addEventListener("resize", resize);

    animate(0);

    return () => {
      cancelAnimationFrame(animationId);
      ro.disconnect();
      window.removeEventListener("resize", resize);
      particleGeo.dispose();
      particleMat.dispose();
      glowGeo.dispose();
      glowMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
    };
  }, [analyser, intensity, webglError, reducedMotion]);

  if (reducedMotion || webglError) {
    return (
      <div
        ref={mountRef}
        className={`audio-stage-fallback ${className}`}
        style={{
          width: "100%",
          height: "100%",
          minHeight: "400px",
          background: "radial-gradient(ellipse at center, #05080f 0%, #000 70%)",
          position: "relative",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: "radial-gradient(circle at 50% 50%, rgba(37,99,235,0.12) 0%, transparent 60%)",
            animation: "pulse 4s ease-in-out infinite",
          }}
        />
        <style dangerouslySetInnerHTML={{ __html: `
          @keyframes pulse {
            0%, 100% { opacity: 0.4; transform: scale(1); }
            50% { opacity: 0.7; transform: scale(1.05); }
          }
        ` }} />
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      className={`audio-stage-container ${className}`}
      style={{
        width: "100%",
        height: "100%",
        minHeight: "400px",
        position: "relative",
        overflow: "hidden",
      }}
    />
  );
}