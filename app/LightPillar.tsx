import { useEffect, useRef } from "react";

// Decorative animated pillar behind the header/footer. Every site placement
// uses the same grey-over-black look, so the look is baked in here rather than
// passed as props -- there is no second configuration.
const globalClockStart =
  typeof performance !== "undefined" ? performance.now() : 0;

// Quality only ever varies by device capability, never by caller.
const QUALITY_TIERS = {
  low: { iterations: 24, waveIterations: 1, pixelRatio: 0.5, precision: "mediump", stepMultiplier: "1.5", fps: 30 },
  medium: { iterations: 40, waveIterations: 2, pixelRatio: 0.65, precision: "mediump", stepMultiplier: "1.2", fps: 60 },
  high: { iterations: 80, waveIterations: 4, pixelRatio: 0, precision: "highp", stepMultiplier: "1.0", fps: 60 },
} as const;

type QualityTier = (typeof QUALITY_TIERS)[keyof typeof QUALITY_TIERS];

/*
 * The tier follows the GPU, because the GPU is what pays for this shader:
 * every pixel of every strip runs the whole ray-march loop, every frame. The
 * old rule only asked the CPU (`hardwareConcurrency`), which says nothing
 * about that -- a 12-thread laptop on Intel UHD integrated graphics scored
 * "high", got the 80-step full-resolution shader, and stuttered whenever the
 * footer (by far the largest strip) was on screen. The renderer string is read
 * once per page from a throwaway context and shared by every strip.
 *
 * Touch-primary devices still get the cheap tier. Asked as a media query
 * rather than matched against navigator.userAgent: the platform answers "is
 * this a coarse pointer" directly, an iPad reporting a desktop UA still
 * answers it honestly, and it is the same question App.tsx already asks to
 * decide its call button.
 */
const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|software|basic render/i;
const INTEGRATED_GPU =
  /intel|\buhd\b|iris|hd graphics|radeon\(tm\) graphics|radeon graphics|vega \d|mali|adreno|powervr/i;

function readRendererFromContext(gl: WebGL2RenderingContext): string | null {
  try {
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer: unknown = gl.getParameter(
      debugInfo ? debugInfo.UNMASKED_RENDERER_WEBGL : gl.RENDERER,
    );
    return typeof renderer === "string" ? renderer : null;
  } catch {
    return null;
  }
}

function detectQuality(gl?: WebGL2RenderingContext | null): QualityTier {
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches
  ) {
    return QUALITY_TIERS.low;
  }
  const renderer = gl ? readRendererFromContext(gl) : null;
  if (renderer && SOFTWARE_RENDERER.test(renderer)) return QUALITY_TIERS.low;
  if (renderer && INTEGRATED_GPU.test(renderer)) return QUALITY_TIERS.medium;
  if (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) {
    return QUALITY_TIERS.medium;
  }
  return QUALITY_TIERS.high;
}

let detectedTier: QualityTier | null = null;

function pickQuality(gl?: WebGL2RenderingContext | null): QualityTier {
  if (!detectedTier) {
    detectedTier = detectQuality(gl);
  }
  return detectedTier;
}

const VERTEX_SHADER = `#version 300 es
in vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

// Ray-marched ribbon inside a rounded bound, tinted from black at the base to
// mid-grey at the top. All look constants (colors, glow, pillar size, the
// 49deg tilt, the 0.4rad wave rotation) are compile-time literals.
const fragmentShader = (tier: (typeof QUALITY_TIERS)[keyof typeof QUALITY_TIERS]) => `#version 300 es
precision ${tier.precision} float;

uniform float uTime;
uniform vec2 uWindowResolution;
uniform vec2 uCanvasOffset;
uniform float uPixelRatio;
out vec4 fragColor;

const float STEP_MULT = ${tier.stepMultiplier};
const int MAX_ITER = ${tier.iterations};
const int WAVE_ITER = ${tier.waveIterations};
const vec3 TOP_COLOR = vec3(0.2510, 0.2510, 0.2510);
const vec3 BOTTOM_COLOR = vec3(0.0);
const float INTENSITY = 3.0;
const float GLOW_AMOUNT = 0.005;
const float PILLAR_WIDTH = 6.4;
const float PILLAR_HEIGHT = 0.1;
const float NOISE_INTENSITY = 0.2;
const float PILLAR_ROT_COS = 0.656059;
const float PILLAR_ROT_SIN = 0.754710;
const float WAVE_COS = 0.921061;
const float WAVE_SIN = 0.389418;

