import { BUILDING_DEFINITIONS, ResourceType } from '../types';
import { formatResource } from './resourceUtils';

type Cost = Partial<Record<ResourceType, number>>;
type Amounts = Partial<Record<ResourceType, number>>;

const nameOf = (res: string) => res.charAt(0) + res.slice(1).toLowerCase().replace(/_/g, ' ');

/** Resources whose price is higher than the store can ever hold: saving up will not help, only more storage will. */
export const storageShortfalls = (cost: Cost, caps: Amounts) =>
  Object.entries(cost).filter(([res, amt]) => (amt ?? 0) > (caps[res as ResourceType] ?? 0)).map(([res, amt]) => ({ res, need: amt as number, cap: caps[res as ResourceType] ?? 0 }));

/** Names of the lair buildings that raise the store of `res`, the cheapest first. */
export const storageBuildingsFor = (res: string): string[] =>
  Object.values(BUILDING_DEFINITIONS)
    .filter(b => (b.storage?.[res as ResourceType] ?? 0) > 0 && b.id !== 'dark_citadel')
    .sort((a, b) => Object.values(a.baseCost).reduce((x, y) => x + (y ?? 0), 0) - Object.values(b.baseCost).reduce((x, y) => x + (y ?? 0), 0))
    .map(b => b.name);

/**
 * Why something cannot be bought yet, in a sentence the player can act on. A price above the storage cap is called out
 * first, because waiting never fixes it (the greyed-out button gave no hint). Null when everything is affordable.
 */
export const whyNotAffordable = (cost: Cost, resources: Amounts, caps: Amounts): string | null => {
  const tooBig = storageShortfalls(cost, caps);
  if (tooBig.length) {
    const s = tooBig[0];
    const where = storageBuildingsFor(s.res).slice(0, 3);
    return `${nameOf(s.res)}: costs ${formatResource(s.need)} but you can only store ${formatResource(s.cap)}.` + (where.length ? ` More room: ${where.join(', ')}.` : ' Build more storage.');
  }
  const short = Object.entries(cost).filter(([res, amt]) => (resources[res as ResourceType] ?? 0) < (amt ?? 0));
  if (!short.length) return null;
  return 'Need ' + short.slice(0, 3).map(([res, amt]) => `${formatResource(Math.ceil((amt ?? 0) - (resources[res as ResourceType] ?? 0)))} more ${nameOf(res).toLowerCase()}`).join(', ') + '.';
};
