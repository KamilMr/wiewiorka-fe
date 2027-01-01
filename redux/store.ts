import {configureStore, combineReducers, MiddlewareAPI} from '@reduxjs/toolkit';
import {createMigrate, persistReducer, persistStore} from 'redux-persist';
import AsyncStorage from '@react-native-async-storage/async-storage';

import authReducer, {authEmptyState, dropMe} from './auth/authSlice';
import mainReducer, {
  dropMain,
  mainEmptyState,
  startLoading,
  stopLoading,
} from './main/mainSlice';
import syncReducer, {
  syncEmptyState,
  dropSync,
  matchesExpenseProposalScope,
  queueConfirmedExpense,
} from './sync/syncSlice';
import storageReducer, {resetStorage} from './storage/storageSlice';
import chatReducer from './chat/chatSlice';

const combinedReducer = combineReducers({
  auth: authReducer,
  main: mainReducer,
  sync: syncReducer,
  storage: storageReducer,
  chat: chatReducer,
});

const rootReducer: typeof combinedReducer = (state, action) => {
  if (queueConfirmedExpense.match(action)) {
    const {proposal} = action.payload;
    if (
      !state?.auth ||
      state.sync?.confirmedExpenseProposals?.[proposal.id.toLowerCase()] ||
      !matchesExpenseProposalScope(state.auth, proposal)
    ) {
      return combinedReducer(state, {type: 'sync/ignoredConfirmation'});
    }
  }

  const next = combinedReducer(state, action);
  const result =
    state?.auth && state.auth.token !== next.auth.token
      ? {...next, chat: []}
      : next;

  // An old confirmation cannot be sent or reconciled in a new account/house.
  // Retain its receipt so an ambiguous send cannot be re-confirmed there.
  const stale = (result.sync.pendingOperations || []).filter(
    op =>
      op.expenseProposal &&
      !matchesExpenseProposalScope(result.auth, op.expenseProposal),
  );
  if (!stale.length) return result;

  const ids = new Set(stale.map(op => op.id));
  const drafts = new Set(stale.map(op => op.frontendId));
  const syncErrors = {...result.sync.syncErrors};
  for (const id of ids) delete syncErrors[id];
  return {
    ...result,
    sync: {
      ...result.sync,
      pendingOperations: result.sync.pendingOperations.filter(
        op => !ids.has(op.id),
      ),
      syncErrors,
    },
    main: {
      ...result.main,
      expenses: result.main.expenses.filter(
        expense => !drafts.has(String(expense.id)),
      ),
    },
  };
};

const authMiddleware =
  (store: MiddlewareAPI) => (next: any) => async (action: any) => {
    if (['session_not_active', 'not_auth'].includes(action.error?.message)) {
      store.dispatch(dropMe());
      store.dispatch(dropMain());
      store.dispatch(dropSync());
      store.dispatch(resetStorage());
    }
    return next(action);
  };

const setLoadingStatusMiddleware =
  (store: MiddlewareAPI) => (next: any) => async (action: any) => {
    if (action.type.endsWith('/pending')) {
      store.dispatch(startLoading(''));
    } else if (
      action.type.endsWith('/fulfilled') ||
      action.type.endsWith('/rejected')
    ) {
      store.dispatch(stopLoading(''));
    }
    return next(action);
  };

const migrations = {
  4: (state: any) => {
    return {
      ...state,
      auth: authEmptyState(),
      main: mainEmptyState(),
    };
  },
  5: (state: any) => {
    return {
      ...state,
      auth: authEmptyState(),
      main: mainEmptyState(),
      sync: syncEmptyState(),
    };
  },
  6: (state: any) => {
    return {
      ...state,
      main: {
        ...state.main,
        debts: [],
      },
    };
  },
  7: (state: any) => {
    return {
      ...state,
      sync: {
        ...syncEmptyState(),
        ...state.sync,
        syncLogs: state.sync?.syncLogs ?? [],
      },
    };
  },
  8: (state: any) => {
    return {
      ...state,
      auth: {
        ...authEmptyState(),
        ...state.auth,
      },
    };
  },
};

const persistConfig = {
  key: 'squirrel',
  version: 8,
  storage: AsyncStorage,
  whitelist: ['auth', 'main', 'sync', 'chat'],
  migrate: createMigrate(migrations, {debug: false}),
};

const persistedReducer = persistReducer(persistConfig, rootReducer);

const store = configureStore({
  reducer: persistedReducer,
  middleware: getDefaultMiddleware =>
    getDefaultMiddleware({
      serializableCheck: false,
      immutableCheck: false,
      // serializableCheck: {
      //   ignoredActions: [FLUSH, REHYDRATE, PAUSE, PERSIST, PURGE, REGISTER],
      // },
    }).concat([authMiddleware, setLoadingStatusMiddleware]),
});

const persistor = persistStore(store);

export {store, persistor};
// Get the type of our store variable
export type AppStore = typeof store;
// Infer the `RootState` and `AppDispatch` types from the store itself
export type RootState = ReturnType<typeof rootReducer>;
// Inferred type: {posts: PostsState, comments: CommentsState, users: UsersState}
export type AppDispatch = typeof store.dispatch;
