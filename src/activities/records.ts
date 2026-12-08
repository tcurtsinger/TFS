/** Personal bests, kept in localStorage: fastest tour, best landing score per marina. */
interface Records {
  tourBest?: number;
  landingBest: Record<string, number>;
}

const KEY = 'tfs.records.v1';

function load(): Records {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const r = JSON.parse(raw) as Partial<Records>;
      return {
        tourBest: Number.isFinite(r.tourBest) ? r.tourBest : undefined,
        landingBest: typeof r.landingBest === 'object' && r.landingBest ? r.landingBest : {},
      };
    }
  } catch {
    // storage blocked or corrupt
  }
  return { landingBest: {} };
}

const records = load();

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(records));
  } catch {
    // storage blocked: bests last for this visit only
  }
}

/** Record a tour time; returns the previous best (undefined if none). */
export function recordTour(seconds: number): number | undefined {
  const prev = records.tourBest;
  if (prev === undefined || seconds < prev) {
    records.tourBest = seconds;
    save();
  }
  return prev;
}

export function tourBest(): number | undefined {
  return records.tourBest;
}

/** Record a landing score at a marina; returns the previous best (undefined if none). */
export function recordLanding(marinaId: string, score: number): number | undefined {
  const prev = records.landingBest[marinaId];
  if (prev === undefined || score > prev) {
    records.landingBest[marinaId] = score;
    save();
  }
  return prev;
}

export function landingBest(marinaId: string): number | undefined {
  return records.landingBest[marinaId];
}
