import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  generateLevel,
  SLOTS_PER_RING,
  type LevelBlueprint,
  type SegmentKind,
} from './levelGenerator.ts';
import { soundEngine } from './sound.ts';
import type { MultiplayerPlayerState } from '../shared/protocol.ts';

export interface GameHudTelemetry {
  score: number;
  level: number;
  ringIndex: number;
  totalRings: number;
  combo: number;
  isFireball: boolean;
  y: number;
  towerAngle: number;
  stunned: boolean;
}

export interface OpponentScreenTag {
  id: string;
  name: string;
  color: string;
  level: number;
  score: number;
  x: number;
  y: number;
  visible: boolean;
  offscreen: 'above' | 'below' | null;
}

interface HelixCanvasProps {
  seed: number;
  ballColor: string;
  active: boolean;
  paused: boolean;
  resetToken: number;
  isMultiplayer: boolean;
  localPlayerId: string | null;
  opponents: MultiplayerPlayerState[];
  onTelemetry: (data: GameHudTelemetry) => void;
  onGameOver: (finalScore: number, level: number, maxCombo: number) => void;
  onLevelComplete: (level: number, bonus: number) => void;
  onOpponentTags?: (tags: OpponentScreenTag[]) => void;
}

interface ActiveRing {
  index: number;
  y: number;
  group: THREE.Group;
  segments: SegmentKind[];
  segmentMeshes: (THREE.Group | null)[];
  spinSpeed: number;
  spinOffset: number;
  cleared: boolean;
  isFinish: boolean;
  gemMesh: THREE.Mesh | null;
  gemSlot: number | null;
  gemCollected: boolean;
}

interface FlyingShard {
  mesh: THREE.Object3D;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  life: number;
}

interface ParticleDrop {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

interface SplatDecal {
  mesh: THREE.Mesh;
  life: number;
}

const PILLAR_RADIUS = 1.05;
const RING_INNER_R = 1.06;
const RING_OUTER_R = 2.85;
const RING_HEIGHT = 0.42;
const BALL_RADIUS = 0.34;
const BALL_ORBIT_R = 2.02;
const GRAVITY = -30.0;
const BOUNCE_VELOCITY = 11.4;
const MAX_FALL_SPEED = -22.0;
const SLOT_ANGLE = (Math.PI * 2) / SLOTS_PER_RING;

const _tmpVec = new THREE.Vector3();

function createWedgeGeometry(): THREE.ExtrudeGeometry {
  const pad = 0.025;
  const startA = -SLOT_ANGLE / 2 + pad;
  const endA = SLOT_ANGLE / 2 - pad;

  const shape = new THREE.Shape();
  shape.moveTo(Math.cos(startA) * RING_INNER_R, Math.sin(startA) * RING_INNER_R);
  shape.absarc(0, 0, RING_OUTER_R, startA, endA, false);
  shape.lineTo(Math.cos(endA) * RING_INNER_R, Math.sin(endA) * RING_INNER_R);
  shape.absarc(0, 0, RING_INNER_R, endA, startA, true);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: RING_HEIGHT - 0.08,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.03,
    bevelSegments: 2,
    curveSegments: 8,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -(RING_HEIGHT - 0.08) / 2, 0);
  return geo;
}

function createHazardStripeGeometry(): THREE.ExtrudeGeometry {
  const pad = 0.07;
  const startA = -SLOT_ANGLE / 2 + pad;
  const endA = SLOT_ANGLE / 2 - pad;
  const rIn = RING_INNER_R + 0.18;
  const rOut = RING_OUTER_R - 0.14;

  const shape = new THREE.Shape();
  shape.moveTo(Math.cos(startA) * rIn, Math.sin(startA) * rIn);
  shape.absarc(0, 0, rOut, startA, endA, false);
  shape.lineTo(Math.cos(endA) * rIn, Math.sin(endA) * rIn);
  shape.absarc(0, 0, rIn, endA, startA, true);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.05,
    bevelEnabled: false,
    curveSegments: 6,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, RING_HEIGHT / 2 + 0.015, 0);
  return geo;
}

function createPillarTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 256, 512);

  for (let y = 0; y < 512; y += 32) {
    ctx.fillStyle = y % 64 === 0 ? 'rgba(15,23,42,0.06)' : 'rgba(15,23,42,0.02)';
    ctx.fillRect(0, y, 256, 12);
  }

  for (let x = 0; x < 256; x += 32) {
    ctx.fillStyle = 'rgba(148,163,184,0.12)';
    ctx.fillRect(x, 0, 2, 512);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 14);
  return tex;
}

function normalizeAngle(a: number): number {
  const twoPi = Math.PI * 2;
  return ((a % twoPi) + twoPi) % twoPi;
}

