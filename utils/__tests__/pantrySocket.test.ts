/** @jest-environment node */

import {io} from 'socket.io-client';
import {configureStore} from '@reduxjs/toolkit';
import storage from '@/redux/storage/storageSlice';
import {
  broadcastEvents,
  connectSocket,
  disconnectSocket,
  pantryRequest,
  refreshPantry,
} from '../socket';

jest.mock('socket.io-client', () => ({io: jest.fn()}));
jest.mock('@/config/environment', () => ({
  getSocketEndpoint: () => ({origin: 'http://localhost', path: '/socket.io'}),
}));

const emitWithAck = jest.fn();
const timeout = jest.fn(() => ({emitWithAck}));
const client = {
  connected: true,
  connect: jest.fn(),
  disconnect: jest.fn(),
  removeAllListeners: jest.fn(),
  on: jest.fn(),
  timeout,
};
const createStore = () => configureStore({reducer: {storage}});

beforeEach(() => {
  jest.clearAllMocks();
  client.connected = true;
  jest.mocked(io).mockReturnValue(client as unknown as ReturnType<typeof io>);
  connectSocket('session');
});

afterEach(disconnectSocket);

it('does not buffer offline purchases and times out unanswered requests', async () => {
  client.connected = false;
  expect(
    (await pantryRequest('shopList:update', {id: 4, boughtAt: null})).err,
  ).toBe('offline');
  expect(emitWithAck).not.toHaveBeenCalled();
  client.connected = true;
  emitWithAck.mockRejectedValueOnce(new Error('timeout'));
  expect((await pantryRequest('shopList:delete', {id: 4})).err).toBe('timeout');
  expect(timeout).toHaveBeenCalledWith(8000);
});

it('retains the last list on failed refresh, then replaces it on reconnect', async () => {
  const store = createStore();
  const original = {id: 3, pantryId: 'home', itemNumber: 1, boughtAt: null};
  const bought = {...original, boughtAt: '2026-01-01T12:00:00Z'};
  const refresh = () =>
    refreshPantry(store.dispatch as Parameters<typeof refreshPantry>[0]);
  emitWithAck
    .mockResolvedValueOnce({d: []})
    .mockResolvedValueOnce({d: [original]});
  await refresh();
  store.dispatch(broadcastEvents['shopList:updated'](bought));
  emitWithAck
    .mockResolvedValueOnce({d: []})
    .mockRejectedValueOnce(new Error('timeout'));
  await refresh();
  expect(store.getState().storage).toMatchObject({
    syncStatus: 'error',
    shopList: [bought],
  });
  client.connected = false;
  await refresh();
  expect(store.getState().storage.syncStatus).toBe('offline');
  client.connected = true;
  emitWithAck
    .mockResolvedValueOnce({d: []})
    .mockResolvedValueOnce({d: [original]});
  await refresh();
  expect(store.getState().storage).toMatchObject({
    syncStatus: 'ready',
    shopList: [original],
  });
});
