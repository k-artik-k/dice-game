// Pure layout geometry shared by printed board texture, raycast hitboxes, dice pit, and character seating

import { BOARD_SPEC, type TableLayout } from '../config.ts';

export interface SeatTransform {
  x: number;
  z: number;
  rotationY: number;
  side: 'left' | 'right' | 'bottom' | 'top';
}

export interface RectBounds {
  centerX: number;
  centerZ: number;
  width: number;
  depth: number;
}

export interface CellBounds extends RectBounds {
  number: 1 | 2 | 3 | 4 | 5 | 6;
}

export function getBoardCellBounds(layout: TableLayout = 'classic'): CellBounds[] {
  const { sheetWidth, sheetDepth, cellMarginX, cellMarginZ, cellGap } = BOARD_SPEC;
  const innerW = sheetWidth - cellMarginX * 2;
  const innerD = sheetDepth - cellMarginZ * 2;

  if (layout === 'split') {
    const cellW = (innerW - cellGap * 2) / 3;
    const rowD = (innerD - cellGap * 2) * 0.34;
    const topZ = -innerD / 2 + rowD / 2;
    const botZ = innerD / 2 - rowD / 2;
    const colX = (c: number) => -innerW / 2 + cellW / 2 + c * (cellW + cellGap);
    return [
      { number: 1, centerX: colX(0), centerZ: topZ, width: cellW, depth: rowD },
      { number: 2, centerX: colX(1), centerZ: topZ, width: cellW, depth: rowD },
      { number: 3, centerX: colX(2), centerZ: topZ, width: cellW, depth: rowD },
      { number: 4, centerX: colX(0), centerZ: botZ, width: cellW, depth: rowD },
      { number: 5, centerX: colX(1), centerZ: botZ, width: cellW, depth: rowD },
      { number: 6, centerX: colX(2), centerZ: botZ, width: cellW, depth: rowD },
    ];
  }

  if (layout === 'columns') {
    const sideW = (innerW - cellGap * 2) * 0.285;
    const cellD = (innerD - cellGap * 2) / 3;
    const leftX = -innerW / 2 + sideW / 2;
    const rightX = innerW / 2 - sideW / 2;
    const rowZ = (r: number) => -innerD / 2 + cellD / 2 + r * (cellD + cellGap);
    return [
      { number: 1, centerX: leftX, centerZ: rowZ(0), width: sideW, depth: cellD },
      { number: 2, centerX: leftX, centerZ: rowZ(1), width: sideW, depth: cellD },
      { number: 3, centerX: leftX, centerZ: rowZ(2), width: sideW, depth: cellD },
      { number: 4, centerX: rightX, centerZ: rowZ(0), width: sideW, depth: cellD },
      { number: 5, centerX: rightX, centerZ: rowZ(1), width: sideW, depth: cellD },
      { number: 6, centerX: rightX, centerZ: rowZ(2), width: sideW, depth: cellD },
    ];
  }

  // Default: 'classic' — 4 across top (1 2 3 4), 5 | dice pit | 6 below
  const cellW = (innerW - cellGap * 3) / 4;
  const cellD = (innerD - cellGap) / 2;
  const colX = (col: number) => -innerW / 2 + cellW / 2 + col * (cellW + cellGap);
  const rowZ = (row: number) => -innerD / 2 + cellD / 2 + row * (cellD + cellGap);
  return [
    { number: 1, centerX: colX(0), centerZ: rowZ(0), width: cellW, depth: cellD },
    { number: 2, centerX: colX(1), centerZ: rowZ(0), width: cellW, depth: cellD },
    { number: 3, centerX: colX(2), centerZ: rowZ(0), width: cellW, depth: cellD },
    { number: 4, centerX: colX(3), centerZ: rowZ(0), width: cellW, depth: cellD },
    { number: 5, centerX: colX(0), centerZ: rowZ(1), width: cellW, depth: cellD },
    { number: 6, centerX: colX(3), centerZ: rowZ(1), width: cellW, depth: cellD },
  ];
}

