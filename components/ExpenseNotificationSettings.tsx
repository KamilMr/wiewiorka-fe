import {useCallback, useRef, useState} from 'react';
import {Alert, AppState, StyleSheet, View} from 'react-native';
import {router, useFocusEffect} from 'expo-router';
import {Button, RadioButton, Text, TextInput} from 'react-native-paper';

import WarmCard from '@/components/warm/WarmCard';
import {
  canReviewAsPln,
  hasExpenseNotificationsModule,
  useExpenseNotificationScope,
  withExpenseNotifications,
  type ExpenseSuggestion,
  type NotificationConfiguration,
  type NotificationStatus,
} from '@/utils/expenseNotifications';

type Scope = NonNullable<ReturnType<typeof useExpenseNotificationScope>>;
type Snapshot = {
  status: NotificationStatus;
  config: NotificationConfiguration;
  pending: ExpenseSuggestion[];
};

const packages = (value: string) => [
  ...new Set(value.split(/[\s,]+/).filter(Boolean)),
];
const packageName = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*$/;

export default function ExpenseNotificationSettings() {
  const scope = useExpenseNotificationScope();
  if (!hasExpenseNotificationsModule) return null;
  return scope ? (
    <NotificationPanel key={scope.generation} scope={scope} />
  ) : (
    <WarmCard>
      <Text>Propozycje z powiadomień są niedostępne dla tej sesji.</Text>
    </WarmCard>
  );
}

