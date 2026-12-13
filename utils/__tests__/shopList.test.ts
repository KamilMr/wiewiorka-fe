import {purchaseAge, shoppingGroups} from '../shopList';
import type {ShopListItem} from '@/types';

const item = (
  id: number,
  name: string,
  boughtAt: string | null = null,
): ShopListItem => ({id, name, boughtAt, itemNumber: 1, pantryId: 'home'});

it('keeps remaining products alphabetical and shows the latest purchase first', () => {
  const items = [
    item(1, 'Ananas', '2026-02-01T10:00:00+02:00'),
    item(2, 'Ziemniaki'),
    item(3, 'Woda', '2026-02-01T09:00:00Z'),
    item(4, 'Jajka'),
    item(5, 'Mleko', '2026-02-01T09:00:00Z'),
    item(6, 'Ser', 'invalid'),
  ];
  const {active, bought} = shoppingGroups(items, [], '');
  expect(active.map(i => i.id)).toEqual([4, 2]);
  expect(bought.map(i => i.id)).toEqual([5, 3, 1, 6]);
  expect(items.map(i => i.id)).toEqual([1, 2, 3, 4, 5, 6]);
});

it('searches both groups by their displayed name including older purchases', () => {
  const {active, bought} = shoppingGroups(
    [
      item(1, 'Mleko'),
      {...item(2, '', '2026-01-03 14:15:16'), storageId: 's'},
      item(3, 'Jabłka', '2026-02-01T10:00:00Z'),
    ],
    [
      {
        id: 's',
        name: 'Mleko sojowe',
        unit: 'ml',
        step: 100,
        pantryId: 'home',
        itemNumber: 0,
        minValue: 0,
      },
    ],
    ' MLEKO ',
  );
  expect(active.map(i => i.id)).toEqual([1]);
  expect(bought.map(i => i.id)).toEqual([2]);
  expect(bought[0].boughtTime).toBe(new Date(2026, 0, 3, 14, 15, 16).getTime());
});

it('ages a purchase without another socket update and tolerates clock skew', () => {
  const time = new Date(2025, 0, 1, 11).getTime();
  expect(purchaseAge(time, time - 1000)).toBe('przed chwilą');
  expect(purchaseAge(time, time + 59999)).toBe('przed chwilą');
  expect(purchaseAge(time, time + 60000)).toBe('1 min temu');
  expect(purchaseAge(time, time + 3600000)).toBe('1 godz. temu');
  expect(purchaseAge(time, new Date(2026, 0, 1).getTime())).toContain('2025');
  expect(purchaseAge(0, time)).toBe('Brak daty');
});