export function getDicePitBounds(layout: TableLayout = 'classic'): RectBounds {
  const { sheetWidth, sheetDepth, cellMarginX, cellMarginZ, cellGap } = BOARD_SPEC;
  const innerW = sheetWidth - cellMarginX * 2;
  const innerD = sheetDepth - cellMarginZ * 2;

  if (layout === 'split') {
    const rowD = (innerD - cellGap * 2) * 0.34;
    const pitD = innerD - rowD * 2 - cellGap * 2;
    return { centerX: 0, centerZ: 0, width: innerW, depth: pitD };
  }

  if (layout === 'columns') {
    const sideW = (innerW - cellGap * 2) * 0.285;
    const pitW = innerW - sideW * 2 - cellGap * 2;
    return { centerX: 0, centerZ: 0, width: pitW, depth: innerD };
  }

  // classic
  const cellW = (innerW - cellGap * 3) / 4;
  const cellD = (innerD - cellGap) / 2;
  return {
    centerX: 0,
    centerZ: -innerD / 2 + cellD / 2 + (cellD + cellGap),
    width: cellW * 2 + cellGap,
    depth: cellD,
  };
}

/** Clean non-overlapping landing spots inside the active layout's dice pit. */
export function getDiceLandingSlots(layout: TableLayout, seed: number): Array<{ x: number; z: number; yaw: number }> {
  const pit = getDicePitBounds(layout);
  const cols = layout === 'columns' ? 2 : layout === 'split' ? 6 : 3;
  const rows = layout === 'columns' ? 3 : layout === 'split' ? 1 : 2;
  const padX = Math.min(0.32, pit.width * 0.16);
  const padZ = Math.min(0.24, pit.depth * 0.2);
  const spanX = Math.max(0.2, pit.width - padX * 2);
  const spanZ = Math.max(0.1, pit.depth - padZ * 2);

  // Simple deterministic LCG from roll seed so dice scatter naturally without overlapping
  let s = (Math.abs(seed) | 1) >>> 0;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };

  const slots: Array<{ x: number; z: number; yaw: number }> = [];
  for (let i = 0; i < 6; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const bx = cols === 1 ? 0 : -spanX / 2 + (col / (cols - 1)) * spanX;
    const bz = rows === 1 ? 0 : -spanZ / 2 + (row / (rows - 1)) * spanZ;
    const jx = (rand() - 0.5) * Math.min(0.14, spanX / (cols * 4));
    const jz = (rand() - 0.5) * Math.min(0.12, spanZ / (Math.max(1, rows) * 3.2));
    slots.push({
      x: pit.centerX + bx + jx,
      z: pit.centerZ + bz + jz,
      yaw: (rand() - 0.5) * 0.55,
    });
  }
  return slots;
}

/**
 * Distribute 1..10 real players naturally around the table outside its edges.
 * Portrait viewports shift players to top & bottom so the table stays large and easy to tap on mobile.
 */
