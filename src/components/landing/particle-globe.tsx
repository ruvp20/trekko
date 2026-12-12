import * as React from "react";

// Simplified continent polygons [lon, lat, ...] for sampling landmass particles on the 3D sphere
const GLOBE_LAND: number[][] = [
  // North America
  [-166,68,-140,70,-125,70,-95,69,-80,66,-78,60,-62,56,-56,51,-66,44,-75,38,-81,31,-80,25,-83,29,-90,29,-97,26,-96,19,-87,21,-88,16,-83,10,-78,8,-84,10,-92,14,-105,20,-112,28,-117,32,-124,41,-124,48,-133,57,-148,60,-162,55,-165,63],
  // Greenland
  [-58,76,-52,70,-44,60,-36,65,-22,70,-18,77],
  // South America
  [-78,9,-71,12,-61,10,-50,2,-40,-3,-35,-7,-38,-14,-41,-22,-48,-26,-53,-34,-62,-40,-66,-48,-68,-54,-74,-52,-73,-41,-71,-30,-70,-18,-77,-12,-81,-5,-78,4],
  // Africa
  [-6,36,10,37,20,32,33,31,38,20,43,12,51,11,45,2,40,-3,40,-12,35,-20,33,-26,28,-33,18,-35,14,-23,12,-14,9,4,2,6,-8,5,-15,12,-17,21,-13,29],
  // Eurasia
  [-9,43,-9,37,-3,36,3,43,12,44,16,38,23,37,29,41,36,36,35,31,42,13,55,25,67,25,72,21,77,8,81,15,89,22,97,16,103,1,109,12,114,22,122,31,128,38,135,44,142,54,157,52,163,58,178,65,172,70,138,72,104,77,74,73,58,68,36,70,18,69,6,61,10,56,2,51,-4,48],
  // Britain + Japan + Indonesia + Australia
  [-6,50,1,51,0,55,-3,58,-6,57,-5,53],
  [130,32,135,34,141,36,142,41,144,44,139,40,136,36,131,34],
  [96,5,104,-2,114,-8,118,0,117,6,110,2,102,-4],
  [114,-22,122,-17,132,-12,137,-15,142,-11,149,-20,153,-28,149,-37,138,-35,128,-32,115,-34,113,-26],
];

function pointInPoly(poly: number[], lon: number, lat: number): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i];
    const yi = poly[i + 1];
    const xj = poly[j];
    const yj = poly[j + 1];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      hit = !hit;
    }
  }
  return hit;
}

function isContinent(lon: number, lat: number): boolean {
  for (let i = 0; i < GLOBE_LAND.length; i += 1) {
    if (pointInPoly(GLOBE_LAND[i], lon, lat)) return true;
  }
  return false;
}

