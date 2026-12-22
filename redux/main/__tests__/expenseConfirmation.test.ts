/** @jest-environment node */

import type {ExpensePayload, SyncOperation} from '@/types';
import {signIn} from '../../auth/thunks';
import {appendChatMessage} from '../../chat/chatSlice';
import {fetchIni, genericSync} from '../syncThunks';
import {addNewExpense} from '../transactionThunks';

const mockDisk = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: async (key: string) => mockDisk.get(key) ?? null,
  setItem: async (key: string, value: string) => mockDisk.set(key, value),
}));
jest.mock('@/constants/theme', () => ({
  SYNC_CONFIG: {MAX_RETRIES: 3, RETRY_DELAY: 1000},
}));
jest.mock('@/utils/crashlytics', () => ({
  log: jest.fn(),
  logError: jest.fn(),
  setAttribute: jest.fn(),
}));

const proposalId = 'c0d69700-f14d-4c12-8d37-2c2abb38106b';
const alternativeId = '9ba127a1-74af-4596-82cc-b67ed0342397';
const payload: ExpensePayload = {
  date: '2026-03-05',
  description: 'Lunch',
  price: 12.5,
  tags: ['meal'],
};
// Proposed seam: only explicit save attaches the selected suggestion's UUID.
const confirmed = {...payload, proposalId};
const saved = {...payload, id: 700, ownerId: 42, houseId: 'house-a'};
const reply = (data: unknown) =>
  new Response(JSON.stringify({d: data, err: null}), {status: 200});

const persistors: (typeof import('../../store'))['persistor'][] = [];
async function openStore() {
  let module!: typeof import('../../store');
  jest.isolateModules(() => {
    module = jest.requireActual('../../store');
  });
  const {persistor, store} = module;
  persistors.push(persistor);
  if (!persistor.getState().bootstrapped) {
    await new Promise<void>(resolve => {
      const unsubscribe = persistor.subscribe(() => {
        if (!persistor.getState().bootstrapped) return;
        unsubscribe();
        resolve();
      });
    });
  }
  if (!store.getState().auth.token) {
    store.dispatch(
      signIn.fulfilled(
        {token: 'session', id: 42, name: 'Owner', houses: ['house-a']},
        'login',
        {email: '', password: ''},
      ),
    );
  }
  return module;
}

const syncArgs = (op: SyncOperation) => ({
  path: op.path.slice(1),
  method: op.method,
  data: op.data,
  cb: op.cb,
  frontendId: op.frontendId,
  operationId: op.id,
});

beforeEach(() => {
  mockDisk.clear();
  jest.useFakeTimers();
});

