"use client";

import * as React from "react";
import { useRef, useMemo, useState, useCallback, Suspense } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls, Html, useTexture } from "@react-three/drei";
import { MapPin } from "lucide-react";
import * as THREE from "three";
import { cn } from "@/lib/utils";

// ============================================================================
// Types
// ============================================================================

export interface GlobeMarker {
  lat: number;
  lng: number;
  src: string;
  label?: string;
  size?: number;
}

export interface Globe3DConfig {
  /** Globe radius */
  radius?: number;
  /** Globe base color (used as fallback or tint) */
  globeColor?: string;
  /** URL to the Earth texture map */
  textureUrl?: string;
  /** URL to the bump/elevation map for terrain */
  bumpMapUrl?: string;
  /** Whether to show atmosphere glow */
  showAtmosphere?: boolean;
  /** Atmosphere color */
  atmosphereColor?: string;
  /** Atmosphere intensity */
  atmosphereIntensity?: number;
  /** Atmosphere blur/softness (higher = more diffuse, default 3) */
  atmosphereBlur?: number;
  /** Terrain bump scale (0 = flat, higher = more pronounced) */
  bumpScale?: number;
  /** Auto rotate speed (0 = disabled) */
  autoRotateSpeed?: number;
  /** Stop automatic rotation while pointer hovers the globe */
  pauseOnHover?: boolean;
  /** Render high-density low-glow ambient & coastal micro-particles */
  showParticles?: boolean;
  /** Ambient particle count */
  particleCount?: number;
  /** Particle glow multiplier (keep low for subtle non-intrusive shimmer) */
  particleGlow?: number;
  /** Enable zoom */
  enableZoom?: boolean;
  /** Enable pan */
  enablePan?: boolean;
  /** Min zoom distance */
  minDistance?: number;
  /** Max zoom distance */
  maxDistance?: number;
  /** Initial rotation */
  initialRotation?: { x: number; y: number };
  /** Marker default size */
  markerSize?: number;
  /** Show wireframe overlay */
  showWireframe?: boolean;
  /** Wireframe color */
  wireframeColor?: string;
  /** Ambient light intensity */
  ambientIntensity?: number;
  /** Point light intensity */
  pointLightIntensity?: number;
  /** Background color (null for transparent) */
  backgroundColor?: string | null;
}

interface Globe3DProps {
  /** Array of markers to display on the globe */
  markers?: GlobeMarker[];
  /** Globe configuration */
  config?: Globe3DConfig;
  /** Additional CSS classes */
  className?: string;
  /** Callback when a marker is clicked */
  onMarkerClick?: (marker: GlobeMarker) => void;
  /** Callback when a marker is hovered */
  onMarkerHover?: (marker: GlobeMarker | null) => void;
}

// ============================================================================
// Constants - Earth Texture URLs (NASA Blue Marble)
// ============================================================================

const DEFAULT_EARTH_TEXTURE =
  "https://cdn.21st.dev/assets/localized/228deba2e4b600146bdcb6cfa359b8ead6aacc2b1c13550a29cd82824cfa1c01.jpg";
const DEFAULT_BUMP_TEXTURE =
  "https://cdn.21st.dev/assets/localized/839b12da2e4dd346b256cebae72e10c479a102c8980a22084c41275e4b9a0e12.png";

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Convert latitude/longitude to 3D cartesian coordinates
 */
function latLngToVector3(
  lat: number,
  lng: number,
  radius: number
): THREE.Vector3 {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lng + 180) * (Math.PI / 180);

  const x = -(radius * Math.sin(phi) * Math.cos(theta));
  const z = radius * Math.sin(phi) * Math.sin(theta);
  const y = radius * Math.cos(phi);

  return new THREE.Vector3(x, y, z);
}

// ============================================================================
// Error Boundary for offline / texture resilience
// ============================================================================

class GlobeTextureBoundary extends React.Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

// ============================================================================
// Dense Low-Glow Particle Field around the Real World Globe
// ============================================================================