export function HelixCanvas({
  seed,
  ballColor,
  active,
  paused,
  resetToken,
  isMultiplayer,
  localPlayerId,
  opponents,
  onTelemetry,
  onGameOver,
  onLevelComplete,
  onOpponentTags,
}: HelixCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);

  const propsRef = useRef({
    seed,
    ballColor,
    active,
    paused,
    isMultiplayer,
    localPlayerId,
    opponents,
    onTelemetry,
    onGameOver,
    onLevelComplete,
    onOpponentTags,
  });

  useEffect(() => {
    propsRef.current = {
      seed,
      ballColor,
      active,
      paused,
      isMultiplayer,
      localPlayerId,
      opponents,
      onTelemetry,
      onGameOver,
      onLevelComplete,
      onOpponentTags,
    };
  }, [
    seed,
    ballColor,
    active,
    paused,
    isMultiplayer,
    localPlayerId,
    opponents,
    onTelemetry,
    onGameOver,
    onLevelComplete,
    onOpponentTags,
  ]);

  const resetActionRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if ((resetToken > 0 || seed !== 1) && resetActionRef.current) {
      resetActionRef.current();
    }
  }, [resetToken, seed]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const probe = document.createElement('canvas').getContext('webgl2');
      if (!probe) return true;
      const ext = probe.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
      const gpu = String(probe.getParameter(param));
      probe.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth || 1280, container.clientHeight || 720);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(
      48,
      (container.clientWidth || 1280) / (container.clientHeight || 720),
      0.1,
      180
    );

    // Three-point lighting rig
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.75);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.85);
    keyLight.position.set(8, 16, 11);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 65;
    keyLight.shadow.camera.left = -8;
    keyLight.shadow.camera.right = 8;
    keyLight.shadow.camera.top = 12;
    keyLight.shadow.camera.bottom = -12;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);
    scene.add(keyLight.target);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.9);
    rimLight.position.set(-9, 6, -10);
    scene.add(rimLight);

    // Shared geometries
    const wedgeGeo = createWedgeGeometry();
    const stripeGeo = createHazardStripeGeometry();
    const gemGeo = new THREE.OctahedronGeometry(0.28, 0);
    const dropletGeo = new THREE.SphereGeometry(0.08, 8, 8);
    const splatGeo = new THREE.CircleGeometry(0.42, 16);
    splatGeo.rotateX(-Math.PI / 2);

    const pillarTex = createPillarTexture();
    pillarTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const pillarGeo = new THREE.CylinderGeometry(PILLAR_RADIUS, PILLAR_RADIUS, 160, 36);
    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      map: pillarTex,
      roughness: 0.42,
      metalness: 0.08,
    });
    const pillarMesh = new THREE.Mesh(pillarGeo, pillarMat);
    pillarMesh.receiveShadow = true;
    scene.add(pillarMesh);

    // Tower rotation root
    const towerGroup = new THREE.Group();
    scene.add(towerGroup);

    // Composite 3D Player Ball (3-part procedural group)
    const ballRoot = new THREE.Group();
    const ballMeshGroup = new THREE.Group();
    ballRoot.add(ballMeshGroup);

    const ballCoreGeo = new THREE.SphereGeometry(BALL_RADIUS * 0.56, 20, 20);
    const ballCoreMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(propsRef.current.ballColor),
      emissiveIntensity: 0.9,
      roughness: 0.2,
      metalness: 0.1,
    });
    const ballCore = new THREE.Mesh(ballCoreGeo, ballCoreMat);
    ballMeshGroup.add(ballCore);

    const ballShellGeo = new THREE.SphereGeometry(BALL_RADIUS, 28, 28);
    const ballShellMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(propsRef.current.ballColor),
      roughness: 0.14,
      metalness: 0.12,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    });
    const ballShell = new THREE.Mesh(ballShellGeo, ballShellMat);
    ballShell.castShadow = true;
    ballMeshGroup.add(ballShell);

    const ballGyroGeo = new THREE.TorusGeometry(BALL_RADIUS * 1.12, 0.045, 10, 28);
    const ballGyroMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.2,
      metalness: 0.85,
      emissive: new THREE.Color(propsRef.current.ballColor),
      emissiveIntensity: 0.3,
    });
    const ballGyro = new THREE.Mesh(ballGyroGeo, ballGyroMat);
    ballGyro.rotation.x = Math.PI / 2.4;
    ballMeshGroup.add(ballGyro);

    // Ball rests on front face (+Z) of the tower
    ballRoot.position.set(0, 2.2, BALL_ORBIT_R);
    scene.add(ballRoot);

    // Grounded contact shadow disc beneath ball
    const shadowDiscGeo = new THREE.CircleGeometry(BALL_RADIUS * 1.15, 24);
    shadowDiscGeo.rotateX(-Math.PI / 2);
    const shadowDiscMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });
    const shadowDisc = new THREE.Mesh(shadowDiscGeo, shadowDiscMat);
    scene.add(shadowDisc);

    // Opponent ghost pool
    const opponentRoot = new THREE.Group();
    towerGroup.add(opponentRoot);
    const opponentMeshes = new Map<
      string,
      {
        group: THREE.Group;
        sphere: THREE.Mesh;
        ring: THREE.Mesh;
        targetY: number;
        targetAngle: number;
      }
    >();

    // Dynamic state
    let activeRings: ActiveRing[] = [];
    const flyingShards: FlyingShard[] = [];
    const particleDrops: ParticleDrop[] = [];
    const splatDecals: SplatDecal[] = [];

    let levelNumber = 1;
    let currentBlueprint: LevelBlueprint;
    let score = 0;
    let maxCombo = 0;
    let combo = 0;
    let isFireball = false;
    let ballY = 2.2;
    let ballVy = 0;
    let lowestY = 2.2;
    let cameraY = 4.6;
    let towerAngle = 0;
    let targetTowerAngle = 0;
    let angularVel = 0;
    let scaleY = 1;
    let scaleYVel = 0;
    let cameraShake = 0;
    let stunnedUntil = 0;
    let gameOverTriggered = false;
    let levelTransitionTimer = 0;
    let currentSafeMat: THREE.MeshPhysicalMaterial | null = null;
    let currentHazardMat: THREE.MeshStandardMaterial | null = null;
    let currentStripeMat: THREE.MeshStandardMaterial | null = null;
    let currentFinishMat: THREE.MeshPhysicalMaterial | null = null;
    let currentGemMat: THREE.MeshStandardMaterial | null = null;

    const bgColorTarget = new THREE.Color('#0d1526');
    const bgColorCurrent = new THREE.Color('#0d1526');
    scene.background = bgColorCurrent;
    scene.fog = new THREE.Fog(bgColorCurrent.getHex(), 18, 60);

    function clearTowerRings() {
      for (const r of activeRings) {
        towerGroup.remove(r.group);
      }
      activeRings = [];
      for (const s of flyingShards) {
        scene.remove(s.mesh);
      }
      flyingShards.length = 0;
      for (const d of particleDrops) {
        scene.remove(d.mesh);
      }
      particleDrops.length = 0;
      for (const sp of splatDecals) {
        towerGroup.remove(sp.mesh);
      }
      splatDecals.length = 0;
    }

    function disposeLevelMaterials() {
      currentSafeMat?.dispose();
      currentHazardMat?.dispose();
      currentStripeMat?.dispose();
      currentFinishMat?.dispose();
      currentGemMat?.dispose();
    }

    function buildLevel(lvl: number) {
      clearTowerRings();
      disposeLevelMaterials();

      currentBlueprint = generateLevel(lvl, propsRef.current.seed);
      const { theme } = currentBlueprint;

      bgColorTarget.set(theme.bgHex);
      pillarMat.color.set(theme.pillarHex);

      currentSafeMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(theme.safeHex),
        roughness: 0.24,
        metalness: 0.08,
        clearcoat: 0.75,
        clearcoatRoughness: 0.14,
      });

      currentHazardMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(theme.hazardHex),
        emissive: new THREE.Color(theme.hazardGlowHex),
        emissiveIntensity: 0.45,
        roughness: 0.55,
        metalness: 0.15,
      });

      currentStripeMat = new THREE.MeshStandardMaterial({
        color: 0xfff1f2,
        emissive: new THREE.Color(theme.hazardGlowHex),
        emissiveIntensity: 0.65,
        roughness: 0.3,
        metalness: 0.3,
      });

      currentFinishMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(theme.finishHex),
        emissive: new THREE.Color(theme.finishHex),
        emissiveIntensity: 0.35,
        roughness: 0.18,
        metalness: 0.55,
        clearcoat: 1.0,
      });

      currentGemMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.85,
        roughness: 0.1,
        metalness: 0.8,
      });

      for (const ringBp of currentBlueprint.rings) {
        const ringGroup = new THREE.Group();
        ringGroup.position.y = ringBp.y;
        ringGroup.rotation.y = ringBp.initialAngle;

        const segmentMeshes: (THREE.Group | null)[] = new Array(SLOTS_PER_RING).fill(
          null
        );

        for (let s = 0; s < SLOTS_PER_RING; s++) {
          const kind = ringBp.segments[s];
          if (kind === 'empty') continue;

          const segContainer = new THREE.Group();
          segContainer.rotation.y = s * SLOT_ANGLE;

          const mat =
            kind === 'finish'
              ? currentFinishMat
              : kind === 'hazard'
                ? currentHazardMat
                : currentSafeMat;

          const wedge = new THREE.Mesh(wedgeGeo, mat);
          wedge.castShadow = true;
          wedge.receiveShadow = true;
          segContainer.add(wedge);

          if (kind === 'hazard') {
            const stripe = new THREE.Mesh(stripeGeo, currentStripeMat);
            segContainer.add(stripe);
          }

          ringGroup.add(segContainer);
          segmentMeshes[s] = segContainer;
        }

        let gemMesh: THREE.Mesh | null = null;
        if (ringBp.gemSlot !== null) {
          gemMesh = new THREE.Mesh(gemGeo, currentGemMat);
          const a = ringBp.gemSlot * SLOT_ANGLE;
          // Three.js rotation.y: local +X rotated by angle a -> (cos a * r, 0, -sin a * r)
          gemMesh.position.set(
            Math.cos(a) * BALL_ORBIT_R,
            0.75,
            -Math.sin(a) * BALL_ORBIT_R
          );
          ringGroup.add(gemMesh);
        }

        towerGroup.add(ringGroup);
        activeRings.push({
          index: ringBp.index,
          y: ringBp.y,
          group: ringGroup,
          segments: ringBp.segments,
          segmentMeshes,
          spinSpeed: ringBp.spinSpeed,
          spinOffset: ringBp.initialAngle,
          cleared: false,
          isFinish: ringBp.isFinish,
          gemMesh,
          gemSlot: ringBp.gemSlot,
          gemCollected: false,
        });
      }

      // Position ball at top of level
      // Align ring 0 so slot 0 faces +Z (ball is at +Z, which in Three.js ring coords is angle = -PI/2)
      // Let's make slot 0 face +Z cleanly by starting towerAngle = 0
      ballY = currentBlueprint.startY;
      ballVy = 0;
      lowestY = ballY;
      cameraY = ballY + 2.4;
      combo = 0;
      isFireball = false;
      levelTransitionTimer = 0;
    }

    function spawnDroplets(x: number, y: number, z: number, colorHex: string, count: number) {
      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(colorHex),
        emissive: new THREE.Color(colorHex),
        emissiveIntensity: 0.4,
        roughness: 0.25,
      });
      for (let i = 0; i < count; i++) {
        const mesh = new THREE.Mesh(dropletGeo, mat);
        mesh.position.set(x, y, z);
        const angle = Math.random() * Math.PI * 2;
        const speed = 1.6 + Math.random() * 3.5;
        scene.add(mesh);
        particleDrops.push({
          mesh,
          vx: Math.cos(angle) * speed,
          vy: 3.5 + Math.random() * 5.0,
          vz: Math.sin(angle) * speed,
          life: 0,
          maxLife: 0.48 + Math.random() * 0.25,
        });
      }
    }

    function spawnSplat(ring: ActiveRing, localWorldAngle: number, colorHex: string) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(colorHex),
        transparent: true,
        opacity: 0.85,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        depthWrite: false,
      });
      const splat = new THREE.Mesh(splatGeo, mat);
      // Place at BALL_ORBIT_R on ring's local coordinate system
      splat.position.set(
        Math.cos(localWorldAngle) * BALL_ORBIT_R,
        RING_HEIGHT / 2 + 0.012,
        -Math.sin(localWorldAngle) * BALL_ORBIT_R
      );
      ring.group.add(splat);
      splatDecals.push({ mesh: splat, life: 4.5 });
    }

    function shatterRing(ring: ActiveRing) {
      if (ring.cleared) return;
      ring.cleared = true;
      if (ring.gemMesh) {
        ring.gemMesh.visible = false;
      }

      for (let s = 0; s < SLOTS_PER_RING; s++) {
        const seg = ring.segmentMeshes[s];
        if (!seg) continue;

        // Convert to world position/rotation before detaching
        const worldPos = new THREE.Vector3();
        const worldQuat = new THREE.Quaternion();
        seg.getWorldPosition(worldPos);
        seg.getWorldQuaternion(worldQuat);

        ring.group.remove(seg);
        seg.position.copy(worldPos);
        seg.quaternion.copy(worldQuat);
        scene.add(seg);

        const totalAngle = ring.group.rotation.y + towerGroup.rotation.y + s * SLOT_ANGLE;
        const outX = Math.cos(totalAngle);
        const outZ = -Math.sin(totalAngle);
        const speed = 5.5 + Math.random() * 4.5;

        flyingShards.push({
          mesh: seg,
          vx: outX * speed,
          vy: 1.5 + Math.random() * 4.0,
          vz: outZ * speed,
          rx: (Math.random() - 0.5) * 8,
          ry: (Math.random() - 0.5) * 8,
          rz: (Math.random() - 0.5) * 8,
          life: 1.1,
        });
      }
    }

    function resetGame() {
      levelNumber = 1;
      score = 0;
      maxCombo = 0;
      combo = 0;
      isFireball = false;
      stunnedUntil = 0;
      gameOverTriggered = false;
      towerAngle = 0;
      targetTowerAngle = 0;
      angularVel = 0;
      towerGroup.rotation.y = 0;
      buildLevel(1);
    }

    resetActionRef.current = resetGame;
    buildLevel(1);

    // Input controls (Pointer drag + Keyboard A/D/Arrows)
    let isDragging = false;
    let lastPointerX = 0;
    const keys = { left: false, right: false };

    const onPointerDown = (e: PointerEvent) => {
      if (!propsRef.current.active || propsRef.current.paused) return;
      isDragging = true;
      lastPointerX = e.clientX;
      angularVel = 0;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!isDragging || !propsRef.current.active || propsRef.current.paused) return;
      const dx = e.clientX - lastPointerX;
      lastPointerX = e.clientX;
      const deltaAngle = dx * 0.0085;
      targetTowerAngle += deltaAngle;
      angularVel = deltaAngle * 35;
    };

    const onPointerUp = () => {
      isDragging = false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A' || e.key === 'ф' || e.key === 'Ф') {
        keys.left = true;
      }
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D' || e.key === 'в' || e.key === 'В') {
        keys.right = true;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A' || e.key === 'ф' || e.key === 'Ф') {
        keys.left = false;
      }
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D' || e.key === 'в' || e.key === 'В') {
        keys.right = false;
      }
    };

    const domElem = renderer.domElement;
    domElem.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const clock = new THREE.Clock();
    let frameId = 0;
    let lastTelemetrySent = 0;
    let fireballTrailTimer = 0;
    let disposed = false;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function getSlotAtBall(ring: ActiveRing): { slot: number; localAngle: number } {
      // Ball sits at world (0, ballY, +BALL_ORBIT_R).
      // Total ring world rotation around Y is totalRot = towerGroup.rotation.y + ring.group.rotation.y.
      // A local point at angle theta in ring space maps to world (cos(theta)*r, sin(theta)*r -> rotated by totalRot):
      // World position of local (x, z) rotated by Y-angle alpha:
      // wx = x*cos(alpha) + z*sin(alpha), wz = -x*sin(alpha) + z*cos(alpha)
      // Since local segment s is centered at (cos(s*SLOT_ANGLE)*r, -sin(s*SLOT_ANGLE)*r),
      // its world angle in XZ from +X toward -Z is (totalRot + s*SLOT_ANGLE).
      // World +Z corresponds to angle = -PI/2 (or 3*PI/2).
      const totalRot = towerGroup.rotation.y + ring.group.rotation.y;
      const localAngle = normalizeAngle(-Math.PI / 2 - totalRot);
      const slot = Math.floor((localAngle + SLOT_ANGLE / 2) / SLOT_ANGLE) % SLOTS_PER_RING;
      return { slot, localAngle };
    }

    function syncOpponents(dt: number) {
      const { isMultiplayer: mp, localPlayerId: selfId, opponents: oppList } = propsRef.current;
      const activeIds = new Set<string>();

      if (mp) {
        for (const opp of oppList) {
          if (opp.id === selfId || !opp.connected) continue;
          activeIds.add(opp.id);

          let entry = opponentMeshes.get(opp.id);
          if (!entry) {
            const g = new THREE.Group();
            const spGeo = new THREE.SphereGeometry(BALL_RADIUS * 0.85, 16, 16);
            const spMat = new THREE.MeshStandardMaterial({
              color: new THREE.Color(opp.color),
              emissive: new THREE.Color(opp.color),
              emissiveIntensity: 0.7,
              transparent: true,
              opacity: 0.78,
              roughness: 0.2,
            });
            const sphere = new THREE.Mesh(spGeo, spMat);
            g.add(sphere);

            const rGeo = new THREE.TorusGeometry(BALL_RADIUS * 1.15, 0.035, 8, 24);
            const rMat = new THREE.MeshBasicMaterial({
              color: 0xffffff,
              transparent: true,
              opacity: 0.7,
            });
            const ring = new THREE.Mesh(rGeo, rMat);
            ring.rotation.x = Math.PI / 2;
            g.add(ring);

            opponentRoot.add(g);
            entry = {
              group: g,
              sphere,
              ring,
              targetY: opp.y,
              targetAngle: opp.towerAngle,
            };
            opponentMeshes.set(opp.id, entry);
          }

          // Smooth damping toward opponent's live Y and angle relative to tower
          // When opponent is on a different level, offset Y subtly or show on same relative scale
          const levelDeltaY = (opp.level - levelNumber) * 45;
          const displayY = opp.y + levelDeltaY;
          entry.targetY = THREE.MathUtils.damp(entry.targetY, displayY, 10, dt);
          entry.targetAngle = THREE.MathUtils.damp(entry.targetAngle, opp.towerAngle, 12, dt);

          const oppWorldAngle = -Math.PI / 2 - entry.targetAngle;
          entry.group.position.set(
            Math.cos(oppWorldAngle) * BALL_ORBIT_R,
            entry.targetY,
            -Math.sin(oppWorldAngle) * BALL_ORBIT_R
          );
          (entry.sphere.material as THREE.MeshStandardMaterial).opacity = opp.stunned ? 0.3 : 0.82;
        }
      }

      // Clean up disconnected opponents
      for (const [id, entry] of opponentMeshes.entries()) {
        if (!activeIds.has(id)) {
          opponentRoot.remove(entry.group);
          entry.sphere.geometry.dispose();
          (entry.sphere.material as THREE.Material).dispose();
          entry.ring.geometry.dispose();
          (entry.ring.material as THREE.Material).dispose();
          opponentMeshes.delete(id);
        }
      }

      // Project screen tags for HUD
      if (propsRef.current.onOpponentTags) {
        const w = renderer.domElement.clientWidth;
        const h = renderer.domElement.clientHeight;
        const tags: OpponentScreenTag[] = [];
        for (const opp of oppList) {
          if (opp.id === selfId || !opp.connected) continue;
          const entry = opponentMeshes.get(opp.id);
          if (!entry) continue;
          entry.group.getWorldPosition(_tmpVec);
          _tmpVec.y += 0.55;
          _tmpVec.project(camera);

          const sx = (_tmpVec.x * 0.5 + 0.5) * w;
          const sy = (-_tmpVec.y * 0.5 + 0.5) * h;
          const inFront = _tmpVec.z < 1;
          const onScreen = inFront && sy > 50 && sy < h - 50 && sx > 20 && sx < w - 20;

          tags.push({
            id: opp.id,
            name: opp.name,
            color: opp.color,
            level: opp.level,
            score: opp.score,
            x: Math.max(70, Math.min(w - 70, sx)),
            y: Math.max(65, Math.min(h - 65, sy)),
            visible: onScreen,
            offscreen: !onScreen ? (sy <= 50 ? 'above' : 'below') : null,
          });
        }
        propsRef.current.onOpponentTags(tags);
      }
    }

    function tick() {
      if (disposed) return;
      const rawDt = clock.getDelta();
      const dt = Math.min(rawDt, 0.04);
      const nowMs = performance.now();

      // Update active ball color from settings
      const desiredColor = isFireball ? '#fb923c' : propsRef.current.ballColor;
      ballShellMat.color.set(desiredColor);
      ballCoreMat.emissive.set(isFireball ? '#fde047' : propsRef.current.ballColor);
      ballCoreMat.emissiveIntensity = isFireball ? 2.2 : 0.9;
      ballGyroMat.emissive.set(isFireball ? '#f97316' : propsRef.current.ballColor);

      // Smooth sky/fog transition between levels
      bgColorCurrent.lerp(bgColorTarget, 1 - Math.exp(-3.5 * dt));
      if (scene.fog instanceof THREE.Fog) {
        scene.fog.color.copy(bgColorCurrent);
      }

      const canPlay =
        propsRef.current.active &&
        !propsRef.current.paused &&
        !gameOverTriggered &&
        levelTransitionTimer <= 0;

      // Keyboard turning
      if (canPlay) {
        const keyTurnSpeed = 3.6;
        if (keys.left) {
          targetTowerAngle -= keyTurnSpeed * dt;
        }
        if (keys.right) {
          targetTowerAngle += keyTurnSpeed * dt;
        }
        if (!isDragging && Math.abs(angularVel) > 0.01) {
          targetTowerAngle += angularVel * dt;
          angularVel *= Math.exp(-9 * dt);
        }
      }

      towerAngle = THREE.MathUtils.damp(towerAngle, targetTowerAngle, 22, dt);
      towerGroup.rotation.y = towerAngle;

      // Spin dynamic rings
      for (const r of activeRings) {
        if (!r.cleared && r.spinSpeed !== 0) {
          r.group.rotation.y += r.spinSpeed * dt;
        }
        if (r.gemMesh && !r.gemCollected) {
          r.gemMesh.rotation.y += 2.6 * dt;
          r.gemMesh.position.y = 0.75 + Math.sin(nowMs * 0.005 + r.index) * 0.12;
        }
      }

      const isStunned = nowMs < stunnedUntil;

      // Physics step
      if (canPlay && !isStunned) {
        const subSteps = 3;
        const subDt = dt / subSteps;

        for (let step = 0; step < subSteps; step++) {
          const prevY = ballY;
          ballVy = Math.max(MAX_FALL_SPEED, ballVy + GRAVITY * subDt);
          ballY += ballVy * subDt;

          // Check passing rings & collision
          for (const r of activeRings) {
            if (r.cleared) continue;

            // Gem collection check
            if (r.gemMesh && !r.gemCollected && r.gemSlot !== null) {
              if (Math.abs(ballY - (r.y + 0.75)) < 0.75) {
                const { slot } = getSlotAtBall(r);
                if (slot === r.gemSlot) {
                  r.gemCollected = true;
                  r.gemMesh.visible = false;
                  score += 50;
                  soundEngine.playGem();
                  spawnDroplets(0, ballY, BALL_ORBIT_R, '#38bdf8', 10);
                }
              }
            }

            const surfaceY = r.y + RING_HEIGHT / 2 + BALL_RADIUS;

            // Passed cleanly below the ring plane
            if (prevY >= r.y && ballY < r.y) {
              if (!r.isFinish) {
                combo += 1;
                if (combo > maxCombo) maxCombo = combo;
                if (combo >= 3) isFireball = true;
                const pts = 10 * Math.max(1, combo) * levelNumber;
                score += pts;
                soundEngine.playPass(combo);
                shatterRing(r);
              }
              continue;
            }

            // Downward impact check against top surface of ring
            if (ballVy <= 0 && prevY >= surfaceY - 0.16 && ballY <= surfaceY) {
              const { slot, localAngle } = getSlotAtBall(r);
              const kind = r.segments[slot];

              if (kind === 'empty') {
                // Falling through gap!
                continue;
              }

              if (r.isFinish || kind === 'finish') {
                // Level complete!
                ballY = surfaceY;
                ballVy = BOUNCE_VELOCITY * 0.9;
                scaleY = 0.65;
                soundEngine.playLevelClear();
                shatterRing(r);
                const levelBonus = 100 * levelNumber;
                score += levelBonus;
                combo = 0;
                isFireball = false;
                cameraShake = 0.25;
                spawnDroplets(0, surfaceY, BALL_ORBIT_R, currentBlueprint.theme.finishHex, 18);
                propsRef.current.onLevelComplete(levelNumber, levelBonus);
                levelTransitionTimer = 0.75;
                break;
              }

              if (isFireball) {
                // Smash through ANY segment (even hazard!)
                ballY = surfaceY;
                ballVy = BOUNCE_VELOCITY * 0.92;
                scaleY = 0.68;
                combo = 0;
                isFireball = false;
                score += 35 * levelNumber;
                cameraShake = 0.32;
                soundEngine.playShatter();
                spawnDroplets(0, surfaceY, BALL_ORBIT_R, '#fb923c', 16);
                shatterRing(r);
                break;
              }

              if (kind === 'hazard') {
                soundEngine.playCrash();
                cameraShake = 0.4;
                combo = 0;
                isFireball = false;
                spawnDroplets(0, surfaceY, BALL_ORBIT_R, currentBlueprint.theme.hazardHex, 18);

                if (propsRef.current.isMultiplayer) {
                  // In multiplayer race, brief 1.1s stun + bounce back above the ring
                  stunnedUntil = nowMs + 1100;
                  ballY = surfaceY + 0.6;
                  ballVy = BOUNCE_VELOCITY * 0.6;
                } else {
                  gameOverTriggered = true;
                  propsRef.current.onGameOver(score, levelNumber, maxCombo);
                }
                break;
              }

              // Safe bounce!
              ballY = surfaceY;
              ballVy = BOUNCE_VELOCITY;
              combo = 0;
              isFireball = false;
              scaleY = 0.68;
              soundEngine.playBounce();
              spawnSplat(r, localAngle, propsRef.current.ballColor);
              spawnDroplets(0, surfaceY, BALL_ORBIT_R, propsRef.current.ballColor, 7);
              break;
            }
          }

          if (ballY < lowestY) {
            lowestY = ballY;
          }
        }
      } else if (!propsRef.current.active && !gameOverTriggered) {
        // Idle attract bounce on top ring while in menu/lobby
        const topRingY = 0 + RING_HEIGHT / 2 + BALL_RADIUS;
        ballVy = Math.max(MAX_FALL_SPEED, ballVy + GRAVITY * dt);
        ballY += ballVy * dt;
        if (ballY <= topRingY) {
          ballY = topRingY;
          ballVy = BOUNCE_VELOCITY * 0.85;
          scaleY = 0.74;
        }
        targetTowerAngle += 0.35 * dt;
      }

      // Level transition countdown -> advance to next endless level
      if (levelTransitionTimer > 0) {
        levelTransitionTimer -= dt;
        if (levelTransitionTimer <= 0) {
          levelNumber += 1;
          buildLevel(levelNumber);
        }
      }

      // Fireball trail droplets
      if (isFireball && canPlay) {
        fireballTrailTimer += dt;
        if (fireballTrailTimer > 0.035) {
          fireballTrailTimer = 0;
          spawnDroplets(0, ballY, BALL_ORBIT_R, '#f97316', 2);
        }
      }

      // Spring squash & stretch recovery
      const springForce = (1.0 - scaleY) * 160 - scaleYVel * 16;
      scaleYVel += springForce * dt;
      scaleY = THREE.MathUtils.clamp(scaleY + scaleYVel * dt, 0.55, 1.35);
      const scaleXZ = 1 / Math.sqrt(scaleY);
      ballMeshGroup.scale.set(scaleXZ, scaleY, scaleXZ);
      ballGyro.rotation.z += dt * 2.5;
      ballGyro.rotation.y += dt * 1.4;

      ballRoot.position.set(0, ballY, BALL_ORBIT_R);
      ballRoot.visible = !(isStunned && Math.floor(nowMs / 100) % 2 === 0);

      // Contact shadow disc tracks nearest ring directly below ball
      let shadowRingY = -999;
      for (const r of activeRings) {
        if (r.cleared) continue;
        const topY = r.y + RING_HEIGHT / 2 + 0.015;
        if (topY <= ballY && topY > shadowRingY) {
          const { slot } = getSlotAtBall(r);
          if (r.segments[slot] !== 'empty') {
            shadowRingY = topY;
          }
        }
      }
      if (shadowRingY > -900 && ballY - shadowRingY < 5.0) {
        shadowDisc.visible = true;
        shadowDisc.position.set(0, shadowRingY, BALL_ORBIT_R);
        const distFactor = Math.max(0.25, 1 - (ballY - shadowRingY) / 5.0);
        shadowDisc.scale.setScalar(distFactor);
        shadowDiscMat.opacity = 0.36 * distFactor;
      } else {
        shadowDisc.visible = false;
      }

      // Animate shattered wedges
      for (let i = flyingShards.length - 1; i >= 0; i--) {
        const s = flyingShards[i];
        s.vy += GRAVITY * 0.65 * dt;
        s.mesh.position.x += s.vx * dt;
        s.mesh.position.y += s.vy * dt;
        s.mesh.position.z += s.vz * dt;
        s.mesh.rotation.x += s.rx * dt;
        s.mesh.rotation.y += s.ry * dt;
        s.mesh.rotation.z += s.rz * dt;
        s.life -= dt;
        const sc = Math.max(0.01, s.life);
        s.mesh.scale.setScalar(sc);
        if (s.life <= 0) {
          scene.remove(s.mesh);
          flyingShards.splice(i, 1);
        }
      }

      // Animate droplet particles
      for (let i = particleDrops.length - 1; i >= 0; i--) {
        const p = particleDrops[i];
        p.vy += GRAVITY * 0.55 * dt;
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        p.life += dt;
        const frac = 1 - p.life / p.maxLife;
        p.mesh.scale.setScalar(Math.max(0.01, frac));
        if (p.life >= p.maxLife) {
          scene.remove(p.mesh);
          particleDrops.splice(i, 1);
        }
      }

      // Fade old paint splats
      for (let i = splatDecals.length - 1; i >= 0; i--) {
        const sp = splatDecals[i];
        sp.life -= dt;
        if (sp.life < 1.0) {
          (sp.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, sp.life * 0.85);
        }
        if (sp.life <= 0) {
          sp.mesh.parent?.remove(sp.mesh);
          (sp.mesh.material as THREE.Material).dispose();
          splatDecals.splice(i, 1);
        }
      }

      // Smooth camera tracking along descent
      const targetCamY = lowestY + 3.2;
      cameraY = THREE.MathUtils.damp(cameraY, targetCamY, 8.5, dt);
      cameraShake = Math.max(0, cameraShake - dt * 1.8);
      const shakeX = (Math.random() - 0.5) * cameraShake * 0.45;
      const shakeY = (Math.random() - 0.5) * cameraShake * 0.45;

      // Dynamic FOV widening during fast Fireball drop
      const targetFov = isFireball ? 55 : 48;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov = THREE.MathUtils.damp(camera.fov, targetFov, 7, dt);
        camera.updateProjectionMatrix();
      }

      camera.position.set(shakeX, cameraY + shakeY, 10.6);
      camera.lookAt(0, lowestY - 1.5, 0);

      // Keep pillar & key light centered on active vertical band
      pillarMesh.position.y = cameraY - 24;
      keyLight.position.set(8, cameraY + 12, 11);
      keyLight.target.position.set(0, cameraY - 4, 0);

      syncOpponents(dt);

      // Throttle telemetry callbacks (~20Hz)
      if (nowMs - lastTelemetrySent > 50) {
        lastTelemetrySent = nowMs;
        const currentRing = Math.min(
          currentBlueprint.rings.length - 1,
          Math.max(0, Math.round(-ballY / currentBlueprint.ringSpacing))
        );
        propsRef.current.onTelemetry({
          score,
          level: levelNumber,
          ringIndex: currentRing,
          totalRings: currentBlueprint.rings.length - 1,
          combo,
          isFireball,
          y: ballY,
          towerAngle: normalizeAngle(towerAngle),
          stunned: isStunned,
        });
      }

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    frameId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      domElem.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', onResize);

      clearTowerRings();
      disposeLevelMaterials();
      wedgeGeo.dispose();
      stripeGeo.dispose();
      gemGeo.dispose();
      dropletGeo.dispose();
      splatGeo.dispose();
      pillarGeo.dispose();
      pillarTex.dispose();
      pillarMat.dispose();
      ballCoreGeo.dispose();
      ballCoreMat.dispose();
      ballShellGeo.dispose();
      ballShellMat.dispose();
      ballGyroGeo.dispose();
      ballGyroMat.dispose();
      shadowDiscGeo.dispose();
      shadowDiscMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />;
}
