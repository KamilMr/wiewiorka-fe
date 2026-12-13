import {Stack} from 'expo-router';
import {
  appHeaderOptions,
  appHeaderStatusOptions,
} from '@/components/navigation/AppHeaderTitle';

// Give direct links the same native Back destination as a tap in the pantry.
export const unstable_settings = {initialRouteName: 'index'};

export default function Layout() {
  return (
    <Stack
      screenOptions={{
        ...appHeaderOptions,
        ...appHeaderStatusOptions,
      }}
    >
      <Stack.Screen name="index" options={{title: 'Spiżarnia'}} />
      <Stack.Screen name="shop-list" options={{title: 'Lista zakupów'}} />
    </Stack>
  );
}
