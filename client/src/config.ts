export {
  APP_CONFIG,
  DEFAULT_APPEARANCE,
  DENOMINATIONS,
  GAME_CONSTANTS,
  REACTIONS,
  REACTION_LABELS,
  SHIRT_COLORS,
  TABLE_LAYOUTS,
  TABLE_LAYOUT_LABELS,
  TROUSER_COLORS,
} from '../../src/config.ts';

export type { ColorOption, Denomination, ReactionType, TableLayout } from '../../src/config.ts';

export const BOARD_SPEC = {
  // World dimensions (metres) — matched by Blender table & printed board sheet
  sheetWidth: 4.8,
  sheetDepth: 2.6,
  sheetTopY: 0.785,
  tableWidth: 5.0,
  tableDepth: 2.8,
  tableHeight: 0.77,
  cellMarginX: 0.09,
  cellMarginZ: 0.09,
  cellGap: 0.06,
  // 4 columns across, 2 rows down:
  // Row 0: [1, 2, 3, 4]
  // Row 1: [5, centre, centre, 6]
} as const;

export const CURRENCY_META: Record<
  100 | 200 | 500 | 1000 | 2000,
  { label: string; short: string; base: string; dark: string; accent: string; ink: string; code: string }
> = {
  100: {
    label: '₹100',
    short: '100',
    base: '#DFD6E8',
    dark: '#7A6491',
    accent: '#5C4972',
    ink: '#2C2336',
    code: 'ONE HUNDRED',
  },
  200: {
    label: '₹200',
    short: '200',
    base: '#F1DCAC',
    dark: '#B88424',
    accent: '#8D6114',
    ink: '#3A280A',
    code: 'TWO HUNDRED',
  },
  500: {
    label: '₹500',
    short: '500',
    base: '#D9DCD1',
    dark: '#626C5B',
    accent: '#475041',
    ink: '#252B22',
    code: 'FIVE HUNDRED',
  },
  1000: {
    label: '₹1,000',
    short: '1K',
    base: '#E7D1C5',
    dark: '#8C4D38',
    accent: '#683524',
    ink: '#321D15',
    code: 'ONE THOUSAND',
  },
  2000: {
    label: '₹2,000',
    short: '2K',
    base: '#E7CFD9',
    dark: '#8D4363',
    accent: '#6B2E48',
    ink: '#321624',
    code: 'TWO THOUSAND',
  },
};
