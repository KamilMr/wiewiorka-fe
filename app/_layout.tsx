import {useCallback, useEffect} from 'react';
import {AppState, Image, View} from 'react-native';
import {Stack, type ErrorBoundaryProps} from 'expo-router';
import {StatusBar} from 'expo-status-bar';
import {Provider} from 'react-redux';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {KeyboardProvider} from 'react-native-keyboard-controller';
import {BottomSheetModalProvider} from '@gorhom/bottom-sheet';

import 'react-native-reanimated';
import {useFonts} from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import {PersistGate} from 'redux-persist/integration/react';
import {Provider as PaperProvider} from 'react-native-paper';

import {store, persistor} from '@/redux/store';
import {paperTheme} from '@/constants/theme';
import {warmColors} from '@/constants/warmTheme';
import {SnackBar, Text, Button} from '@/components';
import {appHeaderOptions} from '@/components/navigation/AppHeaderTitle';
import {useSync, useAppSelector, useAppDispatch} from '@/hooks';
import {logError, log, setAttribute} from '@/utils/crashlytics';
import {selectToken} from '@/redux/auth/authSlice';
import {
  connectSocket,
  disconnectSocket,
  broadcastEvents,
  refreshPantry,
} from '@/utils/socket';
import {setPantryStatus} from '@/redux/storage/storageSlice';
import {
  hasExpenseNotificationsModule,
  notificationOwner,
  reconcileExpenseNotificationOwner,
} from '@/utils/expenseNotifications';

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

const LoadingScreen = () => (
  <View
    style={{
      flex: 1,
      backgroundColor: warmColors.background,
      alignItems: 'center',
      justifyContent: 'center',
    }}
  >
    <Image
      source={require('../assets/images/splash.png')}
      resizeMode="contain"
      style={{width: '100%', height: '100%'}}
    />
  </View>
);

const Sync = () => {
  useSync();

  return null;
};

const ExpenseNotificationAccountBoundary = () => {
  useEffect(() => {
    if (!hasExpenseNotificationsModule) return;
    let lastOwner: string | null | undefined;
    const check = (retry = false) => {
      const owner = notificationOwner(store.getState().auth);
      if (!retry && owner === lastOwner) return;
      lastOwner = owner;
      // Do not log errors from the notification bridge. Review stays locked on failure.
      void reconcileExpenseNotificationOwner(owner, retry).catch(
        () => undefined,
      );
    };
    const unsubscribe = store.subscribe(() => check());
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') check(true);
    });
    check();
    return () => {
      unsubscribe();
      foreground.remove();
    };
  }, []);
  return null;
};

const SocketConnector = () => {
  const token = useAppSelector(selectToken);
  const dispatch = useAppDispatch();

  useEffect(() => {
    if (!token) {
      disconnectSocket();
      return;
    }

    const socket = connectSocket(token);

    socket.on('connect', () => refreshPantry(dispatch));
    socket.on('disconnect', () => dispatch(setPantryStatus('offline')));
    socket.on('connect_error', () => dispatch(setPantryStatus('offline')));

    Object.entries(broadcastEvents).forEach(([event, toAction]) => {
      socket.on(event, data => dispatch(toAction(data)));
    });

    return () => {
      disconnectSocket();
    };
  }, [token, dispatch]);

  return null;
};

export const ErrorBoundary = ({error, retry}: ErrorBoundaryProps) => {
  logError(error, 'RootErrorBoundary');

  return (
    <View
      style={{
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: warmColors.background,
      }}
    >
      <Text>Coś poszło nie tak</Text>
      <Button onPress={retry}>Spróbuj ponownie</Button>
    </View>
  );
};

const RootLayout = () => {
  const [loaded] = useFonts({
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
  });

  useEffect(() => {
    log('App started');
    setAttribute('environment', __DEV__ ? 'development' : 'production');
  }, []);

  const handleRootLayout = useCallback(() => {
    SplashScreen.hideAsync();
  }, []);

  if (!loaded) {
    return null;
  }

  return (
    <GestureHandlerRootView
      onLayout={handleRootLayout}
      style={{flex: 1, backgroundColor: warmColors.background}}
    >
      <StatusBar style="dark" backgroundColor={warmColors.background} />
      <Provider store={store}>
        <PersistGate loading={<LoadingScreen />} persistor={persistor}>
          <ExpenseNotificationAccountBoundary />
          <Sync />
          <SocketConnector />
          <PaperProvider theme={paperTheme}>
            <KeyboardProvider>
              <BottomSheetModalProvider>
                <Stack
                  initialRouteName="(tabs)"
                  screenOptions={{
                    contentStyle: {backgroundColor: warmColors.background},
                    headerStyle: {backgroundColor: warmColors.card},
                    headerTintColor: warmColors.foreground,
                    headerTitleStyle: {color: warmColors.foreground},
                  }}
                >
                  <Stack.Screen name="sign-in" options={{headerShown: false}} />
                  <Stack.Screen name="sign-up" options={{headerShown: false}} />
                  <Stack.Screen
                    name="forgot-password"
                    options={{headerShown: false}}
                  />
                  <Stack.Screen name="(tabs)" options={{headerShown: false}} />
                  <Stack.Screen name="chat" options={{headerShown: false}} />
                  <Stack.Screen
                    name="categories"
                    options={{headerShown: false}}
                  />
                  <Stack.Screen name="budget" options={{headerShown: false}} />
                  <Stack.Screen name="debt" options={{headerShown: false}} />
                  <Stack.Screen
                    name="income-summary"
                    options={{headerShown: false}}
                  />
                  <Stack.Screen name="storage" options={{headerShown: false}} />
                  <Stack.Screen name="dev" options={{headerShown: false}} />
                  <Stack.Screen
                    name="changelog"
                    options={{...appHeaderOptions, title: 'Historia Zmian'}}
                  />
                  <Stack.Screen name="+not-found" />
                </Stack>
              </BottomSheetModalProvider>
            </KeyboardProvider>
            <SnackBar />
          </PaperProvider>
        </PersistGate>
      </Provider>
    </GestureHandlerRootView>
  );
};
export default RootLayout;
