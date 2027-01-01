import AsyncStorage from '@react-native-async-storage/async-storage';
import {requireOptionalNativeModule} from 'expo-modules-core';
import {useSyncExternalStore} from 'react';
import {Platform} from 'react-native';

import type {AuthSlice} from '@/types';

export type NotificationStatus = {
  supported: boolean;
  enabled: boolean;
  hasNotificationAccess: boolean;
  connected: boolean;
};

export type NotificationConfiguration = {
  enabled: boolean;
  sourceMode: 'ALLOWLIST' | 'ALL_EXCEPT_EXCLUDED';
  allowedSources: string[];
  excludedSources: string[];
};

export type ExpenseSuggestion = {
  id: string;
  amount: string;
  currency: string;
  merchant: string | null;
  transactionDate: string | null;
  detectedAt: string;
  sourcePackage: string;
  transactionType: string;
  confidence: number;
  status: 'PENDING' | 'ACKNOWLEDGED' | 'DISMISSED';
};

type ExpenseNotificationsModule = {
  getStatus(): Promise<NotificationStatus>;
  getConfiguration(): Promise<NotificationConfiguration>;
  updateConfiguration(
    configuration: NotificationConfiguration,
  ): Promise<unknown>;
  getPendingSuggestions(): Promise<ExpenseSuggestion[]>;
  acknowledgeSuggestion(id: string): Promise<unknown>;
  dismissSuggestion(id: string): Promise<unknown>;
  deleteSuggestion(id: string): Promise<unknown>;
  clearSuggestions(): Promise<unknown>;
  openNotificationAccessSettings(): Promise<unknown>;
};

const native =
  Platform.OS === 'android'
    ? requireOptionalNativeModule<ExpenseNotificationsModule>(
        'ExpenseNotifications',
      )
    : null;

export const hasExpenseNotificationsModule = native !== null;

// Ownership metadata only. Never store notification contents in AsyncStorage.
const ownerKey = 'expense-notifications-owner-v1';
type Scope = {generation: number};
let scope: Scope | null = null;
let generation = 0;
let desiredOwner: string | null | undefined;
let reconciling = false;
let reconciled = false;
let serial: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

function publish(next: Scope | null) {
  scope = next;
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useExpenseNotificationScope() {
  return useSyncExternalStore(
    subscribe,
    () => scope,
    () => null,
  );
}

function serialized<T>(work: () => Promise<T>): Promise<T> {
  const result = serial.then(work);
  serial = result.catch(() => undefined);
  return result;
}

export function notificationOwner(auth: AuthSlice): string | null {
  const ownerId = String(auth.id ?? '');
  return auth.token && ownerId
    ? JSON.stringify([ownerId, auth.houses?.[0] ?? null])
    : null;
}

export function reconcileExpenseNotificationOwner(
  owner: string | null,
  retry = false,
) {
  if (
    !native ||
    (retry && owner !== desiredOwner) ||
    (owner === desiredOwner && (!retry || reconciling || reconciled))
  ) {
    return Promise.resolve();
  }
  const module = native;
  const initial = desiredOwner === undefined;
  desiredOwner = owner;
  reconciling = true;
  reconciled = false;
  const ticket = {generation: ++generation};
  publish(null);
  return serialized(async () => {
    try {
      const status = await module.getStatus().catch(() => undefined);
      if (status?.supported === false) {
        if (ticket.generation === generation) {
          reconciled = true;
          if (owner) publish(ticket);
        }
        return;
      }
      const existing =
        initial && owner
          ? await AsyncStorage.getItem(ownerKey).catch(() => null)
          : null;
      if (!owner || !initial || existing !== owner) {
        try {
          await AsyncStorage.removeItem(ownerKey);
        } finally {
          try {
            await module.updateConfiguration({
              enabled: false,
              sourceMode: 'ALLOWLIST',
              allowedSources: [],
              excludedSources: [],
            });
          } finally {
            await module.clearSuggestions();
          }
        }
        if (owner && ticket.generation === generation) {
          await AsyncStorage.setItem(ownerKey, owner);
        }
      }
      if (ticket.generation === generation) {
        reconciled = true;
        if (owner) publish(ticket);
      }
    } finally {
      if (ticket.generation === generation) reconciling = false;
    }
  });
}

export function withExpenseNotifications<T>(
  ticket: Scope,
  work: (module: ExpenseNotificationsModule) => Promise<T>,
): Promise<T> {
  return serialized(async () => {
    if (!native || scope !== ticket)
      throw new Error('Notification scope unavailable');
    const result = await work(native);
    if (scope !== ticket) throw new Error('Notification scope changed');
    return result;
  });
}

export const isCurrentExpenseNotificationScope = (ticket: Scope) =>
  scope === ticket;

// Redux Persist catches storage write failures internally. A resolved flush is
// not enough to discard the native suggestion: verify the durable receipt.
export async function hasPersistedExpenseProposal(
  proposalId: string,
): Promise<boolean> {
  const snapshot = await AsyncStorage.getItem('persist:squirrel');
  if (!snapshot) return false;
  const {sync} = JSON.parse(snapshot);
  if (typeof sync !== 'string') return false;
  const {confirmedExpenseProposals} = JSON.parse(sync);
  return confirmedExpenseProposals?.[proposalId.toLowerCase()] === true;
}

// Keep bare decimal strings through review. No exponents, signs, separators,
// partial parses, rounding, or sub-grosz precision. Bound before numeric conversion.
export function isBarePlnAmount(value: string): boolean {
  return (
    typeof value === 'string' &&
    /^(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,2})?(?![\s\S])/.test(value) &&
    /[1-9]/.test(value)
  );
}

export const canReviewAsPln = (suggestion: ExpenseSuggestion) =>
  suggestion.status === 'PENDING' &&
  suggestion.currency === 'PLN' &&
  isBarePlnAmount(suggestion.amount);
