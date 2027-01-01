import {AggregatedData, BudgetMainSlice as MonthlyBudget} from '@/utils/types';

export interface ProfilePhotoUrls {
  avatarUrl: string | null;
  mediumUrl: string | null;
  originalUrl: string | null;
}

export interface ProfilePhotoUploadFile {
  uri: string;
  name: string;
  type: 'image/jpeg' | 'image/png' | 'image/webp';
}

export interface AuthSlice extends ProfilePhotoUrls {
  name: string;
  email: string;
  token: string;
  id: string;
  houses: [string];
}

export type Snackbar = {
  open: boolean;
  type: string;
  msg: string;
  time?: number;
};

export interface Income {
  id: number;
  date: string;
  price: number;
  source: string;
  ownerId: number;
  vat: number;
  houseId: string;
  description: string;
  owner: string;
}

export interface DebtPayment {
  id: string;
  debtId: string;
  amount: number;
  date: string;
  note: string | null;
  createdAt: string;
}

export interface Debt {
  id: string;
  personName: string;
  totalAmount: number;
  description: string | null;
  ownerId: number;
  houseId: string | null;
  createdAt: string;
  updatedAt: string | null;
  payments: DebtPayment[];
}

export interface Expense {
  id: number | string;
  description: string | null;
  date: string;
  price: number;
  categoryId?: number | null;
  category: string;
  image: string;
  houseId: string;
  owner: string;
  ownerId?: number | string;
  tags?: string[];
}

export type ExpensePayload = Pick<Expense, 'date' | 'price'> &
  Partial<Pick<Expense, 'id' | 'description' | 'categoryId' | 'tags'>>;

export type NewExpensePayload = ExpensePayload & {
  frontendId?: string | number;
  /** Present only when the user explicitly confirms a proposal. */
  proposalId?: string;
};

export type IncomePayload = Pick<Income, 'date' | 'price' | 'source' | 'vat'> &
  Partial<Pick<Income, 'id' | 'description'>>;

export interface ExpenseMore {
  categoryName: string;
  isExp: boolean;
}

export type Owner = 'house' | 'user';
export type OwnerId = string | number;

export interface Subcategory {
  id: number;
  name: string;
  color: string;
  groupId: number;
  groupName?: string;
  owner: Owner;
  ownerId: OwnerId;
}

export interface Category {
  subcategories: Subcategory[];
  name: string;
  color: string;
}

export interface MainSlice {
  status: 'idle' | 'fetching';
  expenses: Array<Expense>;
  budgets: Array<MonthlyBudget>;
  incomes: Array<Income>;
  debts: Array<Debt>;
  categories: {[key: number]: Category};
  _aggregated: AggregatedData;
  sources: {[key: string]: string[]};
  exchangeRates: Array<import('./types/nbpTypes').StoredExchangeRate>;
  bidAskExchangeRates?: Array<import('./types/nbpTypes').StoredBidAskExchangeRate>;
  devMode: boolean;
  snackbar: Snackbar;
}

export interface StorageItem {
  id: string;
  pantryId: string;
  name: string;
  itemNumber: number;
  minValue: number;
  step: number;
  unit: string;
}

export interface ShopListItem {
  id: number;
  pantryId: string;
  storageId?: string;
  name?: string;
  itemNumber: number;
  boughtAt: string | null;
}

export interface ExpenseProposalScope {
  ownerId: string;
  houseId: string | null;
}

export interface SyncOperation {
  id: string;
  path: string[];
  method: 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  cb?: string;
  data?: any;
  timestamp: number;
  retryCount: number;
  handler: string;
  frontendId?: string;
  status: 'pending' | 'processing' | 'retrying' | 'failed';
  lastAttempt?: number;
  nextRetryAt?: number;
  expenseProposal?: ExpenseProposalScope & {id: string};
}

export interface SyncLogEntry {
  id: string;
  timestamp: number;
  level: 'info' | 'success' | 'warning' | 'error';
  message: string;
  operationId?: string;
  path?: string[];
  method?: SyncOperation['method'];
  status?: SyncOperation['status'];
  frontendId?: string;
  error?: string;
}

export interface SyncSlice {
  pendingOperations: SyncOperation[];
  isSyncing: boolean;
  lastSyncTimestamp: number | null;
  syncErrors: {[operationId: string]: string};
  syncLogs: SyncLogEntry[];
  shouldReload: boolean;
  /** Local receipts survive queue removal; no expense or account data is retained here. */
  confirmedExpenseProposals?: Record<string, true>;
}