afterEach(() => {
  for (const persistor of persistors.splice(0)) persistor.pause();
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('receiving an expense suggestion does not add a draft, queue a POST, or send one', async () => {
  const fetch = jest.spyOn(globalThis, 'fetch');
  const {store} = await openStore();
  const message = {
    role: 'assistant' as const,
    text: 'Review these suggestions',
    expenseSuggestions: [
      {id: proposalId, expense: payload},
      {id: alternativeId, expense: payload},
    ],
  };
  store.dispatch(appendChatMessage(message));
  expect(store.getState().chat).toEqual([expect.objectContaining(message)]);
  expect(store.getState().main.expenses).toEqual([]);
  expect(store.getState().sync.pendingOperations).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});

it('derives stable distinct draft and queue identities from the selected UUID, not from expense contents', async () => {
  const first = (await openStore()).store;
  const second = (await openStore()).store;
  await first.dispatch(addNewExpense(confirmed)).unwrap();
  await second.dispatch(addNewExpense(confirmed)).unwrap();
  const originalDraft = first.getState().main.expenses[0];
  const originalOp = first.getState().sync.pendingOperations[0];
  expect(second.getState().main.expenses[0].id).toBe(originalDraft.id);
  expect(second.getState().sync.pendingOperations[0].id).toBe(originalOp.id);
  expect(originalOp.frontendId).toBe(originalDraft.id);

  const alternative = {...payload, proposalId: alternativeId};
  await first.dispatch(addNewExpense(alternative)).unwrap();
  expect(first.getState().main.expenses[1].id).not.toBe(originalDraft.id);
  expect(first.getState().sync.pendingOperations[1].id).not.toBe(originalOp.id);
});

it('a second save while the proposal POST is in flight leaves one draft and queue entry', async () => {
  const {store} = await openStore();
  let respond!: (response: Response) => void;
  const response = new Promise<Response>(resolve => {
    respond = resolve;
  });
  const fetch = jest.spyOn(globalThis, 'fetch').mockReturnValueOnce(response);
  await store.dispatch(addNewExpense(confirmed)).unwrap();
  const [op] = store.getState().sync.pendingOperations;
  const syncing = store.dispatch(genericSync(syncArgs(op))).unwrap();
  try {
    expect(store.getState().sync.pendingOperations[0].status).toBe(
      'processing',
    );
    await store.dispatch(addNewExpense(confirmed)).unwrap();
    expect(store.getState().main.expenses).toHaveLength(1);
    expect(store.getState().sync.pendingOperations).toHaveLength(1);
    expect(store.getState().sync.pendingOperations[0].id).toBe(op.id);
  } finally {
    respond(reply(saved));
    await syncing;
  }
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(
    new Headers(fetch.mock.calls[0][1]?.headers).get('Idempotency-Key'),
  ).toBe(proposalId);
  expect(store.getState().main.expenses.map(({id}) => id)).toEqual([saved.id]);
  expect(store.getState().sync.pendingOperations).toEqual([]);
});

it('after a lost POST reply, restores the draft and retries the same UUID and body before fetching ini', async () => {
  const fetch = jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValueOnce(new Error('Connection lost after send'))
    .mockImplementationOnce(async () => reply(saved))
    .mockImplementationOnce(async () =>
      reply({expenses: [saved], income: [], categories: {}}),
    );
  const {store, persistor} = await openStore();
  await store.dispatch(addNewExpense(confirmed)).unwrap();
  const [op] = store.getState().sync.pendingOperations;
  await store.dispatch(genericSync(syncArgs(op)));
  expect(store.getState().sync.pendingOperations).toHaveLength(1);
  const [draft] = store.getState().main.expenses;
  await persistor.flush();
  persistor.pause();

  const {store: reopened} = await openStore();
  expect(reopened.getState().main.expenses).toEqual([draft]);
  expect(reopened.getState().sync.pendingOperations.map(({id}) => id)).toEqual([
    op.id,
  ]);
  await reopened.dispatch(fetchIni()).unwrap();
  expect(
    fetch.mock.calls.map(([url]) =>
      new URL(String(url)).pathname.split('/').at(-1),
    ),
  ).toEqual(['expenses', 'expenses', 'ini']);
  for (const [, request] of fetch.mock.calls.slice(0, 2)) {
    expect(request?.method).toBe('POST');
    expect(new Headers(request?.headers).get('Idempotency-Key')).toBe(
      proposalId,
    );
    expect(JSON.parse(String(request?.body))).toEqual(payload);
  }
  expect(reopened.getState().sync.pendingOperations).toEqual([]);
  expect(reopened.getState().main.expenses.map(({id}) => id)).toEqual([
    saved.id,
  ]);
});

it('ordinary saves with identical expense contents remain independent and keyless', async () => {
  const fetch = jest
    .spyOn(globalThis, 'fetch')
    .mockImplementationOnce(async () => reply(saved))
    .mockImplementationOnce(async () => reply({...saved, id: 701}));
  const {store} = await openStore();
  await store.dispatch(addNewExpense(payload)).unwrap();
  await store.dispatch(addNewExpense(payload)).unwrap();
  const operations = store.getState().sync.pendingOperations;
  expect(operations).toHaveLength(2);
  expect(operations[0].id).not.toBe(operations[1].id);
  expect(operations[0].frontendId).not.toBe(operations[1].frontendId);
  for (const op of operations)
    await store.dispatch(genericSync(syncArgs(op))).unwrap();
  expect(fetch).toHaveBeenCalledTimes(2);
  for (const [, request] of fetch.mock.calls) {
    expect(new Headers(request?.headers).has('Idempotency-Key')).toBe(false);
    expect(JSON.parse(String(request?.body))).toEqual(payload);
  }
  expect(store.getState().main.expenses.map(({id}) => id)).toEqual([700, 701]);
});