export function computeSeatTransforms(count: number, portrait = false): SeatTransform[] {
  if (count <= 0) return [];
  const halfW = BOARD_SPEC.tableWidth / 2;
  const halfD = BOARD_SPEC.tableDepth / 2;
  const sideDist = 0.84;

  const landscapeMap: Record<number, [number, number, number, number]> = {
    1: [0, 0, 1, 0],
    2: [1, 1, 0, 0],
    3: [1, 1, 1, 0],
    4: [1, 1, 2, 0],
    5: [2, 2, 1, 0],
    6: [2, 2, 2, 0],
    7: [2, 3, 2, 0],
    8: [2, 2, 2, 2],
    9: [2, 3, 2, 2],
    10: [2, 2, 3, 3],
  };

  // Portrait mobile: keep sides clear so table fills screen width
  const portraitMap: Record<number, [number, number, number, number]> = {
    1: [0, 0, 1, 0],
    2: [0, 0, 1, 1],
    3: [0, 0, 2, 1],
    4: [0, 0, 2, 2],
    5: [0, 0, 3, 2],
    6: [0, 0, 3, 3],
    7: [0, 0, 4, 3],
    8: [0, 0, 4, 4],
    9: [0, 0, 5, 4],
    10: [0, 0, 5, 5],
  };

  const map = portrait ? portraitMap : landscapeMap;
  const [leftN, rightN, bottomN, topN] = map[Math.min(10, Math.max(1, count))] ?? [0, 0, 5, 5];
  const faceCenter = (x: number, z: number) => Math.atan2(-x, -z);
  const spread = (n: number, span: number) => {
    if (n <= 0) return [] as number[];
    if (n === 1) return [0];
    return Array.from({ length: n }, (_, i) => -span / 2 + (i / (n - 1)) * span);
  };

  const tbSpan = portrait ? 3.8 : 3.3;

  // Interleave seats across opposing edges so 2 players sit directly across each other
  // even inside a 10-seat room, while seatIndex stays fixed when others join or leave.
  const leftSeats: SeatTransform[] = [];
  const rightSeats: SeatTransform[] = [];
  const bottomSeats: SeatTransform[] = [];
  const topSeats: SeatTransform[] = [];

  spread(leftN, 1.85).forEach((z, i) => {
    const x = -(halfW + sideDist + (leftN >= 3 && i === 1 ? 0.14 : 0));
    leftSeats.push({ x, z, rotationY: faceCenter(x, z), side: 'left' });
  });
  spread(rightN, 1.85).forEach((z, i) => {
    const x = halfW + sideDist + (rightN >= 3 && i === 1 ? 0.14 : 0);
    rightSeats.push({ x, z, rotationY: faceCenter(x, z), side: 'right' });
  });
  spread(bottomN, tbSpan).forEach(x => {
    const z = halfD + sideDist - 0.04;
    bottomSeats.push({ x, z, rotationY: faceCenter(x, z), side: 'bottom' });
  });
  spread(topN, tbSpan).forEach(x => {
    const z = -(halfD + sideDist - 0.04);
    topSeats.push({ x, z, rotationY: faceCenter(x, z), side: 'top' });
  });

  // Order center indices first on each edge
  const centerOrder = (arr: SeatTransform[]) => {
    if (arr.length <= 2) return arr;
    const mid = Math.floor(arr.length / 2);
    return [arr[mid], ...arr.filter((_, i) => i !== mid)];
  };
  const b = centerOrder(bottomSeats);
  const t = centerOrder(topSeats);
  const l = centerOrder(leftSeats);
  const r = centerOrder(rightSeats);

  const ordered: SeatTransform[] = [];
  const maxLen = Math.max(b.length, t.length, l.length, r.length);
  for (let i = 0; i < maxLen; i++) {
    if (b[i]) ordered.push(b[i]);
    if (t[i]) ordered.push(t[i]);
    if (l[i]) ordered.push(l[i]);
    if (r[i]) ordered.push(r[i]);
  }
  return ordered.slice(0, count);
}

/**
 * In 3D POV mode, the viewing player is always hidden on the bottom-front (+Z) edge.
 * All other participants distribute evenly along left, far (-Z), and right edges facing the viewer/table.
 */
export function computePovOtherSeats(otherCount: number): SeatTransform[] {
  if (otherCount <= 0) return [];
  const halfW = BOARD_SPEC.tableWidth / 2;
  const halfD = BOARD_SPEC.tableDepth / 2;
  const sideDist = 0.80;

  // [leftN, rightN, topN] — never place anyone on the viewer's front edge (+Z)
  const povMap: Record<number, [number, number, number]> = {
    1: [0, 0, 1],
    2: [1, 1, 0],
    3: [1, 1, 1],
    4: [1, 1, 2],
    5: [1, 1, 3],
    6: [2, 2, 2],
    7: [2, 2, 3],
    8: [2, 2, 4],
    9: [3, 3, 3],
  };

  const [leftN, rightN, topN] = povMap[Math.min(9, Math.max(1, otherCount))] ?? [3, 3, 3];
  const seats: SeatTransform[] = [];
  const faceCenter = (x: number, z: number) => Math.atan2(-x, -z);
  const spread = (n: number, span: number) => {
    if (n <= 0) return [] as number[];
    if (n === 1) return [0];
    return Array.from({ length: n }, (_, i) => -span / 2 + (i / (n - 1)) * span);
  };

  spread(topN, 3.6).forEach(x => {
    const z = -(halfD + sideDist - 0.06);
    seats.push({ x, z, rotationY: faceCenter(x, z), side: 'top' });
  });
  spread(leftN, 1.9).forEach(z => {
    const x = -(halfW + sideDist);
    seats.push({ x, z, rotationY: faceCenter(x, z), side: 'left' });
  });
  spread(rightN, 1.9).forEach(z => {
    const x = halfW + sideDist;
    seats.push({ x, z, rotationY: faceCenter(x, z), side: 'right' });
  });

  return seats.slice(0, otherCount);
}