function createShader(
  gl: WebGLRenderingContext,
  type: number,
  src: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

const VERT_SRC = `
  attribute vec3 aPos;
  attribute float aKind;
  attribute float aPhase;

  uniform float uRotY;
  uniform float uTiltX;
  uniform float uHover;
  uniform float uTime;
  uniform vec2 uCursor;
  uniform float uPixelRatio;

  varying float vKind;
  varying float vDepth;
  varying float vGlow;
  varying float vRim;

  void main() {
    float cy = cos(uRotY);
    float sy = sin(uRotY);
    float cx = cos(uTiltX);
    float sx = sin(uTiltX);

    // Subtle organic breathing & orbital shimmer for outer dust particles
    float orbit = aKind > 1.5 ? 1.0 + 0.035 * sin(uTime * 1.4 + aPhase * 6.2831) : 1.0;
    vec3 p = aPos * orbit;

    // Rotate around Y (planet spin)
    vec3 r1 = vec3(
      p.x * cy + p.z * sy,
      p.y,
      -p.x * sy + p.z * cy
    );

    // Axial tilt around X
    vec3 r2 = vec3(
      r1.x,
      r1.y * cx - r1.z * sx,
      r1.y * sx + r1.z * cx
    );

    // Gentle cursor magnetic push when hovered
    float cursorDist = distance(r2.xy * 0.80, uCursor);
    float localGlow = uHover * smoothstep(0.60, 0.0, cursorDist);
    vec3 pushed = r2 * (1.0 + localGlow * 0.045);

    float perspective = 2.65 / (2.65 - pushed.z * 0.62);
    vec2 screenPos = pushed.xy * 0.80 * perspective;

    gl_Position = vec4(screenPos, -pushed.z * 0.4, 1.0);

    float front = smoothstep(-0.75, 0.95, pushed.z);
    vDepth = front;
    vKind = aKind;
    vGlow = clamp(uHover * 0.55 + localGlow * 1.15, 0.0, 1.5);
    vRim = smoothstep(0.55, 1.02, length(r2.xy));

    float baseSize = aKind > 1.5 ? 2.5 : (aKind > 0.5 ? 1.75 : 1.15);
    float twinkle = 0.88 + 0.24 * sin(uTime * 2.2 + aPhase * 25.0);
    gl_PointSize = (baseSize * (0.65 + 0.55 * front) + vGlow * 1.2) * twinkle * uPixelRatio;
  }
`;

const FRAG_SRC = `
  precision mediump float;

  varying float vKind;
  varying float vDepth;
  varying float vGlow;
  varying float vRim;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = dot(uv, uv);
    if (d > 0.25) discard;

    float soft = exp(-d * 11.5);

    // Palette tuned strictly to #06402B forest green + mint + off-white + gold sparks
    vec3 oceanCol = vec3(0.11, 0.50, 0.36);
    vec3 landCol = vec3(0.84, 0.96, 0.90);
    vec3 beaconCol = vec3(0.95, 0.76, 0.42);
    vec3 hoverCol = vec3(0.98, 0.97, 0.91);

    vec3 baseCol = oceanCol;
    if (vKind > 1.5) {
      baseCol = beaconCol;
    } else if (vKind > 0.5) {
      baseCol = landCol;
    }

    vec3 finalCol = mix(baseCol, hoverCol, clamp(vGlow * 0.42 + vRim * vGlow * 0.28, 0.0, 0.72));

    float baseAlpha = vKind > 1.5 ? 0.92 : (vKind > 0.5 ? 0.78 : 0.22);
    float depthFade = 0.14 + 0.86 * vDepth;
    float alpha = soft * baseAlpha * depthFade * (1.0 + vGlow * 0.35);

    gl_FragColor = vec4(finalCol, clamp(alpha, 0.0, 0.96));
  }
`;

interface ParticleData {
  buffer: Float32Array;
  count: number;
}

function buildGlobeParticles(count: number): ParticleData {
  const stride = 5; // x, y, z, kind (0=ocean, 1=land, 2=beacon/halo), phase
  const data = new Float32Array(count * stride);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  for (let i = 0; i < count; i += 1) {
    const t = (i + 0.5) / count;
    const y0 = 1 - 2 * t;
    const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0));
    const phi = i * goldenAngle;

    // Slight jitter breaks moire banding so particles look organic
    const jitter = ((i * 7919) % 1000) / 1000 - 0.5;
    const x = Math.cos(phi + jitter * 0.014) * r0;
    const z = Math.sin(phi + jitter * 0.014) * r0;
    const y = y0;

    const lat = Math.asin(Math.max(-1, Math.min(1, y))) * (180 / Math.PI);
    const lon = Math.atan2(z, x) * (180 / Math.PI);
    const land = isContinent(lon, lat);

    let kind = land ? 1 : 0;
    let scale = 1.0;

    // ~4% sparkling gold atmosphere & travel beacon particles hovering over globe
    if (i % 27 === 0) {
      kind = 2;
      scale = land ? 1.025 : 1.05 + (((i * 31) % 100) / 100) * 0.06;
    }

    const offset = i * stride;
    data[offset] = x * scale;
    data[offset + 1] = y * scale;
    data[offset + 2] = z * scale;
    data[offset + 3] = kind;
    data[offset + 4] = ((i * 2654435761) % 1000) / 1000;
  }

  return { buffer: data, count };
}

