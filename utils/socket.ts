import type {AppDispatch} from '@/redux/store';
import type {StorageItem, ShopListItem} from '@/types';
import {io, Socket} from 'socket.io-client';
import {getSocketEndpoint} from '@/config/environment';
import {
  setPantryStatus,
  setStorageItems,
  setShopList,
  addStorageItem,
  updateStorageItem,
  removeStorageItem,
  addShopListItem,
  removeShopListItem,
} from '@/redux/storage/storageSlice';

let socket: Socket | null = null;

const connectSocket = (token: string): Socket => {
  if (socket?.connected) return socket;

  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
  }

  const {origin, path} = getSocketEndpoint();
  socket = io(origin, {
    path,
    autoConnect: false,
    auth: {token},
  });

  socket.on('connect_error', err => {
    console.error('Socket.IO connection error:', err.message);
  });

  socket.connect();
  return socket;
};

const disconnectSocket = () => {
  if (!socket) return;
  socket.removeAllListeners();
  socket.disconnect();
  socket = null;
};

const getSocket = (): Socket | null => socket;

type PantryReply<T> = {d: T; err: null} | {d: null; err: string};

interface PantryResponses {
  'storage:getAll': StorageItem[];
  'shopList:getAll': ShopListItem[];
  'shopList:create': ShopListItem;
  'shopList:update': ShopListItem;
  'shopList:delete': {id: number};
  'storage:update': StorageItem;
}

export async function pantryRequest<E extends keyof PantryResponses>(
  event: E,
  payload?: object,
): Promise<PantryReply<PantryResponses[E]>> {
  const client = getSocket();
  // Never queue a check for later replay after another shopper has acted.
  if (!client?.connected) return {d: null, err: 'offline'};
  try {
    const reply = await client
      .timeout(8000)
      .emitWithAck(event, ...(payload ? [payload] : []));
    if (client !== getSocket()) return {d: null, err: 'offline'};
    return reply;
  } catch {
    return {d: null, err: client.connected ? 'timeout' : 'offline'};
  }
}

let refreshId = 0;

export async function refreshPantry(dispatch: AppDispatch) {
  const client = getSocket();
  const id = ++refreshId;
  if (!client?.connected) {
    dispatch(setPantryStatus('offline'));
    return;
  }
  dispatch(setPantryStatus('loading'));
  const current = () =>
    client === getSocket() && client.connected && id === refreshId;
  // Apply each snapshot as it arrives, before subsequent broadcasts for that list.
  const [storage, list] = await Promise.all([
    pantryRequest('storage:getAll').then(({d}) => {
      if (current() && d) dispatch(setStorageItems(d));
      return d;
    }),
    pantryRequest('shopList:getAll').then(({d}) => {
      if (current() && d) dispatch(setShopList(d));
      return d;
    }),
  ]);
  if (current()) dispatch(setPantryStatus(storage && list ? 'ready' : 'error'));
}

const broadcastEvents = {
  'storage:created': (data: any) => addStorageItem(data),
  'storage:updated': (data: any) => updateStorageItem(data),
  'storage:deleted': (data: any) => removeStorageItem(data.id),
  'shopList:created': (data: any) => addShopListItem(data),
  'shopList:updated': (data: ShopListItem) => addShopListItem(data),
  'shopList:deleted': (data: any) => removeShopListItem(data.id),
};

export {connectSocket, disconnectSocket, getSocket, broadcastEvents};