function ParticleShell({
  radius,
  count,
  glow,
  hovered,
}: {
  radius: number;
  count: number;
  glow: number;
  hovered: boolean;
}) {
  const { geometry, material } = useMemo(() => {
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const kinds = new Float32Array(count);

    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    // Deterministic hash avoids Fibonacci lattice moire stripes across continents
    const hash = (n: number) => {
      const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
      return x - Math.floor(x);
    };

    for (let i = 0; i < count; i += 1) {
      const u = hash(i * 3 + 1) * 2 - 1;
      const theta = hash(i * 3 + 2) * Math.PI * 2 + (i % 13) * (goldenAngle * 0.01);
      const r0 = Math.sqrt(Math.max(0, 1 - u * u));

      // Blend a dense subtle surface mist with gently fading orbital stardust (no hard ring)
      const isOuter = i % 5 === 0;
      const radialSpread = hash(i * 3 + 3);
      const shellScale = isOuter
        ? 1.03 + Math.pow(radialSpread, 1.8) * 0.42
        : 1.004 + radialSpread * 0.024;

      positions[i * 3] = Math.cos(theta) * r0 * radius * shellScale;
      positions[i * 3 + 1] = u * radius * shellScale;
      positions[i * 3 + 2] = Math.sin(theta) * r0 * radius * shellScale;

      phases[i] = hash(i * 3 + 4);
      kinds[i] = isOuter ? 1.0 : 0.0;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
    geo.setAttribute("aKind", new THREE.BufferAttribute(kinds, 1));

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uHover: { value: 0 },
        uGlow: { value: glow },
      },
      vertexShader: `
        attribute float aPhase;
        attribute float aKind;
        uniform float uTime;
        uniform float uHover;
        uniform float uGlow;
        varying float vAlpha;
        varying float vKind;

        void main() {
          vKind = aKind;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;

          float pulse = 0.88 + 0.12 * sin(uTime * 1.1 + aPhase * 6.2831);
          float basePt = aKind > 0.5 ? 1.35 : 0.95;
          gl_PointSize = basePt * (1.0 + uHover * 0.08) * (5.8 / max(1.0, -mvPosition.z));

          float baseAlpha = aKind > 0.5 ? 0.16 : 0.075;
          vAlpha = baseAlpha * uGlow * pulse * (1.0 + uHover * 0.18);
        }
      `,
      fragmentShader: `
        varying float vAlpha;
        varying float vKind;
        void main() {
          vec2 uv = gl_PointCoord - vec2(0.5);
          float d = dot(uv, uv);
          if (d > 0.25) discard;
          float falloff = smoothstep(0.25, 0.02, d);

          vec3 mintCol = vec3(0.74, 0.94, 0.84);
          vec3 goldCol = vec3(0.92, 0.78, 0.48);
          vec3 col = vKind > 0.5 ? goldCol : mintCol;
          gl_FragColor = vec4(col, falloff * vAlpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    return { geometry: geo, material: mat };
  }, [count, glow, radius]);

  React.useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  useFrame((state) => {
    material.uniforms.uTime.value = state.clock.elapsedTime;
    const target = hovered ? 1 : 0;
    material.uniforms.uHover.value += (target - material.uniforms.uHover.value) * 0.1;
  });

  return <points geometry={geometry} material={material} />;
}

// ============================================================================
// Marker Component (static - rotation handled by parent group)
// ============================================================================

interface MarkerProps {
  marker: GlobeMarker;
  radius: number;
  defaultSize: number;
  onClick?: (marker: GlobeMarker) => void;
  onHover?: (marker: GlobeMarker | null) => void;
}

function Marker({
  marker,
  radius,
  defaultSize: _defaultSize,
  onClick,
  onHover,
}: MarkerProps) {
  const [hovered, setHovered] = useState(false);
  const [isVisible, setIsVisible] = useState(true);
  const groupRef = useRef<THREE.Group>(null);
  const imageGroupRef = useRef<THREE.Group>(null);
  const { camera } = useThree();

  // Surface position (where the line starts)
  const surfacePosition = useMemo(() => {
    return latLngToVector3(marker.lat, marker.lng, radius * 1.001);
  }, [marker.lat, marker.lng, radius]);

  // Top of the line (where the image is) - positioned further out to prevent going inside globe
  const topPosition = useMemo(() => {
    return latLngToVector3(marker.lat, marker.lng, radius * 1.18);
  }, [marker.lat, marker.lng, radius]);

  const lineHeight = topPosition.distanceTo(surfacePosition);

  // Check if marker is facing the camera
  useFrame(() => {
    if (!imageGroupRef.current) return;

    const worldPos = new THREE.Vector3();
    imageGroupRef.current.getWorldPosition(worldPos);

    const markerDirection = worldPos.clone().normalize();
    const cameraDirection = camera.position.clone().normalize();
    const dot = markerDirection.dot(cameraDirection);

    setIsVisible(dot > 0.1);
  });

  const handlePointerEnter = useCallback(() => {
    setHovered(true);
    onHover?.(marker);
  }, [marker, onHover]);

  const handlePointerLeave = useCallback(() => {
    setHovered(false);
    onHover?.(null);
  }, [onHover]);

  const handleClick = useCallback(() => {
    onClick?.(marker);
  }, [marker, onClick]);

  // Calculate line center and orientation
  const { lineCenter, lineQuaternion } = useMemo(() => {
    const center = surfacePosition.clone().lerp(topPosition, 0.5);
    const direction = topPosition.clone().sub(surfacePosition).normalize();
    const quaternion = new THREE.Quaternion();
    quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
    return { lineCenter: center, lineQuaternion: quaternion };
  }, [surfacePosition, topPosition]);

  return (
    <group ref={groupRef} visible={isVisible}>
      {/* Pin line from surface to image - properly oriented */}
      <mesh position={lineCenter} quaternion={lineQuaternion}>
        <cylinderGeometry args={[0.005, 0.005, lineHeight, 8]} />
        <meshBasicMaterial
          color={hovered ? "#ffffff" : "#d4e5da"}
          transparent
          opacity={hovered ? 0.92 : 0.72}
        />
      </mesh>

      {/* Pin point at the surface */}
      <mesh position={surfacePosition} quaternion={lineQuaternion}>
        <coneGeometry args={[0.02, 0.05, 8]} />
        <meshBasicMaterial color={hovered ? "#E9B45C" : "#6CD1A5"} />
      </mesh>

      {/* Circular trip image + Lucide icon pill at top */}
      <group ref={imageGroupRef} position={topPosition}>
        <Html
          center
          style={{
            pointerEvents: isVisible ? "auto" : "none",
            opacity: isVisible ? 1 : 0,
            transition: "opacity 0.18s ease-out",
          }}
        >
          <div
            className="flex flex-col items-center gap-1 select-none"
            onMouseEnter={handlePointerEnter}
            onMouseLeave={handlePointerLeave}
            onClick={handleClick}
          >
            <div
              className={cn(
                "size-7 cursor-pointer overflow-hidden rounded-full border-2 border-[#F6F7F4] bg-[#06402B] shadow-md transition-transform duration-200",
                hovered && "scale-115 border-[#E9B45C] shadow-xl"
              )}
            >
              <img
                src={marker.src}
                alt={marker.label || "Trip"}
                className="h-full w-full object-cover"
                draggable={false}
              />
            </div>
            {marker.label && (
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-white/25 bg-[#04281B]/90 px-2 py-0.5 text-[10.5px] font-semibold text-[#F6F7F4] shadow-sm backdrop-blur-sm">
                <MapPin className="size-3 text-[#E9B45C] shrink-0" />
                {marker.label}
              </span>
            )}
          </div>
        </Html>
      </group>
    </group>
  );
}

// ============================================================================
// Rotating Globe with Textured Earth + Particle Shell + Markers
// ============================================================================

interface RotatingGlobeProps {
  config: Required<Globe3DConfig>;
  markers: GlobeMarker[];
  hovered: boolean;
  onMarkerClick?: (marker: GlobeMarker) => void;
  onMarkerHover?: (marker: GlobeMarker | null) => void;
}

function TexturedEarth({
  config,
}: {
  config: Required<Globe3DConfig>;
}) {
  const [earthTexture, bumpTexture] = useTexture([
    config.textureUrl,
    config.bumpMapUrl,
  ]);

  useMemo(() => {
    if (earthTexture) {
      earthTexture.colorSpace = THREE.SRGBColorSpace;
      earthTexture.anisotropy = 16;
    }
    if (bumpTexture) {
      bumpTexture.anisotropy = 8;
    }
  }, [earthTexture, bumpTexture]);

  const geometry = useMemo(() => {
    return new THREE.SphereGeometry(config.radius, 64, 64);
  }, [config.radius]);

  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial
        map={earthTexture}
        bumpMap={bumpTexture}
        bumpScale={config.bumpScale * 0.05}
        roughness={0.75}
        metalness={0.0}
      />
    </mesh>
  );
}

function FallbackSphere({ config }: { config: Required<Globe3DConfig> }) {
  const geometry = useMemo(
    () => new THREE.SphereGeometry(config.radius, 64, 64),
    [config.radius]
  );
  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial color={config.globeColor} roughness={0.8} metalness={0.05} />
    </mesh>
  );
}

function RotatingGlobe({
  config,
  markers,
  hovered,
  onMarkerClick,
  onMarkerHover,
}: RotatingGlobeProps) {
  const groupRef = useRef<THREE.Group>(null);

  const wireframeGeometry = useMemo(() => {
    return new THREE.SphereGeometry(config.radius * 1.002, 32, 16);
  }, [config.radius]);

  return (
    <group
      ref={groupRef}
      rotation={[config.initialRotation.x, config.initialRotation.y, 0]}
    >
      {/* Real-world Earth mesh with offline/error-safe fallback */}
      <GlobeTextureBoundary fallback={<FallbackSphere config={config} />}>
        <TexturedEarth config={config} />
      </GlobeTextureBoundary>

      {/* High-density subtle particle shell */}
      {config.showParticles && (
        <ParticleShell
          radius={config.radius}
          count={config.particleCount}
          glow={config.particleGlow}
          hovered={hovered}
        />
      )}

      {/* Wireframe overlay */}
      {config.showWireframe && (
        <mesh geometry={wireframeGeometry}>
          <meshBasicMaterial
            color={config.wireframeColor}
            wireframe
            transparent
            opacity={0.08}
          />
        </mesh>
      )}

      {/* Trip Markers */}
      {markers.map((marker, index) => (
        <Marker
          key={`marker-${index}-${marker.lat}-${marker.lng}`}
          marker={marker}
          radius={config.radius}
          defaultSize={config.markerSize}
          onClick={onMarkerClick}
          onHover={onMarkerHover}
        />
      ))}
    </group>
  );
}

// ============================================================================
// Atmosphere Component (stays static - doesn't rotate)
// ============================================================================

interface AtmosphereProps {
  radius: number;
  color: string;
  intensity: number;
  blur: number;
}

function Atmosphere({ radius, color, intensity, blur }: AtmosphereProps) {
  const fresnelPower = Math.max(0.5, 5 - blur);

  const atmosphereMaterial = useMemo(() => {
    return new THREE.ShaderMaterial({
      uniforms: {
        atmosphereColor: { value: new THREE.Color(color) },
        intensity: { value: intensity },
        fresnelPower: { value: fresnelPower },
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vPosition;
        void main() {
          vNormal = normalize(normalMatrix * normal);
          vPosition = (modelViewMatrix * vec4(position, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
        fragmentShader: `
        uniform vec3 atmosphereColor;
        uniform float intensity;
        uniform float fresnelPower;
        varying vec3 vNormal;
        varying vec3 vPosition;
        void main() {
          float rim = max(0.0, dot(vNormal, normalize(-vPosition)));
          float glow = pow(clamp(1.0 - rim, 0.0, 1.0), fresnelPower) * smoothstep(0.0, 0.42, rim);
          gl_FragColor = vec4(atmosphereColor, glow * intensity);
        }
      `,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    });
  }, [color, intensity, fresnelPower]);

  return (
    <mesh scale={[1.1, 1.1, 1.1]}>
      <sphereGeometry args={[radius, 64, 32]} />
      <primitive object={atmosphereMaterial} attach="material" />
    </mesh>
  );
}

// ============================================================================
// Scene Component
// ============================================================================

interface SceneProps {
  markers: GlobeMarker[];
  config: Required<Globe3DConfig>;
  hovered: boolean;
  onMarkerClick?: (marker: GlobeMarker) => void;
  onMarkerHover?: (marker: GlobeMarker | null) => void;
}

function Scene({
  markers,
  config,
  hovered,
  onMarkerClick,
  onMarkerHover,
}: SceneProps) {
  const { camera, size } = useThree();

  // Keep globe, particle halo, and protruding trip badges unclipped on narrow viewports
  React.useEffect(() => {
    const aspect = size.width / Math.max(size.height, 1);
    const responsiveScale = aspect < 1.15 ? 1.15 / Math.max(aspect, 0.78) : 1;
    camera.position.set(0, 0, config.radius * 3.65 * responsiveScale);
    camera.lookAt(0, 0, 0);
  }, [camera, config.radius, size.width, size.height]);

  const shouldAutoRotate =
    config.autoRotateSpeed > 0 && !(config.pauseOnHover && hovered);

  return (
    <>
      <ambientLight intensity={config.ambientIntensity} />
      <directionalLight
        position={[config.radius * 5, config.radius * 2, config.radius * 5]}
        intensity={config.pointLightIntensity}
        color="#ffffff"
      />
      <directionalLight
        position={[-config.radius * 3, config.radius, -config.radius * 2]}
        intensity={config.pointLightIntensity * 0.35}
        color="#a7f3d0"
      />

      <RotatingGlobe
        config={config}
        markers={markers}
        hovered={hovered}
        onMarkerClick={onMarkerClick}
        onMarkerHover={onMarkerHover}
      />

      {config.showAtmosphere && (
        <Atmosphere
          radius={config.radius}
          color={config.atmosphereColor}
          intensity={config.atmosphereIntensity}
          blur={config.atmosphereBlur}
        />
      )}

      <OrbitControls
        makeDefault
        enablePan={config.enablePan}
        enableZoom={config.enableZoom}
        minDistance={config.minDistance}
        maxDistance={config.maxDistance}
        rotateSpeed={0.45}
        autoRotate={shouldAutoRotate}
        autoRotateSpeed={config.autoRotateSpeed}
        enableDamping
        dampingFactor={0.08}
      />
    </>
  );
}

// ============================================================================
// Loading Fallback
// ============================================================================

function LoadingFallback() {
  return (
    <Html center>
      <div className="flex shrink-0 flex-col items-center gap-3">
        <span className="inline-block shrink-0 text-sm text-[#F6F7F4]/70">
          Loading globe...
        </span>
      </div>
    </Html>
  );
}

// ============================================================================
// Main Globe3D Component
// ============================================================================

const isFinePointer =
  typeof window !== "undefined" &&
  window.innerWidth >= 768 &&
  (navigator.hardwareConcurrency ?? 4) >= 4;

const defaultConfig: Required<Globe3DConfig> = {
  radius: 2,
  globeColor: "#0a4c33",
  textureUrl: DEFAULT_EARTH_TEXTURE,
  bumpMapUrl: DEFAULT_BUMP_TEXTURE,
  showAtmosphere: true,
  atmosphereColor: "#6CD1A5",
  atmosphereIntensity: 0.45,
  atmosphereBlur: 2.2,
  bumpScale: 3,
  autoRotateSpeed: 0.55,
  pauseOnHover: true,
  showParticles: true,
  particleCount: isFinePointer ? 600000 : 220000,
  particleGlow: 0.75,
  enableZoom: false,
  enablePan: false,
  minDistance: 5,
  maxDistance: 15,
  initialRotation: { x: 0.25, y: -2.05 },
  markerSize: 0.06,
  showWireframe: false,
  wireframeColor: "#6CD1A5",
  ambientIntensity: 0.9,
  pointLightIntensity: 1.75,
  backgroundColor: null,
};

export function Globe3D({
  markers = [],
  config = {},
  className,
  onMarkerClick,
  onMarkerHover,
}: Globe3DProps) {
  const [hovered, setHovered] = useState(false);

  const mergedConfig = useMemo(
    () => ({ ...defaultConfig, ...config }),
    [config]
  );

  return (
    <div
      data-globe-container
      data-hovered={hovered ? "true" : "false"}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      className={cn(
        "relative h-[460px] sm:h-[520px] w-full cursor-grab active:cursor-grabbing",
        className
      )}
    >
      <Canvas
        gl={{
          antialias: true,
          alpha: true,
          powerPreference: "high-performance",
        }}
        dpr={[1, 2]}
        camera={{
          fov: 45,
          near: 0.1,
          far: 1000,
          position: [0, 0, mergedConfig.radius * 3.65],
        }}
        style={{
          background: mergedConfig.backgroundColor || "transparent",
        }}
      >
        <Suspense fallback={<LoadingFallback />}>
          <Scene
            markers={markers}
            config={mergedConfig}
            hovered={hovered}
            onMarkerClick={onMarkerClick}
            onMarkerHover={onMarkerHover}
          />
        </Suspense>
      </Canvas>
    </div>
  );
}

export default Globe3D;