function NotificationPanel({scope}: {scope: Scope}) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [sourceMode, setSourceMode] =
    useState<NotificationConfiguration['sourceMode']>();
  const [allowed, setAllowed] = useState<string>();
  const [excluded, setExcluded] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const actionInFlight = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const next = await withExpenseNotifications(scope, async module => {
        const status = await module.getStatus();
        if (!status.supported) return undefined;
        return {
          status,
          config: await module.getConfiguration(),
          pending: (await module.getPendingSuggestions()).filter(
            item => item.status === 'PENDING',
          ),
        };
      });
      setSnapshot(next);
      if (!next) setError('Wykrywanie nie jest obsługiwane na tym urządzeniu.');
    } catch {
      setSnapshot(undefined);
      setError('Nie można odczytać ustawień ani propozycji.');
    }
  }, [scope]);

  useFocusEffect(
    useCallback(() => {
      setError('');
      void refresh();
      const foreground = AppState.addEventListener('change', state => {
        if (state === 'active') {
          setError('');
          void refresh();
        }
      });
      return () => foreground.remove();
    }, [refresh]),
  );

  type Work = Parameters<typeof withExpenseNotifications>[1];
  const run = async (work: Work, resetDraft = false) => {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await withExpenseNotifications(scope, work);
      if (resetDraft) {
        setSourceMode(undefined);
        setAllowed(undefined);
        setExcluded(undefined);
      }
    } catch {
      setError('Nie udało się wykonać operacji. Spróbuj ponownie.');
    } finally {
      await refresh();
      actionInFlight.current = false;
      setBusy(false);
    }
  };

  const save = (enabled: boolean) => {
    if (!snapshot) return;
    const allowedSources = packages(
      allowed ?? snapshot.config.allowedSources.join('\n'),
    );
    const excludedSources = packages(
      excluded ?? snapshot.config.excludedSources.join('\n'),
    );
    if (
      allowedSources.length > 10_000 ||
      excludedSources.length > 10_000 ||
      [...allowedSources, ...excludedSources].some(
        item => item.length > 255 || !packageName.test(item),
      )
    ) {
      setError('Wpisz poprawne identyfikatory pakietów, np. com.example.bank.');
      return;
    }
    void run(
      module =>
        module.updateConfiguration({
          enabled,
          sourceMode: sourceMode ?? snapshot.config.sourceMode,
          allowedSources,
          excludedSources,
        }),
      true,
    );
  };

  return (
    <View style={styles.section}>
      <WarmCard style={styles.card}>
        <Text variant="titleLarge" accessibilityRole="header">
          Wydatki z powiadomień
        </Text>
        <Text variant="titleMedium">Prywatność i dostęp</Text>
        <Text>
          Android udziela Wiewiórce dostępu do powiadomień wszystkich aplikacji,
          także tych zawierających dane osobiste i finansowe. Po włączeniu
          funkcji aplikacja sprawdza powiadomienia z wybranych źródeł na tym
          urządzeniu, również w tle, aby rozpoznać wydatki.
        </Text>
        <Text>
          Treść powiadomień nie jest zapisywana ani wysyłana. Na urządzeniu
          pozostają propozycje, np. kwota, waluta, sprzedawca, daty i źródło.
          Nic nie jest księgowane automatycznie. Dopiero ręcznie zapisany
          wydatek jest synchronizowany tak jak inne wydatki.
        </Text>
        <Text>
          Włączenie jest dobrowolne. Możesz wyłączyć wykrywanie tutaj, cofnąć
          dostęp w ustawieniach Androida i usunąć zapisane propozycje poniżej.
        </Text>
        {error ? <Text accessibilityLiveRegion="polite">{error}</Text> : null}
        {!snapshot ? (
          <Button
            disabled={busy}
            onPress={() => {
              setError('');
              void refresh();
            }}
          >
            Odśwież
          </Button>
        ) : (
          <>
            <Text>
              Wykrywanie: {snapshot.config.enabled ? 'włączone' : 'wyłączone'} ·
              Dostęp Androida:{' '}
              {snapshot.status.hasNotificationAccess ? 'przyznany' : 'brak'}
              {snapshot.config.enabled &&
              snapshot.status.hasNotificationAccess &&
              !snapshot.status.connected
                ? ' · Oczekiwanie na połączenie'
                : ''}
            </Text>
            <RadioButton.Group
              value={sourceMode ?? snapshot.config.sourceMode}
              onValueChange={value => {
                if (value === 'ALLOWLIST' || value === 'ALL_EXCEPT_EXCLUDED')
                  setSourceMode(value);
              }}
            >
              <RadioButton.Item
                disabled={busy}
                value="ALLOWLIST"
                label="Tylko dozwolone aplikacje"
              />
              <RadioButton.Item
                disabled={busy}
                value="ALL_EXCEPT_EXCLUDED"
                label="Wszystkie poza wykluczonymi"
              />
            </RadioButton.Group>
            <Text>
              Wpisz identyfikatory pakietów oddzielone spacjami lub nowymi
              wierszami. Wykluczenia mają pierwszeństwo. Pusta lista dozwolonych
              źródeł nie wykrywa niczego w trybie „Tylko dozwolone aplikacje”.
            </Text>
            <TextInput
              label="Dozwolone pakiety"
              multiline
              autoCapitalize="none"
              autoCorrect={false}
              editable={!busy}
              value={allowed ?? snapshot.config.allowedSources.join('\n')}
              onChangeText={setAllowed}
            />
            <TextInput
              label="Wykluczone pakiety"
              multiline
              autoCapitalize="none"
              autoCorrect={false}
              editable={!busy}
              value={excluded ?? snapshot.config.excludedSources.join('\n')}
              onChangeText={setExcluded}
            />
            <Button
              disabled={busy}
              onPress={() => save(snapshot.config.enabled)}
            >
              Zapisz źródła
            </Button>
            {snapshot.config.enabled ? (
              <>
                <Button
                  mode="outlined"
                  disabled={busy}
                  onPress={() =>
                    void run(module =>
                      module.updateConfiguration({
                        ...snapshot.config,
                        enabled: false,
                      }),
                    )
                  }
                >
                  Wyłącz wykrywanie
                </Button>
                <Button
                  disabled={busy}
                  onPress={() =>
                    void run(module => module.openNotificationAccessSettings())
                  }
                >
                  Ustawienia dostępu Androida
                </Button>
              </>
            ) : (
              <Button
                mode="contained"
                disabled={busy}
                onPress={() => save(true)}
              >
                Zgadzam się i włączam wykrywanie
              </Button>
            )}
          </>
        )}
      </WarmCard>
      {snapshot && (
        <WarmCard style={styles.card}>
          <Text variant="titleMedium" accessibilityRole="header">
            Propozycje do sprawdzenia
          </Text>
          {snapshot.pending.length === 0 && (
            <Text>Brak oczekujących propozycji.</Text>
          )}
          {snapshot.pending.map(item => (
            <View key={item.id} style={styles.suggestion}>
              <Text variant="titleMedium">
                {item.amount} {item.currency}
              </Text>
              {item.merchant ? <Text>{item.merchant}</Text> : null}
              <Text>{item.sourcePackage}</Text>
              <Text>
                {item.transactionDate ? 'Data transakcji: ' : 'Wykryto: '}
                {new Date(
                  item.transactionDate ?? item.detectedAt,
                ).toLocaleString('pl-PL')}
              </Text>
              {!canReviewAsPln(item) && (
                <Text>
                  Tę propozycję można tylko odrzucić lub usunąć. Wydatki
                  przyjmują poprawne kwoty wyłącznie w PLN.
                </Text>
              )}
              <View style={styles.actions}>
                {canReviewAsPln(item) && (
                  <Button
                    disabled={busy}
                    onPress={() =>
                      router.navigate({
                        pathname: '/(tabs)/addnew',
                        params: {proposalId: item.id},
                      })
                    }
                  >
                    Sprawdź
                  </Button>
                )}
                <Button
                  disabled={busy}
                  onPress={() =>
                    void run(module => module.dismissSuggestion(item.id))
                  }
                >
                  Odrzuć
                </Button>
                <Button
                  disabled={busy}
                  onPress={() =>
                    void run(module => module.deleteSuggestion(item.id))
                  }
                >
                  Usuń
                </Button>
              </View>
            </View>
          ))}
          <Button
            disabled={busy}
            onPress={() =>
              Alert.alert(
                'Usunąć wszystkie propozycje?',
                'Usunie oczekujące i wcześniej odrzucone propozycje zapisane na tym urządzeniu.',
                [
                  {text: 'Anuluj', style: 'cancel'},
                  {
                    text: 'Usuń wszystkie',
                    style: 'destructive',
                    onPress: () =>
                      void run(module => module.clearSuggestions()),
                  },
                ],
              )
            }
          >
            Wyczyść wszystkie propozycje
          </Button>
        </WarmCard>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {gap: 12, marginBottom: 24},
  card: {gap: 12},
  suggestion: {gap: 4, paddingVertical: 8},
  actions: {flexDirection: 'row', flexWrap: 'wrap'},
});
