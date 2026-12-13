export type SegmentKind = 'empty' | 'safe' | 'hazard' | 'finish';

export interface LevelTheme {
  name: string;
  bgHex: string;
  fogHex: string;
  pillarHex: string;
  safeHex: string;
  safeAccentHex: string;
  hazardHex: string;
  hazardGlowHex: string;
  finishHex: string;
}

export interface RingBlueprint {
  index: number;
  y: number;
  segments: SegmentKind[];
  spinSpeed: number;
  initialAngle: number;
  gemSlot: number | null;
  isFinish: boolean;
}

export interface LevelBlueprint {
  levelNumber: number;
  theme: LevelTheme;
  rings: RingBlueprint[];
  ringSpacing: number;
  startY: number;
  finishY: number;
}

export const LEVEL_THEMES: LevelTheme[] = [
  {
    name: 'Кобальт и Коралл',
    bgHex: '#0d1526',
    fogHex: '#0d1526',
    pillarHex: '#e2e8f0',
    safeHex: '#2563eb',
    safeAccentHex: '#60a5fa',
    hazardHex: '#ff3b30',
    hazardGlowHex: '#ff6b4a',
    finishHex: '#f59e0b',
  },
  {
    name: 'Изумруд и Мандарин',
    bgHex: '#0b1d20',
    fogHex: '#0b1d20',
    pillarHex: '#ecfdf5',
    safeHex: '#10b981',
    safeAccentHex: '#34d399',
    hazardHex: '#f43f5e',
    hazardGlowHex: '#fb7185',
    finishHex: '#fbbf24',
  },
  {
    name: 'Ультрафиолет и Золото',
    bgHex: '#160f29',
    fogHex: '#160f29',
    pillarHex: '#f3e8ff',
    safeHex: '#7c3aed',
    safeAccentHex: '#a78bfa',
    hazardHex: '#f97316',
    hazardGlowHex: '#fb923c',
    finishHex: '#fde047',
  },
  {
    name: 'Лагуна и Рубин',
    bgHex: '#0a1727',
    fogHex: '#0a1727',
    pillarHex: '#e0f2fe',
    safeHex: '#06b6d4',
    safeAccentHex: '#22d3ee',
    hazardHex: '#ef4444',
    hazardGlowHex: '#f87171',
    finishHex: '#f59e0b',
  },
  {
    name: 'Янтарь и Гранат',
    bgHex: '#1d131a',
    fogHex: '#1d131a',
    pillarHex: '#fef3c7',
    safeHex: '#f59e0b',
    safeAccentHex: '#fbbf24',
    hazardHex: '#e11d48',
    hazardGlowHex: '#fb7185',
    finishHex: '#38bdf8',
  },
  {
    name: 'Лайм и Фуксия',
    bgHex: '#0d1b16',
    fogHex: '#0d1b16',
    pillarHex: '#ecfccb',
    safeHex: '#22c55e',
    safeAccentHex: '#4ade80',
    hazardHex: '#ec4899',
    hazardGlowHex: '#f472b6',
    finishHex: '#facc15',
  },
];

export const SLOTS_PER_RING = 12;
export const RING_SPACING = 3.2;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateLevel(levelNumber: number, baseSeed: number): LevelBlueprint {
  const levelSeed = (baseSeed ^ Math.imul(levelNumber + 17, 2654435761)) >>> 0;
  const rand = mulberry32(levelSeed);

  const theme = LEVEL_THEMES[(levelNumber - 1) % LEVEL_THEMES.length];
  const ringCount = Math.min(26, 13 + Math.floor((levelNumber - 1) * 1.1));
  const rings: RingBlueprint[] = [];

  for (let i = 0; i < ringCount; i++) {
    const y = -i * RING_SPACING;
    const segments: SegmentKind[] = new Array(SLOTS_PER_RING).fill('safe');

    if (i === 0) {
      // Top ring: guaranteed safe zone around slot 0 (where the ball spawns)
      // Open a generous 3-slot gap on the opposite side
      const gapStart = 4 + Math.floor(rand() * 3);
      for (let g = 0; g < 3; g++) {
        segments[(gapStart + g) % SLOTS_PER_RING] = 'empty';
      }
      if (levelNumber >= 2) {
        segments[(gapStart + 5) % SLOTS_PER_RING] = 'hazard';
      }
      rings.push({
        index: i,
        y,
        segments,
        spinSpeed: 0,
        initialAngle: 0,
        gemSlot: null,
        isFinish: false,
      });
      continue;
    }

    // Gap size scales gently down with level, always at least 1 wide or 2 adjacent
    const gapWidth =
      levelNumber <= 2
        ? 3
        : levelNumber <= 6
          ? rand() < 0.55
            ? 2
            : 3
          : rand() < 0.7
            ? 2
            : 1;

    const gapStart = Math.floor(rand() * SLOTS_PER_RING);
    for (let g = 0; g < gapWidth; g++) {
      segments[(gapStart + g) % SLOTS_PER_RING] = 'empty';
    }

    // Optional second smaller gap on ~30% of rings for dynamic routing
    if (rand() < 0.28) {
      const secondGap = (gapStart + 6) % SLOTS_PER_RING;
      if (segments[secondGap] === 'safe') {
        segments[secondGap] = 'empty';
      }
    }

    // Hazard count increases gradually with level, always leaving plenty of safe slots
    const maxHazards = Math.min(5, 1 + Math.floor(levelNumber * 0.45));
    const hazardCount = Math.min(
      maxHazards,
      1 + Math.floor(rand() * (1 + Math.min(4, levelNumber * 0.5)))
    );

    let placedHazards = 0;
    let attempts = 0;
    while (placedHazards < hazardCount && attempts < 24) {
      attempts++;
      const slot = Math.floor(rand() * SLOTS_PER_RING);
      if (segments[slot] === 'safe') {
        // Count remaining safe slots to ensure at least 3 safe slots exist
        const safeCount = segments.filter((s) => s === 'safe').length;
        if (safeCount <= 3) break;
        segments[slot] = 'hazard';
        placedHazards++;
      }
    }

    // Spinning rings appear gradually starting from level 3
    let spinSpeed = 0;
    if (levelNumber >= 3 && rand() < Math.min(0.45, 0.12 + levelNumber * 0.03)) {
      const dir = rand() < 0.5 ? 1 : -1;
      spinSpeed = dir * (0.28 + rand() * Math.min(0.65, 0.2 + levelNumber * 0.03));
    }

    // Occasional bonus crystal over a gap or safe segment
    let gemSlot: number | null = null;
    if (i > 1 && rand() < 0.22) {
      gemSlot = gapStart;
    }

    rings.push({
      index: i,
      y,
      segments,
      spinSpeed,
      initialAngle: rand() * Math.PI * 2,
      gemSlot,
      isFinish: false,
    });
  }

  // Final glowing finish pad at the bottom
  const finishY = -ringCount * RING_SPACING;
  rings.push({
    index: ringCount,
    y: finishY,
    segments: new Array(SLOTS_PER_RING).fill('finish'),
    spinSpeed: 0,
    initialAngle: 0,
    gemSlot: null,
    isFinish: true,
  });

  return {
    levelNumber,
    theme,
    rings,
    ringSpacing: RING_SPACING,
    startY: 2.2,
    finishY,
  };
}
