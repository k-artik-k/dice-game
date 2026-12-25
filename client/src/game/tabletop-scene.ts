// Fixed 90° Overhead Orthographic 3D Tabletop Scene (zero GLB 404s, zero bananas/incense)
// Supports classic / split / columns layouts, central dice throw pit, and articulated low-poly characters.

import * as THREE from 'three';
import { BOARD_SPEC, type Denomination, type ReactionType, type TableLayout } from '../config.ts';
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

export interface SceneCallbacks {
  onCellClick: (number: DieValue) => void;
  onReady: () => void;
  onWebglError: (message: string) => void;
}

interface CharacterRig {
  playerId: string;
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  shirtMat: THREE.MeshStandardMaterial;
  trouserMat: THREE.MeshStandardMaterial;
  shirtColor: string;
  trouserColor: string;
  side: SeatTransform['side'];
  idlePhase: number;
  reaction: ReactionType | null;
  reactionStart: number;
  reactionEnd: number;
}

// BoxGeometry order: +X(3), -X(4), +Y(1), -Y(6), +Z(2), -Z(5)
const DIE_UP_ROTATIONS: Record<DieValue, [number, number, number]> = {
  1: [0, 0, 0],
  6: [Math.PI, 0, 0],
  2: [-Math.PI / 2, 0, 0],
  5: [Math.PI / 2, 0, 0],
  3: [0, 0, Math.PI / 2],
  4: [0, 0, -Math.PI / 2],
};

const NOTE_WORLD_W = 0.56;
const NOTE_WORLD_D = 0.265;
const DIE_SIZE = 0.245;

export class TabletopScene {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private labelHost: HTMLElement;
  private callbacks: SceneCallbacks;

  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera: THREE.OrthographicCamera;
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();

  private ambientLight!: THREE.AmbientLight;
  private hemiLight!: THREE.HemisphereLight;
  private sunLight!: THREE.DirectionalLight;
  private sandMat!: THREE.MeshStandardMaterial;

  private layout: TableLayout = 'classic';
  private boardGroup = new THREE.Group();
  private sheetMesh: THREE.Mesh | null = null;
  private pitRimGroup = new THREE.Group();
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

  private characterGroup = new THREE.Group();
  private characterMap = new Map<string, CharacterRig>();
  private labelNodes = new Map<string, { nameEl: HTMLElement; bubbleEl: HTMLElement }>();
  private activeBubbles = new Map<string, { text: string; expiresAt: number }>();

  private notesGroup = new THREE.Group();
  private noteGeo = new THREE.BoxGeometry(0.56, 0.005, 0.265);
  private noteMaterials = new Map<Denomination, THREE.MeshStandardMaterial>();
  private renderedNoteSig = '';

  private diceGroup = new THREE.Group();
  private diceMeshes: THREE.Mesh[] = [];
  private diceTargets: DieValue[] = [1, 2, 3, 4, 5, 6];
  private diceSlots: Array<{ x: number; z: number; yaw: number }> = [];
  private rollSeed = 1;
  private rollStartedAt: number | null = null;
  private payoutSettleStart = 0;
  private speakingIds = new Set<string>();
  private phase: GamePhase = 'BETTING';

  private playersData: PublicPlayer[] = [];
  private myPlayerId = '';
  private clockOffsetMs = 0;

  private rafId: number | null = null;
  private lastLightingCheck = 0;
  private disposed = false;

  // Shared geometries for articulated low-poly characters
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

