export const pushCapped = <T>(items: T[], item: T, max: number) => {
  if (items.length >= max) items.shift();
  items.push(item);
};

export const trimCapped = <T>(items: T[], max: number): T[] => {
  if (items.length <= max) return items;
  return items.slice(items.length - max);
};