void main() {
  vec2 screenCoord = (gl_FragCoord.xy / uPixelRatio) + uCanvasOffset;
  vec2 screenUv = vec2(
    (screenCoord.x / uWindowResolution.x * 2.0 - 1.0) * (uWindowResolution.x / uWindowResolution.y),
    (screenCoord.y / uWindowResolution.y * 2.0 - 1.0)
  );

  vec2 uv = vec2(
    PILLAR_ROT_COS * screenUv.x - PILLAR_ROT_SIN * screenUv.y,
    PILLAR_ROT_SIN * screenUv.x + PILLAR_ROT_COS * screenUv.y
  );

  vec3 ro = vec3(0.0, 0.0, -10.0);
  vec3 rd = normalize(vec3(uv, 1.0));

  float rotC = cos(uTime * 0.3);
  float rotS = sin(uTime * 0.3);

  vec3 col = vec3(0.0);
  float t = 0.1;

  for (int i = 0; i < MAX_ITER; i++) {
    vec3 p = ro + rd * t;
    p.xz = vec2(rotC * p.x - rotS * p.z, rotS * p.x + rotC * p.z);

    vec3 q = p;
    q.y = p.y * PILLAR_HEIGHT;
    q.x += uTime * 0.25;
    q.z += uTime * 0.15;

    float freq = 0.28;
    float amp = 1.35;
    for (int j = 0; j < WAVE_ITER; j++) {
      q.xz = vec2(WAVE_COS * q.x - WAVE_SIN * q.z, WAVE_SIN * q.x + WAVE_COS * q.z);
      q += sin(vec3(q.z, q.x, q.y) * freq + vec3(uTime * 0.12, uTime * 0.06, uTime * 0.09) * float(j + 1)) * amp;
      freq *= 1.5;
      amp *= 0.48;
    }

    vec2 ribbonCoord = vec2(q.x * 0.36 + q.y * 0.28, q.z * 0.55 - q.y * 0.18);
    float d = length(cos(ribbonCoord)) - 0.48;
    float bound = length(vec2(p.x * 0.22, p.z)) - PILLAR_WIDTH;
    float k = 4.0;
    float h = max(k - abs(d - bound), 0.0);
    d = max(d, bound) + h * h * 0.0625 / k;
    d = abs(d) * 0.44 + 0.12;

    float grad = clamp((10.0 - p.y) / 22.0, 0.0, 1.0);
    col += mix(BOTTOM_COLOR, TOP_COLOR, grad) / d;

    t += d * STEP_MULT;
    if (t > 50.0) break;
  }

  col = tanh(col * GLOW_AMOUNT / (PILLAR_WIDTH / 3.0));
  col -= fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) / 15.0 * NOISE_INTENSITY;

  fragColor = vec4(col * INTENSITY, 1.0);
}
`;

function compile(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl: WebGL2RenderingContext, fragmentSource: string) {
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  if (!vertex || !fragment) return null;
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

type LightPillarProps = {
  placement?: "header" | "footer";
};

export function LightPillar({ placement = "header" }: LightPillarProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof window === "undefined") return undefined;

    const isMobileOrCoarse =
      typeof window.matchMedia === "function" &&
      (window.matchMedia("(pointer: coarse)").matches ||
        window.matchMedia("(max-width: 900px)").matches);

    if (isMobileOrCoarse) {
      // Mobile/coarse-pointer devices use the CSS gradient fallback without WebGL2 shader overhead.
      return undefined;
    }

    let isDestroyed = false;
    let gl: WebGL2RenderingContext | null = null;
    let program: WebGLProgram | null = null;
    let buffer: WebGLBuffer | null = null;
    let canvas: HTMLCanvasElement | null = null;
    let frame: number | null = null;
    let isInitialized = false;
    let isContextLost = false;

    let tier: QualityTier = detectedTier ?? QUALITY_TIERS.medium;
    let pixelRatio = tier.pixelRatio || Math.min(window.devicePixelRatio || 1, 2);
    let frameTime = 1000 / tier.fps;

    let offsetBottom = 0;
    let viewportWidth = 1;
    let viewportHeight = 1;
    let isVisible = typeof IntersectionObserver === "undefined";
    let isTabHidden =
      typeof document !== "undefined" ? document.hidden : false;
    let isContentSkipped = false;

    const motionQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    let reducedMotion = motionQuery?.matches ?? false;

    let uTime: WebGLUniformLocation | null = null;
    let uWindowResolution: WebGLUniformLocation | null = null;
    let uCanvasOffset: WebGLUniformLocation | null = null;

    const resize = () => {
      if (!canvas || !gl || isContextLost) return;
      const width = container.clientWidth || 1;
      const height = container.clientHeight || 1;
      viewportWidth = window.innerWidth || width;
      viewportHeight = window.innerHeight || height;
      offsetBottom =
        placement === "footer" ? 0 : Math.max(0, viewportHeight - height);
      canvas.width = Math.round(width * pixelRatio);
      canvas.height = Math.round(height * pixelRatio);
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    const render = (time: number) => {
      if (
        !gl ||
        !program ||
        isContextLost ||
        !uCanvasOffset ||
        !uWindowResolution ||
        !uTime
      ) {
        return;
      }
      gl.uniform2f(uCanvasOffset, 0, offsetBottom);
      gl.uniform2f(uWindowResolution, viewportWidth, viewportHeight);
      gl.uniform1f(uTime, time);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    let lastTime = performance.now();

    const shouldAnimate = () =>
      isInitialized &&
      !isDestroyed &&
      !isContextLost &&
      !reducedMotion &&
      isVisible &&
      !isTabHidden &&
      !isContentSkipped;

    const stopLoop = () => {
      if (frame !== null && typeof cancelAnimationFrame !== "undefined") {
        cancelAnimationFrame(frame);
      }
      frame = null;
    };

    const animate = (currentTime: number) => {
      if (!shouldAnimate()) {
        frame = null;
        return;
      }
      const delta = currentTime - lastTime;
      if (delta >= frameTime) {
        render((currentTime - globalClockStart) * 0.001 * 0.15);
        lastTime = currentTime - (delta % frameTime);
      }
      frame = requestAnimationFrame(animate);
    };

    const startOrStopLoop = () => {
      if (!isInitialized || isContextLost) {
        stopLoop();
        return;
      }
      if (!shouldAnimate()) {
        stopLoop();
        if (reducedMotion && isVisible && !isTabHidden && !isContentSkipped) {
          render(3.4);
        }
        return;
      }
      if (frame === null && typeof requestAnimationFrame !== "undefined") {
        lastTime = performance.now();
        frame = requestAnimationFrame(animate);
      }
    };

    const setupPipeline = (): boolean => {
      if (!gl) return false;
      program = createProgram(gl, fragmentShader(tier));
      if (!program) return false;

      buffer = gl.createBuffer();
      if (!buffer) {
        gl.deleteProgram(program);
        program = null;
        return false;
      }

      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
        gl.STATIC_DRAW,
      );
      const positionLocation = gl.getAttribLocation(program, "position");
      gl.enableVertexAttribArray(positionLocation);
      gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

      gl.useProgram(program);
      uTime = gl.getUniformLocation(program, "uTime");
      uWindowResolution = gl.getUniformLocation(program, "uWindowResolution");
      uCanvasOffset = gl.getUniformLocation(program, "uCanvasOffset");
      gl.uniform1f(gl.getUniformLocation(program, "uPixelRatio"), pixelRatio);
      return true;
    };

    const onContextLost = (event: Event) => {
      event.preventDefault();
      isContextLost = true;
      stopLoop();
      program = null;
      buffer = null;
      uTime = null;
      uWindowResolution = null;
      uCanvasOffset = null;
    };

    const onContextRestored = () => {
      if (isDestroyed || !gl) return;
      isContextLost = false;
      if (!setupPipeline()) return;
      resize();
      render(
        reducedMotion
          ? 3.4
          : (performance.now() - globalClockStart) * 0.001 * 0.15,
      );
      startOrStopLoop();
    };

    const initWebGL = () => {
      if (isInitialized || isDestroyed) return;
      isInitialized = true;

      canvas = document.createElement("canvas");
      canvas.style.display = "block";
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      canvas.style.pointerEvents = "none";

      if (
        typeof window === "undefined" ||
        typeof window.WebGL2RenderingContext === "undefined"
      ) {
        return;
      }

      try {
        if (typeof canvas.getContext === "function") {
          gl = canvas.getContext("webgl2", {
            alpha: true,
            antialias: false,
            depth: false,
            stencil: false,
            powerPreference:
              detectedTier === QUALITY_TIERS.high ? "high-performance" : "low-power",
          });
        }
      } catch {
        gl = null;
      }
      if (!gl) {
        return;
      }

      // Read GPU capability once from this live context instead of spinning up
      // a throwaway probe WebGL2 context.
      tier = pickQuality(gl);
      pixelRatio = tier.pixelRatio || Math.min(window.devicePixelRatio || 1, 2);
      frameTime = 1000 / tier.fps;

      canvas.addEventListener("webglcontextlost", onContextLost);
      canvas.addEventListener("webglcontextrestored", onContextRestored);

      if (!setupPipeline()) {
        return;
      }

      container.replaceChildren(canvas);
      resize();
      render(
        reducedMotion
          ? 3.4
          : (performance.now() - globalClockStart) * 0.001 * 0.15,
      );
      startOrStopLoop();
    };

    const onResize = () => {
      if (!isInitialized) return;
      resize();
      if (reducedMotion && isVisible && !isTabHidden && !isContentSkipped) {
        render(3.4);
      }
    };

    const onMotionChange = (event: MediaQueryListEvent) => {
      reducedMotion = event.matches;
      startOrStopLoop();
    };

    const onVisibilityChange = () => {
      isTabHidden = document.hidden;
      startOrStopLoop();
    };

    // Listen to `contentvisibilityautostatechange` on the nearest
    // content-visibility ancestor (e.g. `.site-footer`) so offscreen sections
    // skipped by the browser's rendering engine pause WebGL immediately.
    const contentVisibilityHost =
      (placement === "footer" ? container.closest(".site-footer") : null) ??
      container;
    const onContentVisibilityChange = (event: Event) => {
      const skipped = (event as Event & { skipped?: boolean }).skipped;
      if (typeof skipped === "boolean") {
        isContentSkipped = skipped;
        startOrStopLoop();
      }
    };
    contentVisibilityHost.addEventListener(
      "contentvisibilityautostatechange",
      onContentVisibilityChange,
    );

    const intersectionObserver =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (entries) => {
              const entry = entries[0];
              isVisible = entry?.isIntersecting ?? true;
              if (isVisible && !isInitialized) {
                initWebGL();
                return;
              }
              if (isInitialized) {
                startOrStopLoop();
              }
            },
            { rootMargin: "300px", threshold: 0.01 },
          )
        : null;

    if (intersectionObserver) {
      intersectionObserver.observe(container);
    } else {
      initWebGL();
    }

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => onResize())
        : null;
    resizeObserver?.observe(container);

    window.addEventListener("resize", onResize, { passive: true });
    document.addEventListener("visibilitychange", onVisibilityChange);
    motionQuery?.addEventListener("change", onMotionChange);

    return () => {
      isDestroyed = true;
      stopLoop();
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      motionQuery?.removeEventListener("change", onMotionChange);
      contentVisibilityHost.removeEventListener(
        "contentvisibilityautostatechange",
        onContentVisibilityChange,
      );
      canvas?.removeEventListener("webglcontextlost", onContextLost);
      canvas?.removeEventListener("webglcontextrestored", onContextRestored);
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      if (gl && !isContextLost) {
        if (program) gl.deleteProgram(program);
        if (buffer) gl.deleteBuffer(buffer);
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      }
      canvas?.remove();
    };
  }, [placement]);

  return (
    <div ref={containerRef} className="light-pillar-container" aria-hidden="true" />
  );
}

