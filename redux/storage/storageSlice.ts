import {createSlice, createSelector, PayloadAction} from '@reduxjs/toolkit';
import {StorageItem, ShopListItem} from '@/types';
import {RootState} from '../store';

interface StorageState {
  syncStatus: 'offline' | 'loading' | 'ready' | 'error';
  items: StorageItem[];
  shopList: ShopListItem[];
}

const emptyState = (): StorageState => ({
  syncStatus: 'offline',
  items: [],
  shopList: [],
});

export const storageSlice = createSlice({
  name: 'storage',
  initialState: emptyState(),
  reducers: {
    setPantryStatus: (
      state,
      action: PayloadAction<StorageState['syncStatus']>,
    ) => {
      state.syncStatus = action.payload;
    },
    setStorageItems: (state, action: PayloadAction<StorageItem[]>) => {
      state.items = action.payload;
    },
    addStorageItem: (state, action: PayloadAction<StorageItem>) => {
      const idx = state.items.findIndex(i => i.id === action.payload.id);
      if (idx !== -1) Object.assign(state.items[idx], action.payload);
      else state.items.push(action.payload);
    },
    updateStorageItem: (
      state,
      action: PayloadAction<Partial<StorageItem> & {id: string}>,
    ) => {
      const idx = state.items.findIndex(i => i.id === action.payload.id);
      if (idx !== -1) Object.assign(state.items[idx], action.payload);
    },
    removeStorageItem: (state, action: PayloadAction<string>) => {
      state.items = state.items.filter(i => i.id !== action.payload);
    },
    setShopList: (state, action: PayloadAction<ShopListItem[]>) => {
      state.shopList = action.payload;
    },
    addShopListItem: (state, action: PayloadAction<ShopListItem>) => {
      const idx = state.shopList.findIndex(i => i.id === action.payload.id);
      if (idx !== -1) Object.assign(state.shopList[idx], action.payload);
      else state.shopList.push(action.payload);
    },
    updateShopListItem: (
      state,
      action: PayloadAction<Partial<ShopListItem> & {id: number}>,
    ) => {
      const idx = state.shopList.findIndex(i => i.id === action.payload.id);
      if (idx !== -1) Object.assign(state.shopList[idx], action.payload);
    },
    removeShopListItem: (state, action: PayloadAction<number>) => {
      state.shopList = state.shopList.filter(i => i.id !== action.payload);
    },
    resetStorage: () => emptyState(),
  },
});

export const selectStorageItems = createSelector(
  (state: RootState) => state.storage.items,
  items => [...items].sort((a, b) => a.name.localeCompare(b.name)),
);
export const selectShopList = (state: RootState) => state.storage.shopList;

export const {
  setPantryStatus,
  setStorageItems,
  addStorageItem,
  updateStorageItem,
  removeStorageItem,
  setShopList,
  addShopListItem,
  updateShopListItem,
  removeShopListItem,
  resetStorage,
} = storageSlice.actions;

export {emptyState as storageEmptyState};

export default storageSlice.reducer;
