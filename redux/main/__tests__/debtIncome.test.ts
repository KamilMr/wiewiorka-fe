/** @jest-environment node */

import {configureStore} from '@reduxjs/toolkit';
import type {RootState} from '@/redux/store';
import type {Debt} from '@/types';
import {authenticatedFetch} from '../api';
import {archiveDebtThunk} from '../debtThunks';
import main, {addIncome, setDebts, updateIncome} from '../mainSlice';
import {selectRecords} from '../selectors';

jest.mock('../api', () => ({authenticatedFetch: jest.fn()}));

const setup = () => {
  const store = configureStore({
    reducer: {main, auth: () => ({token: 'test'})},
  });
  const debt: Debt = {
    id: 'one',
    personName: 'Jan',
    totalAmount: 1200,
    payments: [],
    description: null,
    ownerId: 1,
    houseId: null,
    createdAt: '2026-01-01',
    updatedAt: null,
  };
  store.dispatch(setDebts([debt, {...debt, id: 'two'}]));
  return store;
};

it.each([
  {ok: true, body: {d: {id: 'one'}}, archived: true},
  {ok: true, body: {d: {id: 'two'}}, archived: false},
  {ok: false, body: {d: {id: 'one'}}, archived: false},
  {ok: false, body: {err: 'session_not_active'}, archived: false},
  {ok: false, body: {err: 'not_auth'}, archived: false},
  {ok: true, body: {err: 'n/a'}, archived: false},
])(
  'archives only on confirmation and preserves API errors (ok=$ok, body=$body)',
  async ({ok, body, archived}) => {
    const store = setup();
    jest.mocked(authenticatedFetch).mockResolvedValueOnce({
      ok,
      json: async () => body,
    } as Response);

    const request = archiveDebtThunk('one');
    const pending = request(
      store.dispatch,
      () => store.getState() as unknown as RootState,
      undefined,
    );
    expect(store.getState().main.debts).toHaveLength(2);
    const result = await pending;
    expect(authenticatedFetch).toHaveBeenCalledWith(
      'debt/one/archive',
      'test',
      {method: 'PATCH'},
    );
    expect(archiveDebtThunk.fulfilled.match(result)).toBe(archived);
    if (body.err) {
      expect(result).toMatchObject({error: {message: body.err}});
    }
    expect(store.getState().main.debts.map(d => d.id)).toEqual(
      archived ? ['two'] : ['one', 'two'],
    );
  },
);

it('keeps the owner when editing a searchable income description', () => {
  const income = {id: 5, price: 200, date: '2026-01-01', source: 'Praca'};
  const initial = main(undefined, addIncome([{...income, owner: 'Jan'}]));
  const edited = main(
    initial,
    updateIncome({...income, description: 'Premia'}),
  );
  const records = selectRecords({main: edited} as RootState, 20, {
    txt: 'premia',
    categories: [],
  });
  expect(records['01/01/2026'][0]).toMatchObject({
    owner: 'Jan',
    description: 'Premia',
    source: 'Praca',
  });
});
