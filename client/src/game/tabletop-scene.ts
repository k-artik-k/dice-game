// Dual-mode 3D Tabletop Scene: fixed 90° overhead "Top" view & fixed-seat perspective "POV" view.
// Features Blender PBR low-poly GLBs, synced head-look gaze, roaming roosters, strolling villagers,
// and distant coconut palms fading into time-of-day atmospheric horizon fog.

import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { BOARD_SPEC, type Denomination, type ReactionType, type TableLayout } from '../config.ts';
import { createSkyDome, loadGameAssets, type LoadedGameAssets } from './assets.ts';
import {
  computeSeatTransforms,
  getBoardCellBounds,
  getDiceLandingSlots,
  getDicePitBounds,
  type SeatTransform,
} from './layout.ts';
import { getLightingProfile } from './lighting.ts';
import {
  createBanknoteTexture,
  createBoardSheetTexture,
  createDieFaceTexture,
  createMultiplierBadgeTexture,
  createSandTextures,
} from './textures.ts';
import type { DiceCounts, DisclosedNote, DieValue, GamePhase, PublicPlayer } from '../../../src/types.ts';

export type ViewMode = 'top' | 'pov';

export interface SceneCallbacks {
  onCellClick: (number: DieValue) => void;
  onReady: () => void;
  onWebglError: (message: string) => void;
  onPovOffsetChange?: (isMoved: boolean) => void;
  onLookChange?: (yaw: number, pitch: number) => void;
  onDieLand?: (dieIndex: number, tensionPause: boolean) => void;
  onHoverCellChange?: (cell: DieValue | null, px: number, py: number) => void;
}

interface CharacterRig {
  playerId: string;
  isGlb: boolean;
  root: THREE.Group;
  shirtMat: THREE.MeshStandardMaterial;
  trouserMat: THREE.MeshStandardMaterial;
  shirtColor: string;
  trouserColor: string;
  side: SeatTransform['side'];
  idlePhase: number;
  mixer: THREE.AnimationMixer | null;
  actions: Partial<Record<string, THREE.AnimationAction>>;
  activeBaseAction: 'Idle' | 'LeanPit';
  headBone: THREE.Object3D | null;
  chestBone: THREE.Object3D | null;
  // Smooth synced gaze targets
  targetYaw: number;
  targetPitch: number;
  curYaw: number;
  curPitch: number;
  // Fallback pivots
  bodyPivot?: THREE.Group;
  headPivot?: THREE.Group;
  leftArmPivot?: THREE.Group;
  rightArmPivot?: THREE.Group;
  reaction: ReactionType | null;
  reactionStart: number;
  reactionEnd: number;
}

interface RoamingRooster {
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  walkAct: THREE.AnimationAction | null;
  peckAct: THREE.AnimationAction | null;
  state: 'walk' | 'peck';
  stateUntil: number;
  angle: number;
  radius: number;
  targetX: number;
  targetZ: number;
  speed: number;
  heading: number;
  baseCenter: THREE.Vector2;
}

interface WalkingNpc {
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  radius: number;
  angle: number;
  angularSpeed: number;
  dir: 1 | -1;
  wobblePhase: number;
}

const DIE_UP_ROTATIONS: Record<DieValue, [number, number, number]> = {
  1: [0, 0, 0],
  6: [Math.PI, 0, 0],
  2: [-Math.PI / 2, 0, 0],
  5: [Math.PI / 2, 0, 0],
  3: [0, 0, Math.PI / 2],
  4: [0, 0, -Math.PI / 2],
};

const REACTION_ACTION_NAMES: Record<ReactionType, string> = {
  laugh: 'Laugh',
  shock: 'Shock',
  celebrate: 'Celebrate',
  disappointed: 'Disappointed',
  angry: 'Angry',
  facepalm: 'Facepalm',
};

const NOTE_WORLD_W = 0.56;
const NOTE_WORLD_D = 0.265;
const DIE_SIZE = 0.245;
const POV_MAX_YAW = (34 * Math.PI) / 180;
const POV_MIN_PITCH = -0.22;
const POV_MAX_PITCH = 0.26;
const DRAG_DEADZONE_PX = 6;

export class TabletopScene {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private labelHost: HTMLElement;
  private callbacks: SceneCallbacks;

  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private orthoCamera: THREE.OrthographicCamera;
  private povCamera: THREE.PerspectiveCamera;
  private viewMode: ViewMode = 'top';
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();

  // POV camera anchor at player's fixed world seat
  private mySeatEye = new THREE.Vector3(0, 2.28, 3.08);
  private mySeatTarget = new THREE.Vector3(0, 0.72, -0.15);
  private mySeatIsSide = false;
  private povYaw = 0;
  private povPitch = 0;
  private pointerDown = false;
  private pointerDragging = false;
  private downX = 0;
  private downY = 0;
  private lastX = 0;
  private lastY = 0;
  private lastPovMoved = false;

  private ambientLight!: THREE.AmbientLight;
  private hemiLight!: THREE.HemisphereLight;
  private sunLight!: THREE.DirectionalLight;
  private sandMat!: THREE.MeshStandardMaterial;
  private skyDome!: ReturnType<typeof createSkyDome>;
  private tableGroup = new THREE.Group();
  private villageGroup = new THREE.Group();
  private palmGroup = new THREE.Group();
  private roosters: RoamingRooster[] = [];
  private npcs: WalkingNpc[] = [];
  private glbAssets: LoadedGameAssets | null = null;

  private layout: TableLayout = 'classic';
  private maxPlayers = 10;
  private boardGroup = new THREE.Group();
  private sheetMesh: THREE.Mesh | null = null;
  private pitRimGroup = new THREE.Group();
  private pitRimMat = new THREE.MeshStandardMaterial({ color: 0x3b2a1e, roughness: 0.78, metalness: 0.04 });
  private cellHitMeshes: Array<{ number: DieValue; mesh: THREE.Mesh; highlight: THREE.LineSegments }> = [];
  private multiplierGroup = new THREE.Group();
  private multiplierMats = new Map<number, THREE.MeshBasicMaterial>();
  private multiplierGeo = new THREE.PlaneGeometry(0.4, 0.26);
  private winBorderGroup = new THREE.Group();
  private isPortrait = false;
  private confirmFlashes = new Map<DieValue, number>();
  private confirmLines = new Map<DieValue, THREE.LineSegments>();
  private maxAniso = 4;
  private interactive = false;
  private hoveredCell: DieValue | null = null;

  private characterGroup = new THREE.Group();
  private characterMap = new Map<string, CharacterRig>();
  private pendingLooks = new Map<string, { yaw: number; pitch: number }>();
  private labelNodes = new Map<string, { nameEl: HTMLElement; bubbleEl: HTMLElement }>();
  private activeBubbles = new Map<string, { text: string; expiresAt: number }>();

  private notesGroup = new THREE.Group();
  private noteGeo: THREE.BufferGeometry = new THREE.BoxGeometry(0.56, 0.005, 0.265);
  private noteGeometries: THREE.BufferGeometry[] = [];
  private noteMaterials = new Map<Denomination, THREE.MeshStandardMaterial>();
  private lastNotesData: DisclosedNote[] = [];
  private lastDisclosedData: Record<number, DisclosedNote[]> | null = null;
  private renderedNoteSig = '';

  private diceGroup = new THREE.Group();
  private diceMeshes: THREE.Mesh[] = [];
  private diceTargets: DieValue[] = [1, 2, 3, 4, 5, 6];
  private diceSlots: Array<{ x: number; z: number; yaw: number }> = [];
  private rollSeed = 1;
  private rollStartedAt: number | null = null;
  private payoutSettleStart = 0;
  private landedDiceMask = 0;
  private lastAutoReactRound = -1;
  private speakingIds = new Set<string>();
  private phase: GamePhase = 'BETTING';

  private playersData: PublicPlayer[] = [];
  private myPlayerId = '';
  private clockOffsetMs = 0;

  private rafId: number | null = null;
  private lastFramePerf = 0;
  private lastLightingCheck = 0;
  private disposed = false;

  // Shared fallback geometries
  private geoLeg = new THREE.BoxGeometry(0.18, 0.56, 0.2);
  private geoTorso = new THREE.BoxGeometry(0.46, 0.5, 0.24);
  private geoArm = new THREE.BoxGeometry(0.15, 0.44, 0.16);
  private geoHand = new THREE.BoxGeometry(0.13, 0.12, 0.13);
  private geoHead = new THREE.BoxGeometry(0.3, 0.28, 0.28);
  private geoHair = new THREE.BoxGeometry(0.32, 0.11, 0.3);
  private skinMat = new THREE.MeshStandardMaterial({ color: 0xc89a70, roughness: 0.8 });
  private hairMat = new THREE.MeshStandardMaterial({ color: 0x26201c, roughness: 0.92 });

  constructor(container: HTMLElement, canvas: HTMLCanvasElement, labelHost: HTMLElement, callbacks: SceneCallbacks) {
    this.container = container;
    this.canvas = canvas;
    this.labelHost = labelHost;
    this.callbacks = callbacks;

    this.orthoCamera = new THREE.OrthographicCamera(-5, 5, 3, -3, 0.1, 40);
    this.orthoCamera.position.set(0, 14, 0);
    this.orthoCamera.up.set(0, 0, -1);
    this.orthoCamera.lookAt(0, 0, 0);

    this.povCamera = new THREE.PerspectiveCamera(48, 16 / 9, 0.1, 80);
    this.updatePovCameraTransform();
  }