    this.camera = new THREE.OrthographicCamera(-5, 5, 3, -3, 0.1, 40);
    // EXACT 90-degree overhead fixed camera (-Z strictly UP on screen)
    this.camera.position.set(0, 14, 0);
    this.camera.up.set(0, 0, -1);
    this.camera.lookAt(0, 0, 0);
  }

  public init(initialLayout: TableLayout = 'classic'): void {
    this.layout = initialLayout;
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
    this.renderer.toneMappingExposure = 1.04;
    this.maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    this.canvas.addEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointerleave', this.handlePointerLeave);
    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibility);

    this.setupLighting();
    this.setupGroundAndTable();
    this.setupCurrencyMaterials();
    this.setupMultiplierMaterials();
    this.setupDice();

    this.scene.add(
      this.boardGroup,
      this.pitRimGroup,
      this.winBorderGroup,
      this.multiplierGroup,
      this.characterGroup,
      this.notesGroup,
      this.diceGroup
    );
    this.rebuildBoardLayout(this.layout);

    this.handleResize();
    this.callbacks.onReady();
    this.startLoop();
  }

  private setupLighting(): void {
    const p = getLightingProfile();
    this.scene.background = new THREE.Color(p.backgroundHex);

    this.ambientLight = new THREE.AmbientLight(p.ambientColor, p.ambientIntensity);
    this.hemiLight = new THREE.HemisphereLight(p.hemiSky, p.hemiGround, p.hemiIntensity);
    this.sunLight = new THREE.DirectionalLight(p.sunColor, p.sunIntensity);
    this.sunLight.position.set(...p.sunPos);
    this.sunLight.castShadow = true;
    const shadowSize = window.innerWidth >= 900 ? 2048 : 1024;
    this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.sunLight.shadow.camera.left = -6.5;
    this.sunLight.shadow.camera.right = 6.5;
    this.sunLight.shadow.camera.top = 5;
    this.sunLight.shadow.camera.bottom = -5;
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 25;
    this.sunLight.shadow.bias = -0.0008;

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
  }

  private setupGroundAndTable(): void {
    const p = getLightingProfile();
    const sandTex = createSandTextures(this.maxAniso);
    this.sandMat = new THREE.MeshStandardMaterial({
      map: sandTex.map,
      bumpMap: sandTex.bumpMap,
      bumpScale: 0.06,
      color: p.sandTint,
      roughness: 0.98,
      metalness: 0,
    });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(36, 26), this.sandMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // Physical wooden table (mostly covered by the clean printed board sheet)
    const tableMat = new THREE.MeshStandardMaterial({ color: 0x513b2c, roughness: 0.88 });
    const top = new THREE.Mesh(
      new THREE.BoxGeometry(BOARD_SPEC.tableWidth, 0.08, BOARD_SPEC.tableDepth),
      tableMat
    );
    top.position.set(0, BOARD_SPEC.tableHeight - 0.04, 0);
    top.castShadow = true;
    top.receiveShadow = true;
    this.scene.add(top);

    const legGeo = new THREE.BoxGeometry(0.14, BOARD_SPEC.tableHeight - 0.08, 0.14);
    const lx = BOARD_SPEC.tableWidth / 2 - 0.18;
    const lz = BOARD_SPEC.tableDepth / 2 - 0.18;
    for (const [x, z] of [
      [-lx, -lz],
      [lx, -lz],
      [-lx, lz],
      [lx, lz],
    ]) {
      const leg = new THREE.Mesh(legGeo, tableMat);
      leg.position.set(x, (BOARD_SPEC.tableHeight - 0.08) / 2, z);
      leg.castShadow = true;
      this.scene.add(leg);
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
      (obj.material as THREE.Material)?.dispose();
    }
    this.cellHitMeshes = [];
    this.confirmLines.clear();

    // Clean printed sheet covering practically the entire tabletop
    const sheetMat = new THREE.MeshStandardMaterial({
      map: createBoardSheetTexture(layout, this.maxAniso),
      roughness: 0.88,
      metalness: 0,
    });
    this.sheetMesh = new THREE.Mesh(
      new THREE.BoxGeometry(BOARD_SPEC.sheetWidth, 0.012, BOARD_SPEC.sheetDepth),
      sheetMat
    );
    this.sheetMesh.position.set(0, BOARD_SPEC.sheetTopY - 0.006, 0);
    this.sheetMesh.receiveShadow = true;
    this.boardGroup.add(this.sheetMesh);

    // Subtle low physical timber rails bordering the central dice throw pit
    const pit = getDicePitBounds(layout);
    const rimMat = new THREE.MeshStandardMaterial({ color: 0x3b3026, roughness: 0.85 });
    const railT = 0.032;
    const railH = 0.028;
    const ry = BOARD_SPEC.sheetTopY + railH / 2;

    const topRail = new THREE.Mesh(new THREE.BoxGeometry(pit.width + railT, railH, railT), rimMat);
    topRail.position.set(pit.centerX, ry, pit.centerZ - pit.depth / 2);
    const botRail = new THREE.Mesh(new THREE.BoxGeometry(pit.width + railT, railH, railT), rimMat);
    botRail.position.set(pit.centerX, ry, pit.centerZ + pit.depth / 2);
    const leftRail = new THREE.Mesh(new THREE.BoxGeometry(railT, railH, pit.depth + railT), rimMat);
    leftRail.position.set(pit.centerX - pit.width / 2, ry, pit.centerZ);
    const rightRail = new THREE.Mesh(new THREE.BoxGeometry(railT, railH, pit.depth + railT), rimMat);
    rightRail.position.set(pit.centerX + pit.width / 2, ry, pit.centerZ);
    [topRail, botRail, leftRail, rightRail].forEach(r => {
      r.castShadow = true;
      r.receiveShadow = true;
      this.pitRimGroup.add(r);
    });

    // Exact raycast hitboxes + hover borders for the 6 regions
    for (const cell of getBoardCellBounds(layout)) {
      const hitGeo = new THREE.PlaneGeometry(cell.width, cell.depth);
      const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
      const mesh = new THREE.Mesh(hitGeo, hitMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(cell.centerX, BOARD_SPEC.sheetTopY + 0.003, cell.centerZ);
      this.boardGroup.add(mesh);

      const borderGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(cell.width - 0.04, cell.depth - 0.04));
      const borderMat = new THREE.LineBasicMaterial({ color: 0x221e1a, transparent: true, opacity: 0 });
      const highlight = new THREE.LineSegments(borderGeo, borderMat);
      highlight.rotation.x = -Math.PI / 2;
      highlight.position.set(cell.centerX, BOARD_SPEC.sheetTopY + 0.008, cell.centerZ);
      this.boardGroup.add(highlight);

      const confirmGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(cell.width - 0.025, cell.depth - 0.025));
      const confirmMat = new THREE.LineBasicMaterial({ color: 0x33593e, transparent: true, opacity: 0 });
      const confirmLine = new THREE.LineSegments(confirmGeo, confirmMat);
      confirmLine.rotation.x = -Math.PI / 2;
      confirmLine.position.set(cell.centerX, BOARD_SPEC.sheetTopY + 0.011, cell.centerZ);
      this.boardGroup.add(confirmLine);
      this.confirmLines.set(cell.number, confirmLine);

      this.cellHitMeshes.push({ number: cell.number, mesh, highlight });
    }

    this.diceSlots = getDiceLandingSlots(layout, this.rollSeed);
    this.positionDiceResting();
  }

  private hoveredCell: DieValue | null = null;
  private setupCurrencyMaterials(): void {
    const denoms: Denomination[] = [100, 200, 500, 1000, 2000];
    for (const d of denoms) {
      this.noteMaterials.set(
        d,
        new THREE.MeshStandardMaterial({
          map: createBanknoteTexture(d, this.maxAniso),
          roughness: 0.82,
          metalness: 0.01,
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
    while (this.multiplierGroup.children.length > 0) {
      this.multiplierGroup.remove(this.multiplierGroup.children[0]);
    }
    while (this.winBorderGroup.children.length > 0) {
      const obj = this.winBorderGroup.children[0] as THREE.LineSegments;
      this.winBorderGroup.remove(obj);
      obj.geometry?.dispose();
      (obj.material as THREE.Material)?.dispose();
    }
    if (!show || !counts) return;

    const cells = getBoardCellBounds(this.layout);
    for (const cell of cells) {
      const c = counts[cell.number] || 0;
      if (c < 2) continue; // Only show ×2, ×3, etc. — never ×1
      const mat = this.multiplierMats.get(Math.min(6, c));
      if (mat) {
        const badge = new THREE.Mesh(this.multiplierGeo, mat);
        badge.rotation.x = -Math.PI / 2;
        badge.position.set(
          cell.centerX + cell.width / 2 - 0.25,
          BOARD_SPEC.sheetTopY + 0.025,
          cell.centerZ - cell.depth / 2 + 0.18
        );
        this.multiplierGroup.add(badge);
      }

      const borderGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(cell.width - 0.03, cell.depth - 0.03));
      const borderMat = new THREE.LineBasicMaterial({ color: 0x33593e });
      const line = new THREE.LineSegments(borderGeo, borderMat);
      line.rotation.x = -Math.PI / 2;
      line.position.set(cell.centerX, BOARD_SPEC.sheetTopY + 0.012, cell.centerZ);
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
    if (this.diceSlots.length !== 6) {
      this.diceSlots = getDiceLandingSlots(this.layout, this.rollSeed);
    }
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
    const layoutChanged = params.layout !== this.layout;
    if (layoutChanged) {
      this.rebuildBoardLayout(params.layout);
      this.renderedNoteSig = '';
    }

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

    if (params.diceResults && params.diceResults.length === 6) {
      this.diceTargets = [...params.diceResults];
    }
    if (params.phase === 'PAYOUT' && prevPhase !== 'PAYOUT') {
      this.payoutSettleStart = performance.now();
    } else if (params.phase !== 'ROLLING' && params.phase !== 'LOCKED' && params.phase !== 'PAYOUT') {
      this.positionDiceResting();
    }

    this.syncCharacters();
    this.syncMultiplierBadges(params.diceCounts, params.phase === 'PAYOUT' && !params.allUnique);

    if (params.phase === 'ENDED' && params.disclosedNotes) {
      this.syncDisclosedNotes(params.disclosedNotes);
    } else {
      this.syncLiveTableNotes(params.tableNotes);
    }
    this.updateHighlightVisibility();
  }

  public setSpeakingPlayers(ids: Set<string>): void {
    this.speakingIds = ids;
  }

  public flashCellConfirm(number: DieValue): void {
    this.confirmFlashes.set(number, performance.now() + 450);
  }

  /** Reactions play character animation ONLY — no text bubble. */
  public triggerReaction(playerId: string, reaction: ReactionType): void {
    const now = performance.now();
    const rig = this.characterMap.get(playerId);
    if (rig) {
      rig.reaction = reaction;
      rig.reactionStart = now;
      rig.reactionEnd = now + 2400;
    }
  }

  public triggerChatBubble(playerId: string, text: string): void {
    this.activeBubbles.set(playerId, { text, expiresAt: performance.now() + 4800 });
  }

  // ── Articulated Low-Poly Characters ──────────────────────

  private syncCharacters(): void {
    const activePlayers = this.playersData.filter(p => !p.left);
    const activeIds = new Set(activePlayers.map(p => p.id));

    for (const [pid, rig] of this.characterMap.entries()) {
      if (!activeIds.has(pid)) {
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

    const seats = computeSeatTransforms(activePlayers.length, this.isPortrait);
    activePlayers.forEach((p, idx) => {
      const seat = seats[idx];
      let rig = this.characterMap.get(p.id);
      if (!rig) {
        rig = this.createCharacterRig(p, seat.side, idx * 1.15);
        this.characterMap.set(p.id, rig);
        this.characterGroup.add(rig.root);
      }
      rig.side = seat.side;
      rig.root.position.set(seat.x, 0, seat.z);
      rig.root.rotation.y = seat.rotationY;
      rig.root.visible = p.connected;

      if (rig.shirtColor !== p.appearance.shirtColor) {
        rig.shirtColor = p.appearance.shirtColor;
        rig.shirtMat.color.set(p.appearance.shirtColor);
      }
      if (rig.trouserColor !== p.appearance.trouserColor) {
        rig.trouserColor = p.appearance.trouserColor;
        rig.trouserMat.color.set(p.appearance.trouserColor);
      }
    });
  }

  private createCharacterRig(p: PublicPlayer, side: SeatTransform['side'], idlePhase: number): CharacterRig {
    const root = new THREE.Group();
    const shirtMat = new THREE.MeshStandardMaterial({ color: p.appearance.shirtColor, roughness: 0.82 });
    const trouserMat = new THREE.MeshStandardMaterial({ color: p.appearance.trouserColor, roughness: 0.88 });

    // Legs
    const leftLeg = new THREE.Mesh(this.geoLeg, trouserMat);
    leftLeg.position.set(-0.11, 0.28, 0);
    leftLeg.castShadow = true;
    const rightLeg = new THREE.Mesh(this.geoLeg, trouserMat);
    rightLeg.position.set(0.11, 0.28, 0);
    rightLeg.castShadow = true;
    root.add(leftLeg, rightLeg);

    // Upper body pivot (allows subtle idle sway, lean forward, laugh bounce, slump)
    const bodyPivot = new THREE.Group();
    bodyPivot.position.set(0, 0.56, 0);
    root.add(bodyPivot);

    const torso = new THREE.Mesh(this.geoTorso, shirtMat);
    torso.position.set(0, 0.25, 0);
    torso.castShadow = true;
    bodyPivot.add(torso);

    // Left arm pivot (at shoulder)
    const leftArmPivot = new THREE.Group();
    leftArmPivot.position.set(-0.31, 0.45, 0);
    const leftArm = new THREE.Mesh(this.geoArm, shirtMat);
    leftArm.position.set(0, -0.2, 0);
    leftArm.castShadow = true;
    const leftHand = new THREE.Mesh(this.geoHand, this.skinMat);
    leftHand.position.set(0, -0.44, 0);
    leftArmPivot.add(leftArm, leftHand);
    bodyPivot.add(leftArmPivot);

    // Right arm pivot (at shoulder)
    const rightArmPivot = new THREE.Group();
    rightArmPivot.position.set(0.31, 0.45, 0);
    const rightArm = new THREE.Mesh(this.geoArm, shirtMat);
    rightArm.position.set(0, -0.2, 0);
    rightArm.castShadow = true;
    const rightHand = new THREE.Mesh(this.geoHand, this.skinMat);
    rightHand.position.set(0, -0.44, 0);
    rightArmPivot.add(rightArm, rightHand);
    bodyPivot.add(rightArmPivot);

    // Head pivot
    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.52, 0);
    const head = new THREE.Mesh(this.geoHead, this.skinMat);
    head.position.set(0, 0.14, 0);
    head.castShadow = true;
    const hair = new THREE.Mesh(this.geoHair, this.hairMat);
    hair.position.set(0, 0.26, -0.01);
    headPivot.add(head, hair);
    bodyPivot.add(headPivot);

    return {
      playerId: p.id,
      root,
      bodyPivot,
      headPivot,
      leftArmPivot,
      rightArmPivot,
      shirtMat,
      trouserMat,
      shirtColor: p.appearance.shirtColor,
      trouserColor: p.appearance.trouserColor,
      side,
      idlePhase,
      reaction: null,
      reactionStart: 0,
      reactionEnd: 0,
    };
  }

  private animateCharacters(nowPerf: number): void {
    const t = nowPerf / 1000;
    for (const rig of this.characterMap.values()) {
      // Base subtle idle breathing & gentle looking toward the table
      let bodyRotX = 0.04 + Math.sin(t * 1.1 + rig.idlePhase) * 0.025;
      let bodyRotZ = Math.sin(t * 0.7 + rig.idlePhase) * 0.02;
      let bodyPosY = 0.56;
      let headRotX = 0.06;
      let headRotY = Math.sin(t * 0.55 + rig.idlePhase) * 0.08;
      let lArmX = -0.14;
      let rArmX = -0.14;
      let lArmZ = 0.06;
      let rArmZ = -0.06;

      if (rig.reaction && nowPerf < rig.reactionEnd) {
        const u = (nowPerf - rig.reactionStart) / 1000;
        switch (rig.reaction) {
          case 'celebrate':
            lArmX = -2.45 + Math.sin(u * 12) * 0.25;
            rArmX = -2.45 + Math.cos(u * 12) * 0.25;
            bodyPosY = 0.56 + Math.abs(Math.sin(u * 8)) * 0.06;
            break;
          case 'laugh':
            bodyRotX = -0.12 + Math.sin(u * 18) * 0.08;
            headRotX = -0.18 + Math.sin(u * 18) * 0.1;
            lArmX = -0.7;
            rArmX = -0.7;
            break;
          case 'shock':
            bodyRotX = -0.22;
            lArmX = -1.6;
            rArmX = -1.6;
            lArmZ = 0.4;
            rArmZ = -0.4;
            break;
          case 'disappointed':
            bodyRotX = 0.22;
            headRotX = 0.3;
            lArmX = 0.05;
            rArmX = 0.05;
            break;
          case 'angry':
            bodyRotX = 0.16;
            bodyRotZ = Math.sin(u * 22) * 0.05;
            lArmX = -0.85;
            rArmX = -0.85;
            lArmZ = 0.28;
            rArmZ = -0.28;
            break;
          case 'facepalm':
            bodyRotX = 0.16;
            headRotX = 0.28;
            rArmX = -2.0;
            rArmZ = 0.42;
            break;
        }
      } else if (rig.reaction) {
        rig.reaction = null;
      }

      rig.bodyPivot.position.y = bodyPosY;
      rig.bodyPivot.rotation.x = bodyRotX;
      rig.bodyPivot.rotation.z = bodyRotZ;
      rig.headPivot.rotation.x = headRotX;
      rig.headPivot.rotation.y = headRotY;
      rig.leftArmPivot.rotation.set(lArmX, 0, lArmZ);
      rig.rightArmPivot.rotation.set(rArmX, 0, rArmZ);
    }
  }

  // ── Currency Note Rendering ──────────────────────────────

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
    while (this.notesGroup.children.length > 0) {
      this.notesGroup.remove(this.notesGroup.children[0]);
    }
  }

  private placeNotes(
    notes: Array<{ number: DieValue; denomination: Denomination; offsetX: number; offsetZ: number; rotation: number; layer: number }>
  ): void {
    const cellMap = new Map(getBoardCellBounds(this.layout).map(c => [c.number, c]));
    for (const note of notes) {
      const cell = cellMap.get(note.number);
      const mat = this.noteMaterials.get(note.denomination);
      if (!cell || !mat) continue;

      const mesh = new THREE.Mesh(this.noteGeo, mat);
      const x = cell.centerX + note.offsetX * Math.max(0.15, cell.width - NOTE_WORLD_W * 0.72);
      const z = cell.centerZ + note.offsetZ * Math.max(0.15, cell.depth - NOTE_WORLD_D * 0.78);
      const y = BOARD_SPEC.sheetTopY + 0.005 + Math.min(note.layer, 24) * 0.0055;
      mesh.position.set(x, y, z);
      mesh.rotation.y = note.rotation;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.notesGroup.add(mesh);
    }
  }

  // ── Dice Throw Animation inside Central Pit ──────────────

  private updateDice(nowPerf: number): void {
    const pit = getDicePitBounds(this.layout);

    if (this.phase === 'PAYOUT') {
      const settleElapsed = nowPerf - this.payoutSettleStart;
      if (settleElapsed < 420 && this.payoutSettleStart > 0) {
        const u = Math.min(1, settleElapsed / 420);
        const ease = 1 - Math.pow(1 - u, 3);
        this.diceMeshes.forEach((die, idx) => {
          const slot = this.diceSlots[idx];
          const targetRot = DIE_UP_ROTATIONS[this.diceTargets[idx] ?? 1];
          const hop = Math.sin(u * Math.PI) * 0.14 * (1 - u);
          die.position.set(slot.x, BOARD_SPEC.sheetTopY + DIE_SIZE / 2 + hop, slot.z);
          die.rotation.set(
            targetRot[0] + (1 - ease) * 0.9,
            targetRot[1] + slot.yaw + (1 - ease) * 0.7,
            targetRot[2]
          );
        });
      } else {
        this.positionDiceResting();
      }
      return;
    }

    if (this.phase !== 'LOCKED' && this.phase !== 'ROLLING') return;

    if (this.phase === 'LOCKED') {
      // Cluster slightly and rattle gently before the throw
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

    // Anti-spoiler tumble: spins unpredictably until PAYOUT reveals authoritative faces
    const elapsed = Math.max(0, Date.now() + this.clockOffsetMs - (this.rollStartedAt || Date.now()));
    const originX = pit.centerX;
    const originZ = pit.centerZ;

    this.diceMeshes.forEach((die, idx) => {
      const slot = this.diceSlots[idx];
      const u = Math.min(1, elapsed / 2400);
      const easeOut = 1 - Math.pow(1 - u, 2.2);
      const wobble = Math.sin(nowPerf * 0.014 + idx * 1.9) * (1 - easeOut) * 0.16;
      const hop = Math.abs(Math.sin(u * Math.PI * 3.5 + idx * 0.5)) * Math.max(0.06, 1 - u) * 0.62;
      die.position.set(
        originX + (slot.x - originX) * easeOut + wobble,
        BOARD_SPEC.sheetTopY + DIE_SIZE / 2 + hop,
        originZ + (slot.z - originZ) * easeOut + wobble * 0.6
      );
      die.rotation.x += 0.18 + idx * 0.015;
      die.rotation.y += 0.14 + idx * 0.012;
      die.rotation.z += 0.09;
    });
  }

  // ── Raycasting & Input ───────────────────────────────────

  private updatePointerNdc(ev: PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private pickBoardCell(): DieValue | null {
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.cellHitMeshes.map(c => c.mesh), false);
    if (hits.length === 0) return null;
    const found = this.cellHitMeshes.find(c => c.mesh === hits[0].object);
    return found ? found.number : null;
  }

  private handlePointerMove = (ev: PointerEvent): void => {
    this.updatePointerNdc(ev);
    const picked = this.interactive ? this.pickBoardCell() : null;
    this.hoveredCell = picked;
    this.canvas.style.cursor = picked ? 'pointer' : 'default';
    this.updateHighlightVisibility();
  };

  private handlePointerLeave = (): void => {
    this.hoveredCell = null;
    this.canvas.style.cursor = 'default';
    this.updateHighlightVisibility();
  };

  private handlePointerDown = (ev: PointerEvent): void => {
    if (!this.interactive || ev.button !== 0) return;
    this.updatePointerNdc(ev);
    const picked = this.pickBoardCell();
    if (picked) this.callbacks.onCellClick(picked);
  };

  private updateHighlightVisibility(): void {
    for (const c of this.cellHitMeshes) {
      const mat = c.highlight.material as THREE.LineBasicMaterial;
      mat.opacity = this.interactive && this.hoveredCell === c.number ? 0.92 : 0;
    }
  }

  // ── Fixed Overhead Framing ───────────────────────────────

  private handleResize = (): void => {
    if (!this.renderer) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height, false);

    const prevPortrait = this.isPortrait;
    this.isPortrait = width < height;
    if (prevPortrait !== this.isPortrait) {
      this.syncCharacters();
    }

    // In portrait mobile mode, players sit top/bottom so table spans almost full viewport width
    const minWorldW = this.isPortrait ? 5.6 : 9.0;
    const minWorldH = this.isPortrait ? 7.8 : 5.9;
    const aspect = width / height;

    let halfH = minWorldH / 2;
    let halfW = halfH * aspect;
    if (halfW < minWorldW / 2) {
      halfW = minWorldW / 2;
      halfH = halfW / aspect;
    }

    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.camera.updateProjectionMatrix();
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
      this.startLoop();
    }
  };

  private startLoop(): void {
    const tick = (nowPerf: number) => {
      if (this.disposed || document.hidden || !this.renderer) return;

      if (nowPerf - this.lastLightingCheck > 30_000) {
        this.lastLightingCheck = nowPerf;
        this.applyLocalTimeLighting();
      }

      this.animateCharacters(nowPerf);
      this.updateDice(nowPerf);
      for (const [num, line] of this.confirmLines.entries()) {
        const until = this.confirmFlashes.get(num) ?? 0;
        const mat = line.material as THREE.LineBasicMaterial;
        if (until > nowPerf) {
          mat.opacity = Math.min(1, (until - nowPerf) / 300);
        } else {
          mat.opacity = 0;
          if (until > 0) this.confirmFlashes.delete(num);
        }
      }
      this.renderer.render(this.scene, this.camera);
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

    for (const p of this.playersData) {
      if (p.left) continue;
      const rig = this.characterMap.get(p.id);
      if (!rig) continue;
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

      // Push label outward from the tabletop based on which side the player stands on
      const offsetX = rig.side === 'left' ? -0.45 : rig.side === 'right' ? 0.45 : 0;
      const offsetZ = rig.side === 'bottom' ? 0.56 : rig.side === 'top' ? -0.52 : 0.45;
      vec.set(rig.root.position.x + offsetX, 0.2, rig.root.position.z + offsetZ);
      vec.project(this.camera);

      const px = Math.max(52, Math.min(w - 52, (vec.x * 0.5 + 0.5) * w));
      const py = Math.max(24, Math.min(h - 10, (-vec.y * 0.5 + 0.5) * h));

      const speaking = this.speakingIds.has(p.id);
      nodes.nameEl.textContent = p.name;
      nodes.nameEl.className = `player-label${p.id === this.myPlayerId ? ' me' : ''}${p.connected ? '' : ' offline'}${speaking ? ' speaking' : ''}`;
      nodes.nameEl.style.left = `${px}px`;
      nodes.nameEl.style.top = `${py}px`;

      const bubble = this.activeBubbles.get(p.id);
      if (bubble && nowPerf < bubble.expiresAt) {
        nodes.bubbleEl.hidden = false;
        nodes.bubbleEl.textContent = bubble.text;
        nodes.bubbleEl.className = 'player-bubble';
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
    this.canvas.removeEventListener('pointerleave', this.handlePointerLeave);
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibility);

    this.scene.traverse(obj => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry?.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach(m => {
        if (!m) return;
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
    this.noteGeo.dispose();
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
