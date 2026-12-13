import type {ShopListItem, StorageItem} from '@/types';

export interface EnrichedShopItem extends ShopListItem {
  name: string;
  unit: string;
  step: number;
  boughtTime: number;
}

export const RECENT_PURCHASES = 3;

export function shoppingGroups(
  items: ShopListItem[],
  storageItems: StorageItem[],
  search: string,
) {
  const storage = new Map(storageItems.map(item => [item.id, item]));
  const query = search.trim().toLowerCase();
  const active: EnrichedShopItem[] = [];
  const bought: EnrichedShopItem[] = [];
  for (const item of items) {
    const linked = item.storageId ? storage.get(item.storageId) : undefined;
    const name = linked?.name ?? item.name ?? '—';
    if (!name.toLowerCase().includes(query)) continue;
    const group = item.boughtAt ? bought : active;
    group.push({
      ...item,
      name,
      unit: linked?.unit ?? '',
      step: linked?.step ?? 1,
      // Older servers returned MySQL timestamps with a space instead of T.
      boughtTime: item.boughtAt
        ? Date.parse(item.boughtAt.replace(' ', 'T')) || 0
        : 0,
    });
  }
  active.sort((a, b) => a.name.localeCompare(b.name, 'pl'));
  bought.sort((a, b) => b.boughtTime - a.boughtTime || b.id - a.id);
  return {active, bought};
}

export function purchaseAge(time: number, now: number) {
  if (!time) return 'Brak daty';
  const minutes = Math.floor((now - time) / 60000);
  if (minutes < 1) return 'przed chwilą';
  if (minutes < 60) return `${minutes} min temu`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} godz. temu`;
  const date = new Date(time);
  return date.toLocaleDateString('pl-PL', {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() !== new Date(now).getFullYear() && {
      year: 'numeric',
    }),
  });
}