  private get activeCamera(): THREE.Camera {
    return this.viewMode === 'pov' ? this.povCamera : this.orthoCamera;
  }

  public init(initialLayout: TableLayout = 'classic', initialMode: ViewMode = 'top'): void {
    this.layout = initialLayout;
    this.viewMode = initialMode;
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      this.callbacks.onWebglError('WebGL unavailable.');
      return;
    }

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    this.canvas.addEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('pointercancel', this.handlePointerCancel);
    this.canvas.addEventListener('pointerleave', this.handlePointerLeave);
    this.canvas.addEventListener('dblclick', this.handleDoubleClick);
    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibility);

    this.setupLighting();
    this.setupGroundAndTable();
    this.setupCurrencyMaterials();
    this.setupMultiplierMaterials();
    this.setupDice();

    this.scene.add(
      this.tableGroup,
      this.boardGroup,
      this.pitRimGroup,
      this.winBorderGroup,
      this.multiplierGroup,
      this.characterGroup,
      this.notesGroup,
      this.diceGroup,
      this.villageGroup,
      this.palmGroup
    );
    this.rebuildBoardLayout(this.layout);
    this.applyViewModeVisuals();
    this.handleResize();
    this.callbacks.onReady();
    this.startLoop();

    loadGameAssets(this.maxAniso).then(assets => {
      if (this.disposed) return;
      this.glbAssets = assets;
      this.applyLoadedGlbAssets(assets);
    });
  }

  public setViewMode(mode: ViewMode): void {
    if (this.viewMode === mode) return;
    this.viewMode = mode;
    this.pointerDown = false;
    this.pointerDragging = false;
    if (mode === 'top') this.hoveredCell = null;
    this.applyViewModeVisuals();
    this.syncCharacters();
    this.handleResize();
  }

  public getViewMode(): ViewMode {
    return this.viewMode;
  }

  public isPovMoved(): boolean {
    return Math.abs(this.povYaw) > 0.015 || Math.abs(this.povPitch) > 0.015;
  }

  public resetPovCamera(): void {
    this.povYaw = 0;
    this.povPitch = 0;
    this.updatePovCameraTransform();
    this.notifyPovOffset();
    this.callbacks.onLookChange?.(0, 0);
  }

  public setPlayerLook(playerId: string, yaw: number, pitch: number): void {
    this.pendingLooks.set(playerId, { yaw, pitch });
    const rig = this.characterMap.get(playerId);
    if (rig) {
      rig.targetYaw = yaw;
      rig.targetPitch = pitch;
    }
  }

  private notifyPovOffset(): void {
    const moved = this.isPovMoved();
    if (moved !== this.lastPovMoved) {
      this.lastPovMoved = moved;
      this.callbacks.onPovOffsetChange?.(moved);
    }
  }

  private updatePovCameraTransform(): void {
    this.povCamera.position.copy(this.mySeatEye);
    const baseDir = new THREE.Vector3().subVectors(this.mySeatTarget, this.mySeatEye).normalize();
    // Yaw around world +Y (left/right), pitch around local right axis
    const right = new THREE.Vector3().crossVectors(baseDir, new THREE.Vector3(0, 1, 0)).normalize();
    const lookDir = baseDir
      .clone()
      .applyAxisAngle(right, this.povPitch)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), this.povYaw);
    this.povCamera.lookAt(this.mySeatEye.clone().addScaledVector(lookDir, 4.0));
  }

  private applyViewModeVisuals(): void {
    const p = getLightingProfile();
    const isPov = this.viewMode === 'pov';
    if (this.skyDome) this.skyDome.mesh.visible = isPov;
    this.palmGroup.visible = isPov;
    this.scene.fog = isPov ? new THREE.FogExp2(p.fogHex, 0.028) : null;
  }

  private setupLighting(): void {
    const p = getLightingProfile();
    this.scene.background = new THREE.Color(p.backgroundHex);

    this.skyDome = createSkyDome();
    this.skyDome.uniforms.uTop.value.set(p.skyTopHex);
    this.skyDome.uniforms.uHorizon.value.set(p.skyHorizonHex);
    this.skyDome.uniforms.uBottom.value.set(p.backgroundHex);
    this.skyDome.mesh.visible = false;
    this.scene.add(this.skyDome.mesh);

    this.ambientLight = new THREE.AmbientLight(p.ambientColor, p.ambientIntensity);
    this.hemiLight = new THREE.HemisphereLight(p.hemiSky, p.hemiGround, p.hemiIntensity);
    this.sunLight = new THREE.DirectionalLight(p.sunColor, p.sunIntensity);
    this.sunLight.position.set(...p.sunPos);
    this.sunLight.castShadow = true;
    const shadowSize = window.innerWidth >= 900 ? 2048 : 1024;
    this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.sunLight.shadow.camera.left = -7.5;
    this.sunLight.shadow.camera.right = 7.5;
    this.sunLight.shadow.camera.top = 6;
    this.sunLight.shadow.camera.bottom = -6;
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 28;
    this.sunLight.shadow.bias = -0.0006;

    this.scene.add(this.ambientLight, this.hemiLight, this.sunLight);
  }

  private applyLocalTimeLighting(): void {
    const p = getLightingProfile();
    this.scene.background = new THREE.Color(p.backgroundHex);
    this.ambientLight.color.setHex(p.ambientColor);
    this.ambientLight.intensity = p.ambientIntensity;
    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity;
    this.sunLight.color.setHex(p.sunColor);
    this.sunLight.intensity = p.sunIntensity;
    this.sunLight.position.set(...p.sunPos);
    if (this.sandMat) this.sandMat.color.setHex(p.sandTint);
    if (this.skyDome) {
      this.skyDome.uniforms.uTop.value.set(p.skyTopHex);
      this.skyDome.uniforms.uHorizon.value.set(p.skyHorizonHex);
      this.skyDome.uniforms.uBottom.value.set(p.backgroundHex);
    }
    if (this.viewMode === 'pov') this.scene.fog = new THREE.FogExp2(p.fogHex, 0.028);
  }

  private setupGroundAndTable(): void {
    const p = getLightingProfile();
    const sandTex = createSandTextures(this.maxAniso);
    sandTex.map.repeat.set(18, 18);
    sandTex.bumpMap.repeat.set(18, 18);
    this.sandMat = new THREE.MeshStandardMaterial({
      map: sandTex.map,
      bumpMap: sandTex.bumpMap,
      bumpScale: 0.065,
      color: p.sandTint,
      roughness: 0.98,
      metalness: 0,
    });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(72, 72), this.sandMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // Subtle distant low sand mounds & courtyard pebbles for grounded rural depth
    const pebbleGeo = new THREE.DodecahedronGeometry(0.11, 0);
    const pebbleMat = new THREE.MeshStandardMaterial({ color: 0x8f7d64, roughness: 0.95 });
    for (let i = 0; i < 28; i++) {
      const ang = i * 2.39996;
      const dist = 5.4 + (i % 7) * 1.45;
      const stone = new THREE.Mesh(pebbleGeo, pebbleMat);
      const s = 0.55 + (i % 5) * 0.25;
      stone.scale.set(s * 1.3, s * 0.45, s);
      stone.position.set(Math.cos(ang) * dist, 0.015, Math.sin(ang) * dist * 0.85);
      stone.rotation.y = ang * 1.7;
      stone.receiveShadow = true;
      this.villageGroup.add(stone);
    }

    // Subtle low-poly sand dunes on the far horizon (never blocks sightlines)
    const duneGeo = new THREE.SphereGeometry(1, 10, 6);
    const duneMat = new THREE.MeshStandardMaterial({ color: 0xb99d76, roughness: 0.98 });
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + 0.35;
      const dist = 21 + (i % 3) * 2.5;
      const dune = new THREE.Mesh(duneGeo, duneMat);
      dune.scale.set(5.5 + (i % 2) * 2.2, 0.85 + (i % 3) * 0.28, 3.4);
      dune.position.set(Math.cos(ang) * dist, -0.35, Math.sin(ang) * dist);
      dune.rotation.y = -ang;
      this.palmGroup.add(dune);
    }

    // Lightweight procedural table until table.glb loads
    const tableMat = new THREE.MeshStandardMaterial({ color: 0x422b1d, roughness: 0.78 });
    const top = new THREE.Mesh(
      new THREE.BoxGeometry(BOARD_SPEC.tableWidth, 0.085, BOARD_SPEC.tableDepth),
      tableMat
    );
    top.position.set(0, BOARD_SPEC.tableHeight - 0.0425, 0);
    top.castShadow = true;
    top.receiveShadow = true;
    this.tableGroup.add(top);

    const legGeo = new THREE.BoxGeometry(0.14, BOARD_SPEC.tableHeight - 0.085, 0.14);
    const lx = BOARD_SPEC.tableWidth / 2 - 0.24;
    const lz = BOARD_SPEC.tableDepth / 2 - 0.24;
    for (const [x, z] of [
      [-lx, -lz],
      [lx, -lz],
      [-lx, lz],
      [lx, lz],
    ]) {
      const leg = new THREE.Mesh(legGeo, tableMat);
      leg.position.set(x, (BOARD_SPEC.tableHeight - 0.085) / 2, z);
      leg.castShadow = true;
      this.tableGroup.add(leg);
    }
  }

  private applyLoadedGlbAssets(assets: LoadedGameAssets): void {
    if (assets.tableScene) {
      while (this.tableGroup.children.length > 0) {
        const obj = this.tableGroup.children[0] as THREE.Mesh;
        this.tableGroup.remove(obj);
        obj.geometry?.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach(m => m?.dispose());
      }
      this.tableGroup.add(assets.tableScene.clone(true));
    }

    if (assets.dieGeometry && assets.dieMaterial) {
      while (this.diceGroup.children.length > 0) this.diceGroup.remove(this.diceGroup.children[0]);
      this.diceMeshes = [];
      for (let i = 0; i < 6; i++) {
        const die = new THREE.Mesh(assets.dieGeometry, assets.dieMaterial);
        die.castShadow = true;
        die.receiveShadow = true;
        this.diceMeshes.push(die);
        this.diceGroup.add(die);
      }
      this.positionDiceResting();
    }

    if (assets.noteGeometries.length > 0) {
      this.noteGeo.dispose();
      this.noteGeometries = assets.noteGeometries;
      this.noteGeo = assets.noteGeometries[0];
      // glTF UVs use v=0 at image top (-Z), so CanvasTexture must use flipY=false
      this.noteMaterials.forEach(mat => {
        if (mat.map && mat.map.flipY) {
          mat.map.flipY = false;
          mat.map.needsUpdate = true;
        }
      });
      this.renderedNoteSig = '';
      if (this.phase === 'ENDED' && this.lastDisclosedData) this.syncDisclosedNotes(this.lastDisclosedData);
      else this.syncLiveTableNotes(this.lastNotesData);
    } else if (assets.noteGeometry) {
      this.noteGeo.dispose();
      this.noteGeo = assets.noteGeometry;
      this.noteMaterials.forEach(mat => {
        if (mat.map && mat.map.flipY) {
          mat.map.flipY = false;
          mat.map.needsUpdate = true;
        }
      });
      this.renderedNoteSig = '';
      if (this.phase === 'ENDED' && this.lastDisclosedData) this.syncDisclosedNotes(this.lastDisclosedData);
      else this.syncLiveTableNotes(this.lastNotesData);
    }

    if (assets.characterScene) {
      for (const rig of this.characterMap.values()) {
        rig.mixer?.stopAllAction();
        this.characterGroup.remove(rig.root);
        rig.shirtMat.dispose();
        rig.trouserMat.dispose();
      }
      this.characterMap.clear();
      this.syncCharacters();
    }

    this.spawnVillageLife(assets);
  }

  private spawnVillageLife(assets: LoadedGameAssets): void {
    // 1. Roaming Roosters (4 low-poly cocks strutting & pecking strictly outside the table & player ring)
    if (assets.roosterScene && this.roosters.length === 0) {
      const tints = [0x9e3b17, 0x7a2f15, 0xb8621c, 0x623119];
      const centers = [
        new THREE.Vector2(-5.8, -5.6),
        new THREE.Vector2(5.9, -5.8),
        new THREE.Vector2(-6.4, 4.4),
        new THREE.Vector2(6.5, 4.2),
      ];
      centers.forEach((center, i) => {
        const root = cloneSkinned(assets.roosterScene!) as THREE.Group;
        const scale = 0.96 + (i % 3) * 0.12;
        root.scale.setScalar(scale);
        root.traverse(obj => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh) return;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          const next = mats.map(m => {
            if (m?.name === 'Rooster_Body') {
              const cm = (m as THREE.MeshStandardMaterial).clone();
              cm.color.setHex(tints[i % tints.length]);
              return cm;
            }
            return m;
          });
          mesh.material = Array.isArray(mesh.material) ? next : next[0];
        });
        const ang = i * 1.65;
        const startPt = this.pickSafeRoosterPoint(center, ang);
        const nextPt = this.pickSafeRoosterPoint(center, ang + 1.5);
        const startHeading = Math.atan2(nextPt.x - startPt.x, nextPt.z - startPt.z);
        root.position.set(startPt.x, 0, startPt.z);
        root.rotation.y = startHeading;
        this.villageGroup.add(root);

        const mixer = new THREE.AnimationMixer(root);
        const walkClip = assets.roosterClips.find(c => c.name === 'Walk');
        const peckClip = assets.roosterClips.find(c => c.name === 'Peck');
        const walkAct = walkClip ? mixer.clipAction(walkClip) : null;
        const peckAct = peckClip ? mixer.clipAction(peckClip) : null;
        const startPeck = i % 2 === 1 && Boolean(peckAct);
        if (startPeck && peckAct) {
          peckAct.setLoop(THREE.LoopRepeat, Infinity).play();
        } else if (walkAct) {
          walkAct.setLoop(THREE.LoopRepeat, Infinity).play();
          walkAct.time = i * 0.27;
        }
        this.roosters.push({
          root,
          mixer,
          walkAct,
          peckAct,
          state: startPeck ? 'peck' : 'walk',
          stateUntil: performance.now() + 2600 + i * 1400,
          angle: ang,
          radius: 1.5,
          targetX: nextPt.x,
          targetZ: nextPt.z,
          speed: 0.48 + (i % 3) * 0.08,
          heading: startHeading,
          baseCenter: center,
        });
      });
    }

    // 2. Strolling Villager NPCs (4 muted earth-toned villagers far behind the player ring)
    if (assets.npcScene && this.npcs.length === 0) {
      const clothTints = [0xb9aa92, 0x899282, 0xa89280, 0x9c8272];
      const radii = [8.6, 10.2, 12.0, 13.8];
      radii.forEach((radius, i) => {
        const root = cloneSkinned(assets.npcScene!) as THREE.Group;
        root.scale.setScalar(0.96 + (i % 2) * 0.06);
        root.traverse(obj => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh) return;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          const next = mats.map(m => {
            if (m?.name === 'NPC_Cloth') {
              const cm = (m as THREE.MeshStandardMaterial).clone();
              cm.color.setHex(clothTints[i % clothTints.length]);
              return cm;
            }
            return m;
          });
          mesh.material = Array.isArray(mesh.material) ? next : next[0];
        });
        const ang = i * 1.57 + 0.4;
        root.position.set(Math.cos(ang) * radius, 0, Math.sin(ang) * radius);
        this.villageGroup.add(root);

        const mixer = new THREE.AnimationMixer(root);
        const walkClip = assets.npcClips.find(c => c.name === 'Walk');
        if (walkClip) {
          const act = mixer.clipAction(walkClip);
          act.setLoop(THREE.LoopRepeat, Infinity).play();
          act.time = i * 0.4;
        }
        this.npcs.push({
          root,
          mixer,
          radius,
          angle: ang,
          angularSpeed: 0.065 + (i % 3) * 0.014,
          dir: i % 2 === 0 ? 1 : -1,
          wobblePhase: i * 1.8,
        });
      });
    }

    // 3. Distant Coconut Palms framing the horizon (hidden in Top mode so board stays clean)
    if (assets.palmScene && this.palmGroup.children.length <= 8) {
      const placements: Array<[number, number, number, number]> = [
        [-11.5, -13.5, 1.05, 0.4],
        [-3.2, -16.8, 1.22, 1.9],
        [6.8, -15.2, 0.96, 3.1],
        [13.4, -10.4, 1.15, 0.9],
        [-14.2, -3.5, 1.08, 2.4],
        [15.2, 3.2, 1.18, 4.1],
        [-9.5, 14.5, 1.12, 1.2],
        [8.4, 15.2, 1.02, 5.0],
      ];
      for (const [x, z, sc, rotY] of placements) {
        const palm = assets.palmScene.clone(true);
        palm.position.set(x, 0, z);
        palm.scale.setScalar(sc);
        palm.rotation.y = rotY;
        this.palmGroup.add(palm);
      }
    }
  }

  /** Guarantees rooster waypoints stay strictly outside the table + seated player keep-out ellipse. */
  private pickSafeRoosterPoint(center: THREE.Vector2, angle: number): { x: number; z: number } {
    const dist = 0.8 + Math.random() * 1.9;
    let x = center.x + Math.cos(angle) * dist;
    let z = center.y + Math.sin(angle) * dist;
    // Keep-out box around table (5x2.8) + standing player ring (~0.84m) + margin
    if (Math.abs(x) < 4.9 && Math.abs(z) < 3.8) {
      const pushX = x < 0 ? -4.9 : 4.9;
      const pushZ = z < 0 ? -3.8 : 3.8;
      if (Math.abs(pushX - x) < Math.abs(pushZ - z)) x = pushX;
      else z = pushZ;
    }
    return { x, z };
  }

  private updateVillageLife(nowPerf: number, dt: number): void {
    // Roosters strut cleanly toward safe waypoints, slow during turns, and immediately Peck on arrival
    for (const r of this.roosters) {
      r.mixer.update(dt);
      const dx = r.targetX - r.root.position.x;
      const dz = r.targetZ - r.root.position.z;
      const d = Math.hypot(dx, dz);

      if (r.state === 'walk' && (d <= 0.14 || nowPerf >= r.stateUntil)) {
        if (r.peckAct) {
          r.state = 'peck';
          r.walkAct?.fadeOut(0.18);
          r.peckAct.reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(0.18).play();
          r.stateUntil = nowPerf + 2200 + Math.random() * 2400;
        } else {
          const pt = this.pickSafeRoosterPoint(r.baseCenter, Math.random() * Math.PI * 2);
          r.targetX = pt.x;
          r.targetZ = pt.z;
          r.stateUntil = nowPerf + 3600 + Math.random() * 3000;
        }
      } else if (r.state === 'peck' && nowPerf >= r.stateUntil) {
        r.state = 'walk';
        r.peckAct?.fadeOut(0.18);
        r.walkAct?.reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(0.18).play();
        const pt = this.pickSafeRoosterPoint(r.baseCenter, Math.random() * Math.PI * 2);
        r.targetX = pt.x;
        r.targetZ = pt.z;
        r.stateUntil = nowPerf + 3800 + Math.random() * 3200;
      }

      if (r.state === 'walk' && d > 0.14) {
        const desiredYaw = Math.atan2(dx, dz);
        let diff = desiredYaw - r.heading;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        r.heading += diff * Math.min(1, dt * 7.5);
        r.root.rotation.y = r.heading;

        // Avoid sideways moonwalking while turning sharply & match stride speed to animation cadence
        const alignFactor = Math.max(0.18, Math.cos(diff));
        const step = Math.min(d, r.speed * alignFactor * dt);
        r.root.position.x += Math.sin(r.heading) * step;
        r.root.position.z += Math.cos(r.heading) * step;
        if (r.walkAct) r.walkAct.timeScale = 0.65 + alignFactor * 0.45;
      }
    }

    // Distant villagers walk calmly in smooth courtyard arcs
    for (const n of this.npcs) {
      n.mixer.update(dt);
      n.angle += n.dir * n.angularSpeed * dt;
      const r = n.radius + Math.sin(n.angle * 2 + n.wobblePhase) * 0.45;
      const x = Math.cos(n.angle) * r;
      const z = Math.sin(n.angle) * r;
      const tx = -Math.sin(n.angle) * n.dir;
      const tz = Math.cos(n.angle) * n.dir;
      n.root.position.set(x, 0, z);
      n.root.rotation.y = Math.atan2(tx, tz);
    }
  }

  private rebuildBoardLayout(layout: TableLayout): void {
    this.layout = layout;
    while (this.boardGroup.children.length > 0) {
      const obj = this.boardGroup.children[0] as THREE.Mesh;
      this.boardGroup.remove(obj);
      obj.geometry?.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach(m => {
          (m as THREE.MeshStandardMaterial).map?.dispose();
          m.dispose();
        });
      }
    }
    while (this.pitRimGroup.children.length > 0) {
      const obj = this.pitRimGroup.children[0] as THREE.Mesh;
      this.pitRimGroup.remove(obj);
      obj.geometry?.dispose();
    }
    this.cellHitMeshes = [];
    this.confirmLines.clear();

    const sheetMat = new THREE.MeshStandardMaterial({
      map: createBoardSheetTexture(layout, this.maxAniso),
      roughness: 0.88,
      metalness: 0,
    });
    this.sheetMesh = new THREE.Mesh(
      new THREE.BoxGeometry(BOARD_SPEC.sheetWidth, 0.015, BOARD_SPEC.sheetDepth),
      sheetMat
    );
    this.sheetMesh.position.set(0, BOARD_SPEC.sheetTopY - 0.0075, 0);
    this.sheetMesh.receiveShadow = true;
    this.boardGroup.add(this.sheetMesh);

    const pit = getDicePitBounds(layout);
    const railT = 0.042;
    const railH = 0.036;
    const ry = BOARD_SPEC.sheetTopY + railH / 2;
    const topRail = new THREE.Mesh(new THREE.BoxGeometry(pit.width + railT, railH, railT), this.pitRimMat);
    topRail.position.set(pit.centerX, ry, pit.centerZ - pit.depth / 2);
    const botRail = new THREE.Mesh(new THREE.BoxGeometry(pit.width + railT, railH, railT), this.pitRimMat);
    botRail.position.set(pit.centerX, ry, pit.centerZ + pit.depth / 2);
    const leftRail = new THREE.Mesh(new THREE.BoxGeometry(railT, railH, pit.depth + railT), this.pitRimMat);
    leftRail.position.set(pit.centerX - pit.width / 2, ry, pit.centerZ);
    const rightRail = new THREE.Mesh(new THREE.BoxGeometry(railT, railH, pit.depth + railT), this.pitRimMat);
    rightRail.position.set(pit.centerX + pit.width / 2, ry, pit.centerZ);
    [topRail, botRail, leftRail, rightRail].forEach(r => {
      r.castShadow = true;
      r.receiveShadow = true;
      this.pitRimGroup.add(r);
    });

    for (const cell of getBoardCellBounds(layout)) {
      const hitGeo = new THREE.PlaneGeometry(cell.width, cell.depth);
      const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
      const mesh = new THREE.Mesh(hitGeo, hitMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(cell.centerX, BOARD_SPEC.sheetTopY + 0.004, cell.centerZ);
      this.boardGroup.add(mesh);

      const borderGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(cell.width - 0.04, cell.depth - 0.04));
      const borderMat = new THREE.LineBasicMaterial({ color: 0x221e1a, transparent: true, opacity: 0 });
      const highlight = new THREE.LineSegments(borderGeo, borderMat);
      highlight.rotation.x = -Math.PI / 2;
      highlight.position.set(cell.centerX, BOARD_SPEC.sheetTopY + 0.015, cell.centerZ);
      this.boardGroup.add(highlight);

      const confirmGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(cell.width - 0.025, cell.depth - 0.025));
      const confirmMat = new THREE.LineBasicMaterial({ color: 0x33593e, transparent: true, opacity: 0 });
      const confirmLine = new THREE.LineSegments(confirmGeo, confirmMat);
      confirmLine.rotation.x = -Math.PI / 2;
      confirmLine.position.set(cell.centerX, BOARD_SPEC.sheetTopY + 0.019, cell.centerZ);
      this.boardGroup.add(confirmLine);
      this.confirmLines.set(cell.number, confirmLine);
      this.cellHitMeshes.push({ number: cell.number, mesh, highlight });
    }

    this.diceSlots = getDiceLandingSlots(layout, this.rollSeed);
    this.positionDiceResting();
  }

  private setupCurrencyMaterials(): void {
    const denoms: Denomination[] = [100, 200, 500, 1000, 2000];
    for (const d of denoms) {
      this.noteMaterials.set(
        d,
        new THREE.MeshStandardMaterial({
          map: createBanknoteTexture(d, this.maxAniso),
          roughness: 0.80,
          metalness: 0.02,
        })
      );
    }
  }

  private setupMultiplierMaterials(): void {
    for (let count = 2; count <= 6; count++) {
      this.multiplierMats.set(
        count,
        new THREE.MeshBasicMaterial({
          map: createMultiplierBadgeTexture(count, this.maxAniso),
          transparent: false,
        })
      );
    }
  }

  private syncMultiplierBadges(counts: DiceCounts | null, show: boolean): void {
    while (this.multiplierGroup.children.length > 0) this.multiplierGroup.remove(this.multiplierGroup.children[0]);
    while (this.winBorderGroup.children.length > 0) {
      const obj = this.winBorderGroup.children[0] as THREE.LineSegments;
      this.winBorderGroup.remove(obj);
      obj.geometry?.dispose();
      (obj.material as THREE.Material)?.dispose();
    }
    if (!show || !counts) return;

    for (const cell of getBoardCellBounds(this.layout)) {
      const c = counts[cell.number] || 0;
      if (c < 2) continue;
      const mat = this.multiplierMats.get(Math.min(6, c));
      if (mat) {
        const badge = new THREE.Mesh(this.multiplierGeo, mat);
        badge.rotation.x = -Math.PI / 2;
        badge.position.set(
          cell.centerX + cell.width / 2 - 0.25,
          BOARD_SPEC.sheetTopY + 0.032,
          cell.centerZ - cell.depth / 2 + 0.18
        );
        this.multiplierGroup.add(badge);
      }
      const borderGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(cell.width - 0.03, cell.depth - 0.03));
      const borderMat = new THREE.LineBasicMaterial({ color: 0x33593e });
      const line = new THREE.LineSegments(borderGeo, borderMat);
      line.rotation.x = -Math.PI / 2;
      line.position.set(cell.centerX, BOARD_SPEC.sheetTopY + 0.016, cell.centerZ);
      this.winBorderGroup.add(line);
    }
  }

  private setupDice(): void {
    const faceOrder: DieValue[] = [3, 4, 1, 6, 2, 5];
    const mats = faceOrder.map(
      v =>
        new THREE.MeshStandardMaterial({
          map: createDieFaceTexture(v, this.maxAniso),
          roughness: 0.34,
          metalness: 0.04,
        })
    );
    const geo = new THREE.BoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE);
    for (let i = 0; i < 6; i++) {
      const die = new THREE.Mesh(geo, mats);
      die.castShadow = true;
      die.receiveShadow = true;
      this.diceMeshes.push(die);
      this.diceGroup.add(die);
    }
    this.diceSlots = getDiceLandingSlots(this.layout, 1);
    this.positionDiceResting();
  }

  private positionDiceResting(): void {
    if (this.diceSlots.length !== 6) this.diceSlots = getDiceLandingSlots(this.layout, this.rollSeed);
    this.diceMeshes.forEach((die, idx) => {
      const slot = this.diceSlots[idx];
      die.position.set(slot.x, BOARD_SPEC.sheetTopY + DIE_SIZE / 2, slot.z);
      const rot = DIE_UP_ROTATIONS[this.diceTargets[idx] ?? 1];
      die.rotation.set(rot[0], rot[1] + slot.yaw, rot[2]);
    });
  }

  // ── Public State Sync ────────────────────────────────────

  public updateState(params: {
    layout: TableLayout;
    maxPlayers: number;
    players: PublicPlayer[];
    myPlayerId: string;
    phase: GamePhase;
    round: number;
    interactive: boolean;
    clockOffsetMs: number;
    rollStartedAt: number | null;
    diceResults: DieValue[] | null;
    diceCounts: DiceCounts | null;
    allUnique: boolean;
    tableNotes: DisclosedNote[];
    disclosedNotes: Record<number, DisclosedNote[]> | null;
  }): void {
    if (params.layout !== this.layout) {
      this.rebuildBoardLayout(params.layout);
      this.renderedNoteSig = '';
    }
    this.maxPlayers = Math.max(2, Math.min(10, params.maxPlayers || 10));

    const newSeed = Math.max(1, params.round * 1337 + (params.rollStartedAt ? params.rollStartedAt % 997 : 17));
    if (newSeed !== this.rollSeed && (params.phase === 'ROLLING' || params.phase === 'PAYOUT')) {
      this.rollSeed = newSeed;
      this.diceSlots = getDiceLandingSlots(this.layout, this.rollSeed);
    }

    const prevPhase = this.phase;
    this.playersData = params.players;
    this.myPlayerId = params.myPlayerId;
    this.phase = params.phase;
    this.interactive = params.interactive;
    this.clockOffsetMs = params.clockOffsetMs;
    this.rollStartedAt = params.rollStartedAt;
    this.lastNotesData = params.tableNotes;
    this.lastDisclosedData = params.disclosedNotes;

    if (params.diceResults && params.diceResults.length === 6) this.diceTargets = [...params.diceResults];
    if (params.phase === 'PAYOUT' && prevPhase !== 'PAYOUT') {
      this.payoutSettleStart = performance.now();
      this.landedDiceMask = 0;
    } else if (params.phase !== 'ROLLING' && params.phase !== 'LOCKED' && params.phase !== 'PAYOUT') {
      this.positionDiceResting();
    }

    // Shared contextual auto-reactions on big moments (1-6 house wipe or x4+ roll)
    if (params.phase === 'PAYOUT' && this.lastAutoReactRound !== params.round) {
      const maxHit = params.diceCounts ? Math.max(...Object.values(params.diceCounts)) : 0;
      if (params.allUnique || maxHit >= 4) {
        this.lastAutoReactRound = params.round;
        const autoReact: ReactionType = params.allUnique ? 'shock' : 'celebrate';
        const delayMs = params.allUnique ? 1150 : 750;
        window.setTimeout(() => {
          if (this.disposed || this.phase !== 'PAYOUT') return;
          for (const rig of this.characterMap.values()) {
            if (!rig.reaction && rig.playerId !== this.myPlayerId) {
              this.triggerReaction(rig.playerId, autoReact);
            }
          }
        }, delayMs);
      }
    }

    this.syncCharacters();
    this.syncCharacterBaseAnimations();
    this.syncMultiplierBadges(params.diceCounts, params.phase === 'PAYOUT' && !params.allUnique);

    if (params.phase === 'ENDED' && params.disclosedNotes) this.syncDisclosedNotes(params.disclosedNotes);
    else this.syncLiveTableNotes(params.tableNotes);
    this.updateHighlightVisibility();
  }

  public setSpeakingPlayers(ids: Set<string>): void {
    this.speakingIds = ids;
  }

  public flashCellConfirm(number: DieValue): void {
    this.confirmFlashes.set(number, performance.now() + 450);
  }

  public triggerReaction(playerId: string, reaction: ReactionType): void {
    const now = performance.now();
    const rig = this.characterMap.get(playerId);
    if (!rig) return;
    rig.reaction = reaction;
    rig.reactionStart = now;
    rig.reactionEnd = now + 2400;
    if (rig.isGlb && rig.mixer) {
      const act = rig.actions[REACTION_ACTION_NAMES[reaction]];
      if (act) {
        Object.values(rig.actions).forEach(a => {
          if (a && a !== act && a.isRunning()) a.fadeOut(0.18);
        });
        act.reset().setLoop(THREE.LoopOnce, 1);
        act.clampWhenFinished = true;
        act.fadeIn(0.15).play();
        rig.reactionEnd = now + Math.max(1200, act.getClip().duration * 1000);
      }
    }
  }

  public triggerChatBubble(playerId: string, text: string): void {
    this.activeBubbles.set(playerId, { text, expiresAt: performance.now() + 4800 });
  }

  // ── Fixed World Seats & Character Rigs ───────────────────

  private syncCharacterBaseAnimations(): void {
    const targetName: 'Idle' | 'LeanPit' = this.phase === 'LOCKED' || this.phase === 'ROLLING' ? 'LeanPit' : 'Idle';
    for (const rig of this.characterMap.values()) {
      if (!rig.isGlb || !rig.mixer || rig.reaction || rig.activeBaseAction === targetName) continue;
      const next = rig.actions[targetName];
      if (next) {
        rig.actions[rig.activeBaseAction]?.fadeOut(0.28);
        next.reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(0.28).play();
        rig.activeBaseAction = targetName;
      }
    }
  }

  private syncCharacters(): void {
    const activePlayers = this.playersData.filter(p => !p.left);
    const activeIds = new Set(activePlayers.map(p => p.id));

    for (const [pid, rig] of this.characterMap.entries()) {
      if (!activeIds.has(pid)) {
        rig.mixer?.stopAllAction();
        this.characterGroup.remove(rig.root);
        rig.shirtMat.dispose();
        rig.trouserMat.dispose();
        this.characterMap.delete(pid);
        const nodes = this.labelNodes.get(pid);
        if (nodes) {
          nodes.nameEl.remove();
          nodes.bubbleEl.remove();
          this.labelNodes.delete(pid);
        }
      }
    }

    // FIXED world seat slots keyed strictly by player.seatIndex -> identical spatial layout on every screen!
    const fixedSeats = computeSeatTransforms(this.maxPlayers, this.viewMode === 'top' && this.isPortrait);
    let mySeat: SeatTransform | null = null;

    activePlayers.forEach(p => {
      const slot = fixedSeats[p.seatIndex % fixedSeats.length];
      if (p.id === this.myPlayerId) mySeat = slot;
      this.ensureAndPlaceRig(p, slot, p.seatIndex);
    });

    // Anchor POV camera right at YOUR fixed seat looking straight across the table
    if (mySeat) {
      const seat = mySeat as SeatTransform;
      this.mySeatIsSide = seat.side === 'left' || seat.side === 'right';
      const distBoost = this.mySeatIsSide ? 0.65 : 0.0;
      const inward = new THREE.Vector3(Math.sin(seat.rotationY), 0, Math.cos(seat.rotationY));
      this.mySeatEye.set(seat.x - inward.x * distBoost, 2.26 + (this.mySeatIsSide ? 0.14 : 0), seat.z - inward.z * distBoost);
      this.mySeatTarget.set(0, 0.72, 0);
    } else {
      // Spectator elevated overlook
      this.mySeatIsSide = false;
      this.mySeatEye.set(0, 2.55, 3.68);
      this.mySeatTarget.set(0, 0.72, -0.1);
    }
    this.updatePovCameraTransform();
    this.updatePovFov();
  }

  private ensureAndPlaceRig(p: PublicPlayer, seat: SeatTransform, idx: number): void {
    let rig = this.characterMap.get(p.id);
    if (!rig) {
      rig = this.glbAssets?.characterScene
        ? this.createGlbCharacterRig(p, seat.side, idx * 1.15)
        : this.createFallbackCharacterRig(p, seat.side, idx * 1.15);
      const pending = this.pendingLooks.get(p.id);
      if (pending) {
        rig.targetYaw = pending.yaw;
        rig.targetPitch = pending.pitch;
      }
      this.characterMap.set(p.id, rig);
      this.characterGroup.add(rig.root);
    }
    rig.side = seat.side;
    rig.root.position.set(seat.x, 0, seat.z);
    rig.root.rotation.y = seat.rotationY;
    // Keep disconnected players faintly visible as translucent away silhouettes (never show self in POV)
    const hideSelfInPov = this.viewMode === 'pov' && p.id === this.myPlayerId;
    rig.root.visible = !hideSelfInPov;
    const isAway = !p.connected;
    rig.shirtMat.transparent = isAway;
    rig.shirtMat.opacity = isAway ? 0.34 : 1.0;
    rig.trouserMat.transparent = isAway;
    rig.trouserMat.opacity = isAway ? 0.34 : 1.0;

    if (rig.shirtColor !== p.appearance.shirtColor) {
      rig.shirtColor = p.appearance.shirtColor;
      rig.shirtMat.color.set(p.appearance.shirtColor);
    }
    if (rig.trouserColor !== p.appearance.trouserColor) {
      rig.trouserColor = p.appearance.trouserColor;
      rig.trouserMat.color.set(p.appearance.trouserColor);
    }
  }

  private createGlbCharacterRig(p: PublicPlayer, side: SeatTransform['side'], idlePhase: number): CharacterRig {
    const root = new THREE.Group();
    const cloned = cloneSkinned(this.glbAssets!.characterScene!) as THREE.Group;
    let shirtMat = new THREE.MeshStandardMaterial({ color: p.appearance.shirtColor, roughness: 0.86 });
    let trouserMat = new THREE.MeshStandardMaterial({ color: p.appearance.trouserColor, roughness: 0.90 });
    let headBone: THREE.Object3D | null = null;
    let chestBone: THREE.Object3D | null = null;

    cloned.traverse(obj => {
      if (obj.name === 'Head') headBone = obj;
      if (obj.name === 'Chest') chestBone = obj;
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const nextMats = mats.map(m => {
        if (!m) return m;
        if (m.name === 'Shirt') {
          shirtMat = (m as THREE.MeshStandardMaterial).clone();
          shirtMat.color.set(p.appearance.shirtColor);
          return shirtMat;
        }
        if (m.name === 'Trousers') {
          trouserMat = (m as THREE.MeshStandardMaterial).clone();
          trouserMat.color.set(p.appearance.trouserColor);
          return trouserMat;
        }
        return m;
      });
      mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0];
    });
    root.add(cloned);

    const mixer = new THREE.AnimationMixer(cloned);
    const actions: Partial<Record<string, THREE.AnimationAction>> = {};
    for (const clip of this.glbAssets!.characterClips) actions[clip.name] = mixer.clipAction(clip);
    const baseName: 'Idle' | 'LeanPit' =
      (this.phase === 'LOCKED' || this.phase === 'ROLLING') && actions.LeanPit ? 'LeanPit' : 'Idle';
    const baseAct = actions[baseName];
    if (baseAct) {
      baseAct.setLoop(THREE.LoopRepeat, Infinity).play();
      baseAct.time = idlePhase % Math.max(0.5, baseAct.getClip().duration);
    }

    return {
      playerId: p.id,
      isGlb: true,
      root,
      shirtMat,
      trouserMat,
      shirtColor: p.appearance.shirtColor,
      trouserColor: p.appearance.trouserColor,
      side,
      idlePhase,
      mixer,
      actions,
      activeBaseAction: baseName,
      headBone,
      chestBone,
      targetYaw: 0,
      targetPitch: 0,
      curYaw: 0,
      curPitch: 0,
      reaction: null,
      reactionStart: 0,
      reactionEnd: 0,
    };
  }

  private createFallbackCharacterRig(p: PublicPlayer, side: SeatTransform['side'], idlePhase: number): CharacterRig {
    const root = new THREE.Group();
    const shirtMat = new THREE.MeshStandardMaterial({ color: p.appearance.shirtColor, roughness: 0.82 });
    const trouserMat = new THREE.MeshStandardMaterial({ color: p.appearance.trouserColor, roughness: 0.88 });

    const leftLeg = new THREE.Mesh(this.geoLeg, trouserMat);
    leftLeg.position.set(-0.11, 0.28, 0);
    const rightLeg = new THREE.Mesh(this.geoLeg, trouserMat);
    rightLeg.position.set(0.11, 0.28, 0);
    root.add(leftLeg, rightLeg);

    const bodyPivot = new THREE.Group();
    bodyPivot.position.set(0, 0.56, 0);
    root.add(bodyPivot);
    const torso = new THREE.Mesh(this.geoTorso, shirtMat);
    torso.position.set(0, 0.25, 0);
    bodyPivot.add(torso);

    const leftArmPivot = new THREE.Group();
    leftArmPivot.position.set(-0.31, 0.45, 0);
    const la = new THREE.Mesh(this.geoArm, shirtMat);
    la.position.set(0, -0.2, 0);
    const lh = new THREE.Mesh(this.geoHand, this.skinMat);
    lh.position.set(0, -0.44, 0);
    leftArmPivot.add(la, lh);
    bodyPivot.add(leftArmPivot);

    const rightArmPivot = new THREE.Group();
    rightArmPivot.position.set(0.31, 0.45, 0);
    const ra = new THREE.Mesh(this.geoArm, shirtMat);
    ra.position.set(0, -0.2, 0);
    const rh = new THREE.Mesh(this.geoHand, this.skinMat);
    rh.position.set(0, -0.44, 0);
    rightArmPivot.add(ra, rh);
    bodyPivot.add(rightArmPivot);

    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.52, 0);
    const head = new THREE.Mesh(this.geoHead, this.skinMat);
    head.position.set(0, 0.14, 0);
    const hair = new THREE.Mesh(this.geoHair, this.hairMat);
    hair.position.set(0, 0.26, -0.01);
    headPivot.add(head, hair);
    bodyPivot.add(headPivot);

    return {
      playerId: p.id,
      isGlb: false,
      root,
      shirtMat,
      trouserMat,
      shirtColor: p.appearance.shirtColor,
      trouserColor: p.appearance.trouserColor,
      side,
      idlePhase,
      mixer: null,
      actions: {},
      activeBaseAction: 'Idle',
      headBone: null,
      chestBone: null,
      targetYaw: 0,
      targetPitch: 0,
      curYaw: 0,
      curPitch: 0,
      bodyPivot,
      headPivot,
      leftArmPivot,
      rightArmPivot,
      reaction: null,
      reactionStart: 0,
      reactionEnd: 0,
    };
  }

  private animateCharacters(nowPerf: number, dt: number): void {
    const t = nowPerf / 1000;
    const lerpAlpha = Math.min(1, dt * 10);
    for (const rig of this.characterMap.values()) {
      // Smoothly track synced camera look direction
      rig.curYaw += (rig.targetYaw - rig.curYaw) * lerpAlpha;
      rig.curPitch += (rig.targetPitch - rig.curPitch) * lerpAlpha;

      if (rig.isGlb && rig.mixer) {
        if (rig.reaction && nowPerf >= rig.reactionEnd) {
          rig.actions[REACTION_ACTION_NAMES[rig.reaction]]?.fadeOut(0.25);
          rig.reaction = null;
          const baseName: 'Idle' | 'LeanPit' =
            (this.phase === 'LOCKED' || this.phase === 'ROLLING') && rig.actions.LeanPit ? 'LeanPit' : 'Idle';
          const base = rig.actions[baseName];
          if (base) {
            base.reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(0.25).play();
            rig.activeBaseAction = baseName;
          }
        }
        rig.mixer.update(dt);
        // Verified Blender Head bone axes: local +Y = yaw (left/right), local +X = pitch
        if (rig.chestBone && !rig.reaction) {
          rig.chestBone.rotation.y += rig.curYaw * 0.24;
        }
        if (rig.headBone) {
          if (!rig.reaction) {
            rig.headBone.rotation.y += rig.curYaw * 0.92;
            rig.headBone.rotation.x += -rig.curPitch * 0.85;
          }
          if (this.speakingIds.has(rig.playerId)) {
            rig.headBone.rotation.x += Math.sin(t * 16 + rig.idlePhase) * 0.055;
          }
        }
        continue;
      }

      const leanX = this.phase === 'LOCKED' || this.phase === 'ROLLING' ? 0.24 : 0.04 + Math.sin(t * 1.1 + rig.idlePhase) * 0.025;
      if (rig.bodyPivot) {
        rig.bodyPivot.rotation.x = leanX;
        rig.bodyPivot.rotation.y = rig.curYaw * 0.24;
      }
      if (rig.headPivot) {
        rig.headPivot.rotation.y = rig.curYaw + Math.sin(t * 0.55 + rig.idlePhase) * 0.05;
        rig.headPivot.rotation.x = -rig.curPitch + 0.06 + (this.speakingIds.has(rig.playerId) ? Math.sin(t * 16 + rig.idlePhase) * 0.06 : 0);
      }
    }
  }

  // ── Currency Notes & Dice ────────────────────────────────

  private syncLiveTableNotes(notes: DisclosedNote[]): void {
    const sig = `live:${this.layout}:${notes.map(n => n.id).join(',')}`;
    if (sig === this.renderedNoteSig) return;
    this.renderedNoteSig = sig;
    this.clearNotes();
    this.placeNotes(notes);
  }

  private syncDisclosedNotes(byRegion: Record<number, DisclosedNote[]>): void {
    const flat: DisclosedNote[] = [];
    for (let n = 1; n <= 6; n++) {
      for (const item of byRegion[n] || []) flat.push(item);
    }
    const sig = `final:${this.layout}:${flat.length}:${flat[0]?.id ?? ''}`;
    if (sig === this.renderedNoteSig) return;
    this.renderedNoteSig = sig;
    this.clearNotes();
    this.placeNotes(flat);
  }

  private clearNotes(): void {
    while (this.notesGroup.children.length > 0) this.notesGroup.remove(this.notesGroup.children[0]);
  }

  private placeNotes(
    notes: Array<{ id?: string; number: DieValue; denomination: Denomination; offsetX: number; offsetZ: number; rotation: number; layer: number }>
  ): void {
    const cellMap = new Map(getBoardCellBounds(this.layout).map(c => [c.number, c]));
    const hashId = (s: string) => {
      let h = 2166136261 >>> 0;
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return h >>> 0;
    };
    for (let idx = 0; idx < notes.length; idx++) {
      const note = notes[idx];
      const cell = cellMap.get(note.number);
      const mat = this.noteMaterials.get(note.denomination);
      if (!cell || !mat) continue;

      // Pick one of the 8 Blender physical note shapes deterministically per note id
      const key = note.id ?? `${note.number}:${note.denomination}:${idx}:${note.layer}`;
      const geom =
        this.noteGeometries.length > 0
          ? this.noteGeometries[hashId(key) % this.noteGeometries.length]
          : this.noteGeo;

      // Slightly bias random offsets away from dead-centre so the printed number stays readable under stacks
      const dist = Math.hypot(note.offsetX, note.offsetZ);
      let ox = note.offsetX;
      let oz = note.offsetZ;
      if (dist < 0.24) {
        const ang = (hashId(key + 'a') % 360) * (Math.PI / 180);
        ox = Math.cos(ang) * 0.34;
        oz = Math.sin(ang) * 0.32;
      }

      const mesh = new THREE.Mesh(geom, mat);
      const x = cell.centerX + ox * Math.max(0.18, cell.width - NOTE_WORLD_W * 0.62);
      const z = cell.centerZ + oz * Math.max(0.18, cell.depth - NOTE_WORLD_D * 0.68);
      const y = BOARD_SPEC.sheetTopY + 0.003 + Math.min(note.layer, 24) * 0.011;
      mesh.position.set(x, y, z);
      mesh.rotation.y = note.rotation;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.notesGroup.add(mesh);
    }
  }

  private updateDice(nowPerf: number): void {
    const pit = getDicePitBounds(this.layout);
    if (this.phase === 'PAYOUT') {
      const settleElapsed = nowPerf - this.payoutSettleStart;
      // Tension pause: if first 5 dice are all unique, slow down die #6 by +360 ms!
      const firstFiveUnique = new Set(this.diceTargets.slice(0, 5)).size === 5;
      if (this.payoutSettleStart > 0) {
        let allSettled = true;
        this.diceMeshes.forEach((die, idx) => {
          const slot = this.diceSlots[idx];
          const targetRot = DIE_UP_ROTATIONS[this.diceTargets[idx] ?? 1];
          const tension = idx === 5 && firstFiveUnique;
          const startAt = idx * 125 + (tension ? 360 : 0);
          const endAt = startAt + (tension ? 340 : 250);
          if (settleElapsed >= endAt) {
            die.position.set(slot.x, BOARD_SPEC.sheetTopY + DIE_SIZE / 2, slot.z);
            die.rotation.set(targetRot[0], targetRot[1] + slot.yaw, targetRot[2]);
            if ((this.landedDiceMask & (1 << idx)) === 0) {
              this.landedDiceMask |= 1 << idx;
              this.callbacks.onDieLand?.(idx, tension);
            }
          } else if (settleElapsed < startAt) {
            allSettled = false;
            const wob = Math.sin(nowPerf * 0.015 + idx) * 0.06;
            die.position.set(slot.x + wob, BOARD_SPEC.sheetTopY + DIE_SIZE / 2 + (tension ? 0.34 : 0.2), slot.z);
            die.rotation.x += tension ? 0.22 : 0.16;
            die.rotation.y += tension ? 0.17 : 0.12;
          } else {
            allSettled = false;
            const u = Math.min(1, (settleElapsed - startAt) / (endAt - startAt));
            const ease = 1 - Math.pow(1 - u, 3);
            const hop = Math.sin(u * Math.PI) * (tension ? 0.26 : 0.13) * (1 - u);
            die.position.set(slot.x, BOARD_SPEC.sheetTopY + DIE_SIZE / 2 + hop, slot.z);
            die.rotation.set(targetRot[0] + (1 - ease) * 1.1, targetRot[1] + slot.yaw + (1 - ease) * 0.85, targetRot[2]);
          }
        });
        if (allSettled) this.positionDiceResting();
      } else {
        this.positionDiceResting();
      }
      return;
    }
    if (this.phase !== 'LOCKED' && this.phase !== 'ROLLING') return;
    if (this.phase === 'LOCKED') {
      this.diceMeshes.forEach((die, idx) => {
        const ang = (idx / 6) * Math.PI * 2 + nowPerf * 0.006;
        die.position.set(
          pit.centerX + Math.cos(ang) * 0.24,
          BOARD_SPEC.sheetTopY + DIE_SIZE / 2 + 0.05 + Math.abs(Math.sin(nowPerf * 0.015 + idx)) * 0.04,
          pit.centerZ + Math.sin(ang) * 0.16
        );
        die.rotation.x += 0.08;
        die.rotation.y += 0.06;
      });
      return;
    }
    const elapsed = Math.max(0, Date.now() + this.clockOffsetMs - (this.rollStartedAt || Date.now()));
    this.diceMeshes.forEach((die, idx) => {
      const slot = this.diceSlots[idx];
      const u = Math.min(1, elapsed / 2400);
      const easeOut = 1 - Math.pow(1 - u, 2.2);
      const wobble = Math.sin(nowPerf * 0.014 + idx * 1.9) * (1 - easeOut) * 0.16;
      const hop = Math.abs(Math.sin(u * Math.PI * 3.5 + idx * 0.5)) * Math.max(0.06, 1 - u) * 0.62;
      die.position.set(
        pit.centerX + (slot.x - pit.centerX) * easeOut + wobble,
        BOARD_SPEC.sheetTopY + DIE_SIZE / 2 + hop,
        pit.centerZ + (slot.z - pit.centerZ) * easeOut + wobble * 0.6
      );
      die.rotation.x += 0.18 + idx * 0.015;
      die.rotation.y += 0.14 + idx * 0.012;
      die.rotation.z += 0.09;
    });
  }

  // ── Input & POV Drag-to-Look ─────────────────────────────

  private updatePointerNdc(ev: PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private pickBoardCell(): DieValue | null {
    this.raycaster.setFromCamera(this.pointerNdc, this.activeCamera);
    const hits = this.raycaster.intersectObjects(this.cellHitMeshes.map(c => c.mesh), false);
    if (hits.length === 0) return null;
    return this.cellHitMeshes.find(c => c.mesh === hits[0].object)?.number ?? null;
  }

  private handlePointerDown = (ev: PointerEvent): void => {
    if (ev.button !== 0) return;
    this.pointerDown = true;
    this.pointerDragging = false;
    this.downX = ev.clientX;
    this.downY = ev.clientY;
    this.lastX = ev.clientX;
    this.lastY = ev.clientY;
  };

  private handlePointerMove = (ev: PointerEvent): void => {
    if (this.pointerDown && this.viewMode === 'pov') {
      if (Math.hypot(ev.clientX - this.downX, ev.clientY - this.downY) > DRAG_DEADZONE_PX) {
        this.pointerDragging = true;
        const dx = ev.clientX - this.lastX;
        const dy = ev.clientY - this.lastY;
        this.povYaw = Math.max(-POV_MAX_YAW, Math.min(POV_MAX_YAW, this.povYaw - dx * 0.0044));
        this.povPitch = Math.max(POV_MIN_PITCH, Math.min(POV_MAX_PITCH, this.povPitch - dy * 0.0036));
        this.updatePovCameraTransform();
        this.notifyPovOffset();
        this.callbacks.onLookChange?.(this.povYaw, this.povPitch);
        this.canvas.style.cursor = 'grabbing';
        this.lastX = ev.clientX;
        this.lastY = ev.clientY;
        return;
      }
    }
    this.lastX = ev.clientX;
    this.lastY = ev.clientY;
    this.updatePointerNdc(ev);
    const picked = this.interactive ? this.pickBoardCell() : null;
    this.hoveredCell = picked;
    this.canvas.style.cursor = picked ? 'pointer' : this.viewMode === 'pov' ? 'grab' : 'default';
    if (picked && this.viewMode === 'pov') {
      const rect = this.canvas.getBoundingClientRect();
      this.callbacks.onHoverCellChange?.(picked, ev.clientX - rect.left, ev.clientY - rect.top);
    } else {
      this.callbacks.onHoverCellChange?.(null, 0, 0);
    }
    this.updateHighlightVisibility();
  };

  private handlePointerUp = (ev: PointerEvent): void => {
    if (!this.pointerDown) return;
    const wasDrag = this.pointerDragging;
    this.pointerDown = false;
    this.pointerDragging = false;
    if (!wasDrag && this.interactive && ev.button === 0) {
      this.updatePointerNdc(ev);
      const picked = this.pickBoardCell();
      if (picked) this.callbacks.onCellClick(picked);
    }
    this.canvas.style.cursor = this.hoveredCell ? 'pointer' : this.viewMode === 'pov' ? 'grab' : 'default';
  };

  private handlePointerCancel = (): void => {
    this.pointerDown = false;
    this.pointerDragging = false;
  };

  private handlePointerLeave = (): void => {
    this.pointerDown = false;
    this.pointerDragging = false;
    this.hoveredCell = null;
    this.callbacks.onHoverCellChange?.(null, 0, 0);
    this.canvas.style.cursor = 'default';
    this.updateHighlightVisibility();
  };

  private handleDoubleClick = (): void => {
    if (this.viewMode === 'pov') this.resetPovCamera();
  };

  private updateHighlightVisibility(): void {
    for (const c of this.cellHitMeshes) {
      (c.highlight.material as THREE.LineBasicMaterial).opacity = this.interactive && this.hoveredCell === c.number ? 0.95 : 0;
    }
  }

  private updatePovFov(): void {
    const aspect = this.povCamera.aspect || 16 / 9;
    const baseFov = this.mySeatIsSide ? 58 : 48;
    this.povCamera.fov = Math.min(76, baseFov + Math.max(0, 1.55 - aspect) * 26);
    this.povCamera.updateProjectionMatrix();
  }

  private handleResize = (): void => {
    if (!this.renderer) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height, false);
    const aspect = width / height;
    const prevPortrait = this.isPortrait;
    this.isPortrait = width < height;
    if (prevPortrait !== this.isPortrait && this.viewMode === 'top') this.syncCharacters();

    const minWorldW = this.isPortrait ? 5.6 : 9.0;
    const minWorldH = this.isPortrait ? 7.8 : 5.9;
    let halfH = minWorldH / 2;
    let halfW = halfH * aspect;
    if (halfW < minWorldW / 2) {
      halfW = minWorldW / 2;
      halfH = halfW / aspect;
    }
    this.orthoCamera.left = -halfW;
    this.orthoCamera.right = halfW;
    this.orthoCamera.top = halfH;
    this.orthoCamera.bottom = -halfH;
    this.orthoCamera.updateProjectionMatrix();

    this.povCamera.aspect = aspect;
    this.updatePovFov();
  };

  private handleContextLost = (ev: Event): void => {
    ev.preventDefault();
    this.callbacks.onWebglError('Graphics context lost.');
  };

  private handleVisibility = (): void => {
    if (document.hidden) {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    } else if (!this.disposed && this.rafId === null) {
      this.lastFramePerf = performance.now();
      this.startLoop();
    }
  };

  private startLoop(): void {
    this.lastFramePerf = performance.now();
    const tick = (nowPerf: number) => {
      if (this.disposed || document.hidden || !this.renderer) return;
      const dt = Math.min(0.05, Math.max(0.001, (nowPerf - this.lastFramePerf) / 1000));
      this.lastFramePerf = nowPerf;
      if (nowPerf - this.lastLightingCheck > 30_000) {
        this.lastLightingCheck = nowPerf;
        this.applyLocalTimeLighting();
      }
      this.animateCharacters(nowPerf, dt);
      this.updateVillageLife(nowPerf, dt);
      this.updateDice(nowPerf);
      for (const [num, line] of this.confirmLines.entries()) {
        const until = this.confirmFlashes.get(num) ?? 0;
        const mat = line.material as THREE.LineBasicMaterial;
        if (until > nowPerf) mat.opacity = Math.min(1, (until - nowPerf) / 300);
        else {
          mat.opacity = 0;
          if (until > 0) this.confirmFlashes.delete(num);
        }
      }
      this.renderer.render(this.scene, this.activeCamera);
      this.updateScreenLabels(nowPerf);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private updateScreenLabels(nowPerf: number): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const seen = new Set<string>();
    const vec = new THREE.Vector3();
    const cam = this.activeCamera;

    for (const p of this.playersData) {
      if (p.left) continue;
      const rig = this.characterMap.get(p.id);
      if (!rig || !rig.root.visible) continue;
      seen.add(p.id);

      let nodes = this.labelNodes.get(p.id);
      if (!nodes) {
        const nameEl = document.createElement('div');
        nameEl.className = 'player-label';
        const bubbleEl = document.createElement('div');
        bubbleEl.className = 'player-bubble';
        bubbleEl.hidden = true;
        this.labelHost.appendChild(nameEl);
        this.labelHost.appendChild(bubbleEl);
        nodes = { nameEl, bubbleEl };
        this.labelNodes.set(p.id, nodes);
      }

      if (this.viewMode === 'pov') {
        vec.set(rig.root.position.x, 1.88, rig.root.position.z);
      } else {
        const ox = rig.side === 'left' ? -0.45 : rig.side === 'right' ? 0.45 : 0;
        const oz = rig.side === 'bottom' ? 0.56 : rig.side === 'top' ? -0.52 : 0.45;
        vec.set(rig.root.position.x + ox, 0.2, rig.root.position.z + oz);
      }
      vec.project(cam);
      if (vec.z > 1 || vec.z < -1) {
        nodes.nameEl.hidden = true;
        nodes.bubbleEl.hidden = true;
        continue;
      }

      const px = Math.max(46, Math.min(w - 46, (vec.x * 0.5 + 0.5) * w));
      const py = Math.max(24, Math.min(h - 14, (-vec.y * 0.5 + 0.5) * h));
      nodes.nameEl.hidden = false;
      nodes.nameEl.textContent = p.connected ? p.name : `${p.name} · Away`;
      nodes.nameEl.className = `player-label${p.id === this.myPlayerId ? ' me' : ''}${p.connected ? '' : ' offline'}${this.speakingIds.has(p.id) ? ' speaking' : ''}`;
      nodes.nameEl.style.left = `${px}px`;
      nodes.nameEl.style.top = `${py}px`;

      const bubble = this.activeBubbles.get(p.id);
      if (bubble && nowPerf < bubble.expiresAt) {
        nodes.bubbleEl.hidden = false;
        nodes.bubbleEl.textContent = bubble.text;
        nodes.bubbleEl.style.left = `${Math.max(88, Math.min(w - 88, px))}px`;
        nodes.bubbleEl.style.top = `${Math.max(30, py - 24)}px`;
      } else {
        if (bubble) this.activeBubbles.delete(p.id);
        nodes.bubbleEl.hidden = true;
      }
    }

    for (const [id, nodes] of this.labelNodes.entries()) {
      if (!seen.has(id)) {
        nodes.nameEl.remove();
        nodes.bubbleEl.remove();
        this.labelNodes.delete(id);
      }
    }
  }

  public dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('pointercancel', this.handlePointerCancel);
    this.canvas.removeEventListener('pointerleave', this.handlePointerLeave);
    this.canvas.removeEventListener('dblclick', this.handleDoubleClick);
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibility);

    const sharedMats = new Set<THREE.Material>();
    const sharedGeos = new Set<THREE.BufferGeometry>();
    if (this.glbAssets) {
      if (this.glbAssets.dieGeometry) sharedGeos.add(this.glbAssets.dieGeometry);
      if (this.glbAssets.dieMaterial) sharedMats.add(this.glbAssets.dieMaterial);
      if (this.glbAssets.noteGeometry) sharedGeos.add(this.glbAssets.noteGeometry);
      this.glbAssets.noteGeometries.forEach(g => sharedGeos.add(g));
      for (const grp of [
        this.glbAssets.tableScene,
        this.glbAssets.characterScene,
        this.glbAssets.roosterScene,
        this.glbAssets.npcScene,
        this.glbAssets.palmScene,
      ]) {
        grp?.traverse(o => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          if (m.geometry) sharedGeos.add(m.geometry);
          const ms = Array.isArray(m.material) ? m.material : [m.material];
          ms.forEach(mat => { if (mat) sharedMats.add(mat); });
        });
      }
    }

    for (const rig of this.characterMap.values()) {
      rig.mixer?.stopAllAction();
      rig.shirtMat.dispose();
      rig.trouserMat.dispose();
    }
    this.characterMap.clear();
    this.roosters.forEach(r => r.mixer.stopAllAction());
    this.roosters = [];
    this.npcs.forEach(n => n.mixer.stopAllAction());
    this.npcs = [];

    this.scene.traverse(obj => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.geometry && !sharedGeos.has(mesh.geometry)) mesh.geometry.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach(m => {
        if (!m || sharedMats.has(m)) return;
        (m as THREE.MeshStandardMaterial).map?.dispose();
        m.dispose();
      });
    });

    this.geoLeg.dispose();
    this.geoTorso.dispose();
    this.geoArm.dispose();
    this.geoHand.dispose();
    this.geoHead.dispose();
    this.geoHair.dispose();
    this.skinMat.dispose();
    this.hairMat.dispose();
    this.pitRimMat.dispose();
    if (!sharedGeos.has(this.noteGeo)) this.noteGeo.dispose();
    this.multiplierGeo.dispose();
    this.multiplierMats.forEach(m => {
      m.map?.dispose();
      m.dispose();
    });
    this.labelHost.innerHTML = '';

    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
  }
}
