import { ResourceType } from "../types";

/**
 * Formats a stock, cost or count the same way everywhere:
 * whole numbers below 1,000 (never "0.00"), then 12.5k, 1.20M, 3.40B.
 */
export const formatResource = (amount: number): string => {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '0';
  const sign = amount < 0 ? '-' : '';
  const a = Math.abs(amount);
  if (a < 1000) return sign + Math.floor(a).toString();
  if (a < 999_950) return sign + (a / 1e3).toFixed(1) + 'k';
  if (a < 999_995_000) return sign + (a / 1e6).toFixed(2) + 'M';
  return sign + (a / 1e9).toFixed(2) + 'B';
};

/** "CONCENTRATED_ESSENCE" -> "Concentrated essence" */
export const resourceName = (res: string): string => {
  const s = res.toLowerCase().replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/**
 * Calculates current time-of-day multiplier.
 * Night time (6 PM to 6 AM) gives a bonus to vampires.
 */
export const getNightMultiplier = (): number => {
  const hour = new Date().getHours();
  // Night is 18:00 (6PM) to 06:00 (6AM)
  const isNight = hour >= 18 || hour < 6;
  return isNight ? 1.25 : 1.0;
};

/**
 * Calculates offline production.
 * @param secondsOffline Time in seconds since last save
 * @param rates Net production per second for each resource
 * @param capSeconds Max offline time to calculate (e.g. 24h = 86400)
 */
export const calculateOfflineProduction = (
  secondsOffline: number, 
  rates: Partial<Record<ResourceType, number>>,
  capSeconds: number = 86400
): Partial<Record<ResourceType, number>> => {
  const effectiveTime = Math.min(secondsOffline, capSeconds);
  const gains: Partial<Record<ResourceType, number>> = {};

  Object.entries(rates).forEach(([key, rate]) => {
    const r = key as ResourceType;
    if (typeof rate === 'number' && !isNaN(rate)) {
       gains[r] = rate * effectiveTime;
    }
  });

  return gains;
};
