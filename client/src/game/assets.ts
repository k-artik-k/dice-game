// Lazy GLB loader for Blender-authored realistic low-poly PBR assets & living courtyard scenery.
// Falls back cleanly to null per asset if fetching/parsing fails.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface LoadedGameAssets {
  tableScene: THREE.Group | null;
  dieGeometry: THREE.BufferGeometry | null;
  dieMaterial: THREE.MeshStandardMaterial | null;
  noteGeometry: THREE.BufferGeometry | null;
  noteGeometries: THREE.BufferGeometry[];
  characterScene: THREE.Group | null;
  characterClips: THREE.AnimationClip[];
  roosterScene: THREE.Group | null;
  roosterClips: THREE.AnimationClip[];
  npcScene: THREE.Group | null;
  npcClips: THREE.AnimationClip[];
  palmScene: THREE.Group | null;
}

let cachedPromise: Promise<LoadedGameAssets> | null = null;

export function loadGameAssets(maxAniso: number): Promise<LoadedGameAssets> {
  if (cachedPromise) return cachedPromise;

  const loader = new GLTFLoader();
  const loadOne = (url: string) => loader.loadAsync(url).catch(() => null);

  cachedPromise = Promise.all([
    loadOne('/assets/game/table.glb'),
    loadOne('/assets/game/die.glb'),
    loadOne('/assets/game/notes.glb'),
    loadOne('/assets/game/character.glb'),
    loadOne('/assets/game/rooster.glb'),
    loadOne('/assets/game/npc.glb'),
    loadOne('/assets/game/palm.glb'),
  ]).then(([tableGltf, dieGltf, notesGltf, charGltf, roosterGltf, npcGltf, palmGltf]) => {
    const applyAniso = (obj: THREE.Object3D | null) => {
      if (!obj) return;
      obj.traverse(child => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach(m => {
          const std = m as THREE.MeshStandardMaterial;
          if (!std) return;
          if (std.map) {
            std.map.anisotropy = maxAniso;
            std.map.colorSpace = THREE.SRGBColorSpace;
          }
          if (std.normalMap) std.normalMap.anisotropy = maxAniso;
          if (std.roughnessMap) std.roughnessMap.anisotropy = maxAniso;
        });
      });
    };

    const prepareShadows = (obj: THREE.Group | null, receive = true) => {
      if (!obj) return;
      obj.traverse(child => {
        const mesh = child as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.castShadow = true;
          mesh.receiveShadow = receive;
        }
      });
    };

    const tableScene = tableGltf?.scene ?? null;
    applyAniso(tableScene);
    prepareShadows(tableScene);

    let dieGeometry: THREE.BufferGeometry | null = null;
    let dieMaterial: THREE.MeshStandardMaterial | null = null;
    if (dieGltf) {
      applyAniso(dieGltf.scene);
      dieGltf.scene.traverse(child => {
        const mesh = child as THREE.Mesh;
        if (mesh.isMesh && !dieGeometry) {
          dieGeometry = mesh.geometry;
          dieMaterial = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
          if (dieMaterial) dieMaterial.roughness = 1.0;
        }
      });
    }

    const noteGeometries: THREE.BufferGeometry[] = [];
    if (notesGltf) {
      notesGltf.scene.traverse(child => {
        const mesh = child as THREE.Mesh;
        if (mesh.isMesh && mesh.geometry) {
          noteGeometries.push(mesh.geometry);
        }
      });
    }
    const noteGeometry = noteGeometries[0] ?? null;

    const characterScene = charGltf?.scene ?? null;
    applyAniso(characterScene);
    const roosterScene = roosterGltf?.scene ?? null;
    prepareShadows(roosterScene, false);
    const npcScene = npcGltf?.scene ?? null;
    prepareShadows(npcScene, false);
    const palmScene = palmGltf?.scene ?? null;
    prepareShadows(palmScene, false);

    return {
      tableScene,
      dieGeometry,
      dieMaterial,
      noteGeometry,
      noteGeometries,
      characterScene,
      characterClips: charGltf?.animations || [],
      roosterScene,
      roosterClips: roosterGltf?.animations || [],
      npcScene,
      npcClips: npcGltf?.animations || [],
      palmScene,
    };
  });

  return cachedPromise;
}

/** Minimal warm sand/sky gradient dome for 3D POV horizon atmosphere. */
export function createSkyDome(): {
  mesh: THREE.Mesh;
  uniforms: { uTop: { value: THREE.Color }; uHorizon: { value: THREE.Color }; uBottom: { value: THREE.Color } };
} {
  const uniforms = {
    uTop: { value: new THREE.Color('#7B98B8') },
    uHorizon: { value: new THREE.Color('#DFCDB0') },
    uBottom: { value: new THREE.Color('#B59A73') },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uTop;
      uniform vec3 uHorizon;
      uniform vec3 uBottom;
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos).y;
        vec3 col = h >= 0.0
          ? mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.55))
          : mix(uHorizon, uBottom, clamp(-h * 3.0, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(32, 24, 16), mat);
  return { mesh, uniforms };
}