export function ParticleGlobe({
  className = "",
}: {
  className?: string;
}) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const [hovered, setHovered] = React.useState(false);
  const hoverTargetRef = React.useRef(false);
  const cursorTargetRef = React.useRef({ x: 0, y: 0 });

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const isDesktop =
      typeof window !== "undefined" &&
      window.innerWidth >= 768 &&
      (navigator.hardwareConcurrency ?? 4) >= 4;

    // High-density GPU vertex buffer: 220k particles on desktop, 90k on mobile
    const particleCount = isDesktop ? 220000 : 90000;
    const particles = buildGlobeParticles(particleCount);

    const gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
    });

    let rafId = 0;
    let currentRotY = -0.8;
    let currentTiltX = 0.26;
    let currentHover = 0;
    let currentSpinSpeed = reducedMotion ? 0 : 0.28;
    let cursorX = 0;
    let cursorY = 0;
    let lastTime = performance.now();

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      if (gl) {
        gl.viewport(0, 0, canvas.width, canvas.height);
      }
    };

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    if (gl) {
      const vs = createShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = createShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      const prog = gl.createProgram();
      if (!vs || !fs || !prog) return;

      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
      gl.useProgram(prog);

      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, particles.buffer, gl.STATIC_DRAW);

      const strideBytes = 5 * Float32Array.BYTES_PER_ELEMENT;
      const aPos = gl.getAttribLocation(prog, "aPos");
      const aKind = gl.getAttribLocation(prog, "aKind");
      const aPhase = gl.getAttribLocation(prog, "aPhase");

      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, strideBytes, 0);

      gl.enableVertexAttribArray(aKind);
      gl.vertexAttribPointer(
        aKind,
        1,
        gl.FLOAT,
        false,
        strideBytes,
        3 * Float32Array.BYTES_PER_ELEMENT
      );

      gl.enableVertexAttribArray(aPhase);
      gl.vertexAttribPointer(
        aPhase,
        1,
        gl.FLOAT,
        false,
        strideBytes,
        4 * Float32Array.BYTES_PER_ELEMENT
      );

      const uRotY = gl.getUniformLocation(prog, "uRotY");
      const uTiltX = gl.getUniformLocation(prog, "uTiltX");
      const uHover = gl.getUniformLocation(prog, "uHover");
      const uTime = gl.getUniformLocation(prog, "uTime");
      const uCursor = gl.getUniformLocation(prog, "uCursor");
      const uPixelRatio = gl.getUniformLocation(prog, "uPixelRatio");

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.disable(gl.DEPTH_TEST);

      const frame = (now: number) => {
        const dt = Math.min(0.05, (now - lastTime) / 1000);
        lastTime = now;

        const isHover = hoverTargetRef.current;
        const targetSpeed = isHover || reducedMotion ? 0 : 0.28;
        currentSpinSpeed += (targetSpeed - currentSpinSpeed) * Math.min(1, dt * 10);
        currentRotY += dt * currentSpinSpeed;

        const targetHoverVal = isHover ? 1 : 0;
        currentHover += (targetHoverVal - currentHover) * Math.min(1, dt * 7);

        cursorX += (cursorTargetRef.current.x - cursorX) * Math.min(1, dt * 10);
        cursorY += (cursorTargetRef.current.y - cursorY) * Math.min(1, dt * 10);

        const targetTilt = isHover ? 0.26 - cursorY * 0.14 : 0.26;
        currentTiltX += (targetTilt - currentTiltX) * Math.min(1, dt * 6);

        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);

        const dpr = Math.min(2, window.devicePixelRatio || 1);
        gl.uniform1f(uRotY, currentRotY);
        gl.uniform1f(uTiltX, currentTiltX);
        gl.uniform1f(uHover, currentHover);
        gl.uniform1f(uTime, now / 1000);
        gl.uniform2f(uCursor, cursorX, cursorY);
        gl.uniform1f(uPixelRatio, dpr);

        gl.drawArrays(gl.POINTS, 0, particles.count);
        rafId = requestAnimationFrame(frame);
      };

      rafId = requestAnimationFrame(frame);

      return () => {
        cancelAnimationFrame(rafId);
        observer.disconnect();
        gl.deleteBuffer(vbo);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        gl.deleteProgram(prog);
      };
    }

    // 2D fallback if WebGL is unavailable in environment
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const fallbackCount = 2600;
    const frame2d = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const isHover = hoverTargetRef.current;
      const targetSpeed = isHover || reducedMotion ? 0 : 0.28;
      currentSpinSpeed += (targetSpeed - currentSpinSpeed) * Math.min(1, dt * 10);
      currentRotY += dt * currentSpinSpeed;
      currentHover += ((isHover ? 1 : 0) - currentHover) * Math.min(1, dt * 7);

      const w = canvas.width;
      const h = canvas.height;
      const cx = w / 2;
      const cy = h / 2;
      const R = Math.min(w, h) * 0.4;
      ctx.clearRect(0, 0, w, h);

      const cosY = Math.cos(currentRotY);
      const sinY = Math.sin(currentRotY);

      for (let i = 0; i < fallbackCount; i += 1) {
        const idx = i * Math.floor(particles.count / fallbackCount) * 5;
        const px = particles.buffer[idx];
        const py = particles.buffer[idx + 1];
        const pz = particles.buffer[idx + 2];
        const kind = particles.buffer[idx + 3];

        const rx = px * cosY + pz * sinY;
        const rz = -px * sinY + pz * cosY;
        if (rz < -0.1) continue;

        const alpha = (0.2 + 0.8 * rz) * (kind > 0.5 ? 0.9 : 0.35);
        ctx.fillStyle =
          currentHover > 0.3
            ? `rgba(246, 247, 244, ${alpha})`
            : kind > 1.5
              ? `rgba(233, 180, 92, ${alpha})`
              : kind > 0.5
                ? `rgba(214, 245, 229, ${alpha})`
                : `rgba(78, 168, 128, ${alpha})`;
        ctx.beginPath();
        ctx.arc(cx + rx * R, cy - py * R, kind > 0.5 ? 1.8 : 1.1, 0, Math.PI * 2);
        ctx.fill();
      }
      rafId = requestAnimationFrame(frame2d);
    };
    rafId = requestAnimationFrame(frame2d);
    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, []);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
    cursorTargetRef.current = { x: nx, y: ny };
  };

  return (
    <div
      data-globe-container
      data-hovered={hovered ? "true" : "false"}
      onPointerEnter={() => {
        hoverTargetRef.current = true;
        setHovered(true);
      }}
      onPointerLeave={() => {
        hoverTargetRef.current = false;
        setHovered(false);
      }}
      onPointerMove={handlePointerMove}
      className={`relative aspect-square w-full max-w-[460px] select-none cursor-grab ${className}`}
    >
      {/* Dynamic emerald & warm gold atmosphere glow that blooms when hovered */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-[12%] rounded-full transition-all duration-500"
        style={{
          background: hovered
            ? "radial-gradient(circle, rgba(233,180,92,0.28) 0%, rgba(108,209,165,0.26) 44%, transparent 72%)"
            : "radial-gradient(circle, rgba(108,209,165,0.16) 0%, rgba(18,92,62,0.14) 48%, transparent 72%)",
          boxShadow: hovered
            ? "0 0 88px rgba(217, 245, 229, 0.22), inset 0 0 44px rgba(233, 180, 92, 0.16)"
            : "0 0 42px rgba(47, 166, 119, 0.14)",
          transform: hovered ? "scale(1.06)" : "scale(1)",
        }}
      />
      <canvas
        ref={canvasRef}
        aria-label="Interactive 3D trekko particle globe"
        className="relative z-10 h-full w-full block"
      />
    </div>
  );
}
