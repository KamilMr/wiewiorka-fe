import {useCallback, useEffect, useMemo, useRef, useState} from 'react';

import _ from 'lodash';
import {
  router,
  useFocusEffect,
  useLocalSearchParams,
  useNavigation,
} from 'expo-router';
import {View, StyleSheet, Alert} from 'react-native';
import {IconButton, Text} from 'react-native-paper';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';

import {ButtonWithStatus, DatePicker, TextInput} from '@/components';
import {CurrencyPriceInput} from '@/components';
import {SplitExpenseEditor} from '@/components/addnew/SplitExpenseEditor';
import {TransactionCategoryField} from '@/components/addnew/TransactionCategoryField';
import {TransactionTypeControls} from '@/components/addnew/TransactionTypeControls';
import {sizes} from '@/constants/theme';
import {warmColors} from '@/constants/warmTheme';
import {
  addNewExpense,
  deleteExpenseLocal,
  deleteIncome,
  updateExpense,
  addNewIncome,
  updateIncome,
  fetchExchangeRate,
  fetchBidAskExchangeRate,
} from '@/redux/main/thunks';
import {useAppDispatch, useAppSelector} from '@/hooks';
import {
  selectCategoriesByUsage,
  selectExpense,
  selectIncome,
  selectSources,
  selectLatestExchangeRate,
  selectLatestBidAskExchangeRate,
} from '@/redux/main/selectors';
import {RateType} from '@/types/nbpTypes';
import {persistor} from '@/redux/store';
import {
  canReviewAsPln,
  hasPersistedExpenseProposal,
  isBarePlnAmount,
  isCurrentExpenseNotificationScope,
  useExpenseNotificationScope,
  withExpenseNotifications,
} from '@/utils/expenseNotifications';
import {
  createExpensePayload,
  createIncomePayload,
  createSplitExpensePayloads,
  initFormState,
  initSplitItem,
  initializeSplitItems,
  validateAddNewForm,
} from '@/utils/addNewFormUtils';

export default function AddNew() {
  const expenseCategories = useAppSelector(selectCategoriesByUsage);
  const activeHouse = useAppSelector(state => state.auth.houses?.[0]);
  const incomeCategories = useAppSelector(selectSources) || [];
  const eurRate = useAppSelector(selectLatestExchangeRate('EUR'));
  const eurBidAskRate = useAppSelector(selectLatestBidAskExchangeRate('EUR'));
  const {
    id = '',
    proposalId,
    type: incomingType = '',
    returnTo = '',
    returnDates = '',
    returnCategory = '',
    returnHolidayTag = '',
    returnDateStart = '',
    returnDateEnd = '',
  } = useLocalSearchParams<{
    id?: string;
    proposalId?: string;
    type?: string;
    returnTo?: string;
    returnDates?: string;
    returnCategory?: string;
    returnHolidayTag?: string;
    returnDateStart?: string;
    returnDateEnd?: string;
  }>();
  const dispatch = useAppDispatch();
  const navigation = useNavigation();
  const isProposal = proposalId !== undefined;
  const proposalScope = useExpenseNotificationScope();
  const [loadedProposal, setLoadedProposal] = useState<{
    id: string;
    scope: NonNullable<typeof proposalScope>;
    dateEstimated: boolean;
    merchant: string | null;
  }>();
  const [proposalError, setProposalError] = useState('');
  const [savingProposal, setSavingProposal] = useState(false);
  const [queuedProposal, setQueuedProposal] = useState(false);
  const proposalSaveInFlight = useRef(false);
  const proposalFocus = useRef<object | null>(null);
  const proposalReady =
    loadedProposal !== undefined &&
    loadedProposal.id === proposalId &&
    loadedProposal.scope === proposalScope;

  const [type, setType] = useState<string>('expense');
  const [newCustomIncome, setNewCustomIncome] = useState<string | null>(null);
  const [isSplit, setIsSplit] = useState<boolean>(false);
  const [splitItems, setSplitItems] = useState<
    Array<{price: string; category: string; description: string}>
  >([initSplitItem(), initSplitItem()]);
  const [hasVacationTag, setHasVacationTag] = useState<boolean>(false);

  // Manual exchange rates state (when user edits)
  const [manualExchangeRates, setManualExchangeRates] = useState<Record<
    string,
    number
  > | null>(null);

  // Rate type selection state
  const [rateType, setRateType] = useState<RateType>('bid');

  // Calculate exchange rates - prioritize manual edits over NBP data
  const exchangeRates = useMemo(() => {
    // If user has manually edited rates, use those
    if (manualExchangeRates) {
      return manualExchangeRates;
    }

    // Otherwise use NBP data or fallback
    const rates: Record<string, number> = {
      PLN_EUR: 0.23, // fallback
      EUR_PLN: 4.35, // fallback
    };

    // Add mid rates from table A
    if (eurRate?.rate) {
      rates.EUR_PLN = eurRate.rate;
      rates.PLN_EUR = 1 / eurRate.rate;
    }

    // Add bid/ask rates from table C if available
    if (eurBidAskRate) {
      // For EUR to PLN: use ask rate (bank sells EUR)
      rates.EUR_PLN_ask = eurBidAskRate.askRate;
      rates.PLN_EUR_ask = 1 / eurBidAskRate.bidRate;

      // For EUR to PLN: use bid rate (bank buys EUR)
      rates.EUR_PLN_bid = eurBidAskRate.bidRate;
      rates.PLN_EUR_bid = 1 / eurBidAskRate.askRate;
    }

    return rates;
  }, [eurRate, eurBidAskRate, manualExchangeRates]);

  // Currency data for CurrencyPriceInput
  const currencies = [
    {code: 'PLN', symbol: 'zł', name: 'Polski Złoty'},
    {code: 'EUR', symbol: '€', name: 'Euro'},
  ];

  const focusRef = useRef<any>(null);
  const dirty = useRef({});
  const dirtyTag = useRef<boolean>(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const isPasRecord = id !== '' && !isNaN(Number(id));

  // logic when editing an existing record
  const record = useAppSelector(state =>
    incomingType === 'expense'
      ? selectExpense(+id)(state)
      : selectIncome(+id)(state),
  );
  const [form, setForm] = useState(
    initFormState(new Date(), expenseCategories),
  );

  const isDataTheSame = () => {
    const formSame = _.isEqual(dirty.current, form);
    const tagSame = hasVacationTag === dirtyTag.current;
    return formSame && tagSame;
  };

  const cleanState = () => {
    setForm(initFormState(new Date(), expenseCategories));
    dirty.current = {};
    dirtyTag.current = false;
    setNewCustomIncome(null);
    setType('expense');
    setIsSplit(false);
    setSplitItems([initSplitItem(), initSplitItem()]);
    setManualExchangeRates(null); // Reset to NBP rates
    setRateType('bid'); // Reset to buying rate
    setHasVacationTag(false);
  };

  // test
  useFocusEffect(
    useCallback(() => {
      // set focus
      if (isProposal) return;
      if (focusRef.current) {
        setTimeout(() => {
          if (!focusRef.current) return;
          focusRef.current.focus();
        }, 200);
      }

      // Fetch EUR exchange rate (with built-in daily caching)
      dispatch(fetchExchangeRate({currencyCode: 'EUR'}));
      // Fetch EUR bid/ask rates for more precise conversion
      dispatch(fetchBidAskExchangeRate({currencyCode: 'EUR'}));

      return () => {
        if (focusRef.current) {
          focusRef.current.blur();
        }
      };
    }, [isProposal]),
  );

  useEffect(() => {
    if (
      !isProposal &&
      incomingType &&
      typeof incomingType === 'string' &&
      incomingType !== 'undefined'
    ) {
      setType(incomingType);
    }
  }, [incomingType, isProposal]);

  useFocusEffect(
    useCallback(() => {
      if (!isProposal) return;
      setLoadedProposal(undefined);
      setProposalError('');
      setQueuedProposal(false);
      if (!proposalScope || typeof proposalId !== 'string' || !proposalId)
        return;
      const focus = {};
      proposalFocus.current = focus;
      void withExpenseNotifications(proposalScope, async module =>
        (await module.getPendingSuggestions()).find(
          item => item.id === proposalId,
        ),
      )
        .then(item => {
          if (proposalFocus.current !== focus) return;
          if (!item || !canReviewAsPln(item)) {
            setProposalError(
              'Ta propozycja nie jest już dostępna lub nie ma poprawnej kwoty w PLN.',
            );
            return;
          }
          const date = new Date(item.transactionDate ?? item.detectedAt);
          if (!Number.isFinite(date.getTime())) {
            setProposalError('Nie można odczytać daty propozycji.');
            return;
          }
          setType('expense');
          setIsSplit(false);
          setHasVacationTag(false);
          setForm({
            description: '',
            date,
            price: [item.amount, item.amount],
            category: '',
          });
          setLoadedProposal({
            id: item.id,
            scope: proposalScope,
            dateEstimated: item.transactionDate == null,
            merchant: item.merchant,
          });
        })
        .catch(() => {
          if (proposalFocus.current === focus)
            setProposalError(
              'Nie udało się odczytać propozycji. Wróć do listy i spróbuj ponownie.',
            );
        });
      return () => {
        proposalFocus.current = null;
      };
    }, [isProposal, proposalId, proposalScope]),
  );

  useFocusEffect(
    useCallback(() => {
      if (isProposal || !record) return;
      const priceString = record?.price.toString() || '';
      const tR = {
        description: record?.description || '',
        date:
          incomingType === 'income'
            ? new Date(record?.date)
            : new Date(record.date.split('/').reverse().join('-')),
        price: [priceString, priceString],
        category: 'source' in record ? record.source : record.category || '',
      };
      setForm(tR);
      dirty.current = tR;

      // Set vacation tag checkbox if editing expense with vacation tag
      if (incomingType === 'expense' && 'tags' in record) {
        // Handle both string and object formats during transition
        const hasVacation =
          record.tags?.some(tag => {
            // If tag is a string, compare directly
            if (typeof tag === 'string') {
              return tag === 'urlop';
            }
            // If tag is an object, compare the name property
            if (typeof tag === 'object' && tag !== null && 'name' in tag) {
              return (tag as any).name === 'urlop';
            }
            return false;
          }) || false;
        setHasVacationTag(hasVacation);
        dirtyTag.current = hasVacation;
      }
    }, [id, isProposal]),
  );

  useFocusEffect(
    useCallback(() => {
      // clean up params
      const unsubscribe = navigation.addListener('blur', () => {
        (navigation as any).setParams({
          id: undefined,
          proposalId: undefined,
          type: undefined,
          returnTo: undefined,
          returnDates: undefined,
          returnCategory: undefined,
          returnHolidayTag: undefined,
          returnDateStart: undefined,
          returnDateEnd: undefined,
        });
        cleanState();
      });

      return unsubscribe;
    }, []),
  );

  const itemsToSelect =
    type === 'expense'
      ? expenseCategories.map(cat => ({label: cat.name, value: cat.name}))
      : incomeCategories
          .map((item: string) => ({label: item, value: item}))
          .sort((a, b) => a.label.localeCompare(b.label));

  const dropdownValue =
    type === 'income'
      ? form.category
      : expenseCategories.find(cat => cat.name === form.category)?.name;

  const handleIncomeModeChange = (value: string) => {
    if (value === 'new') {
      setNewCustomIncome('');
    } else {
      setNewCustomIncome(null);
    }
    setForm({...form, category: ''});
  };

  const handleSelectCategory = (category: {label: string; value: string}) => {
    if (category.value === 'Dodaj nową kategorię') {
    } else {
      setForm({...form, category: category.value});
      if (!form.price[0]) return focusRef.current?.focus();
      focusRef.current?.blur();
      buttonRef.current?.focus();
    }
  };

  const handleSelectType = (type: string) => {
    setType(type);
    setForm({...form, category: ''});
    setIsSplit(false);
    setSplitItems([initSplitItem(), initSplitItem()]);
  };

  const handleSplitToggle = () => {
    if (!isSplit && form.price[0]) {
      setSplitItems(initializeSplitItems(form.price[0], form.category));
    }
    setIsSplit(!isSplit);
  };

  const updateSplitItem = (
    index: number,
    field: 'price' | 'category' | 'description',
    value: string,
  ) => {
    const newSplitItems = [...splitItems];
    newSplitItems[index] = {...newSplitItems[index], [field]: value};
    setSplitItems(newSplitItems);
  };

  const addSplitItem = () => {
    setSplitItems([...splitItems, initSplitItem()]);
  };

  const removeSplitItem = (index: number) => {
    if (splitItems.length > 2) {
      setSplitItems(splitItems.filter((_, i) => i !== index));
    }
  };

  const validateForm = () =>
    validateAddNewForm({form, isSplit, splitItems, type});

  const navigateToReturnScreen = () => {
    if (returnTo === '/summary/list' && returnDates && returnCategory) {
      router.navigate({
        pathname: '/summary/list',
        params: {
          dates: returnDates,
          category: returnCategory,
          holidayTag: returnHolidayTag,
        },
      });
      return;
    }

    router.navigate({
      pathname: '/(tabs)/records',
      params: {
        category: returnCategory,
        dateStart: returnDateStart,
        dateEnd: returnDateEnd,
      },
    });
  };

  const handleNavigateBack = () => {
    cleanState();
    if (isProposal) router.navigate('/(tabs)/settings');
    else navigateToReturnScreen();
  };

  const handleNavigateBackRef = useRef(handleNavigateBack);
  handleNavigateBackRef.current = handleNavigateBack;

  useFocusEffect(
    useCallback(() => {
      const parentNavigation = navigation.getParent();

      parentNavigation?.setOptions({
        headerLeft: () => (
          <IconButton
            icon="arrow-left"
            onPress={() => handleNavigateBackRef.current()}
          />
        ),
      });

      return () => {
        parentNavigation?.setOptions({headerLeft: undefined});
      };
    }, [navigation]),
  );

  const handleProposalSave = async () => {
    if (
      !proposalReady ||
      !proposalScope ||
      typeof proposalId !== 'string' ||
      proposalSaveInFlight.current ||
      type !== 'expense' ||
      isSplit ||
      !isBarePlnAmount(form.price[0]) ||
      !Number.isFinite(form.date.getTime())
    )
      return;
    const focus = proposalFocus.current;
    if (!focus) return;
    proposalSaveInFlight.current = true;
    setSavingProposal(true);
    setProposalError('');
    let enqueued = queuedProposal;
    try {
      await withExpenseNotifications(proposalScope, async module => {
        const item = (await module.getPendingSuggestions()).find(
          candidate => candidate.id === proposalId,
        );
        if (
          !item ||
          !canReviewAsPln(item) ||
          !isCurrentExpenseNotificationScope(proposalScope)
        ) {
          throw new Error('Pending PLN suggestion unavailable');
        }
        const expense = {
          ...createExpensePayload({
            categories: expenseCategories,
            form,
            hasVacationTag,
            id: '',
          }),
          proposalId,
        };
        await dispatch(addNewExpense(expense)).unwrap();
        enqueued = true;
        await persistor.flush();
        if (!(await hasPersistedExpenseProposal(proposalId))) {
          throw new Error('Expense proposal receipt was not persisted');
        }
        if (!isCurrentExpenseNotificationScope(proposalScope)) return;
        if ((await module.acknowledgeSuggestion(proposalId)) === false) {
          throw new Error('Suggestion acknowledgement failed');
        }
      });
      if (proposalFocus.current === focus) router.navigate('/(tabs)/settings');
    } catch {
      if (
        isCurrentExpenseNotificationScope(proposalScope) &&
        proposalFocus.current === focus
      ) {
        setQueuedProposal(enqueued);
        setProposalError(
          enqueued
            ? 'Wydatek mógł już zostać dodany. Ponów dokończenie zapisu tej samej propozycji.'
            : 'Nie udało się zapisać propozycji. Sprawdź listę i spróbuj ponownie.',
        );
      }
    } finally {
      proposalSaveInFlight.current = false;
      setSavingProposal(false);
    }
  };

  const handleSave = async () => {
    if (isProposal) return handleProposalSave();
    if (type === 'expense' && isSplit) {
      // Handle split expenses - save multiple expenses
      const savePromises = createSplitExpensePayloads({
        categories: expenseCategories,
        date: form.date,
        hasVacationTag,
        splitItems,
      }).map(dataToSave => dispatch(addNewExpense(dataToSave)));

      try {
        await Promise.all(savePromises);
        setForm(initFormState(new Date(), expenseCategories));
        setIsSplit(false);
        setSplitItems([initSplitItem(), initSplitItem()]);
        router.navigate('/(tabs)/records');
      } catch (error) {}
    } else {
      // Handle single expense or income
      if (type === 'expense') {
        const dataToSave = createExpensePayload({
          categories: expenseCategories,
          form,
          hasVacationTag,
          id: id as string,
        });
        if (isPasRecord && dataToSave.id != null) {
          dispatch(updateExpense({...dataToSave, id: dataToSave.id}));
        } else {
          dispatch(addNewExpense(dataToSave));
        }
      } else {
        const dataToSave = createIncomePayload({form, id: id as string});
        if (isPasRecord && dataToSave.id != null) {
          dispatch(updateIncome({...dataToSave, id: dataToSave.id}));
        } else {
          dispatch(addNewIncome(dataToSave));
        }
      }
      setForm(initFormState(new Date(), expenseCategories));
      router.navigate('/(tabs)/records');
    }
  };

  const handleDelete = () => {
    Alert.alert('Potwierdź usunięcie', 'Czy na pewno chcesz usunąć ten wpis?', [
      {
        text: 'Anuluj',
        style: 'cancel',
      },
      {
        text: 'Usuń',
        style: 'destructive',
        onPress: () => {
          if (type === 'expense') dispatch(deleteExpenseLocal(id as string));
          else dispatch(deleteIncome(id as string));
          router.navigate('/(tabs)/records');
        },
      },
    ]);
  };

  if (isProposal && !proposalReady) {
    return (
      <View style={[styles.container, styles.content]}>
        <Text accessibilityLiveRegion="polite">
          {proposalError ||
            (proposalScope
              ? 'Wczytywanie propozycji…'
              : 'Propozycje są niedostępne dla tej sesji.')}
        </Text>
        <ButtonWithStatus onPress={handleNavigateBack}>
          Wróć do ustawień
        </ButtonWithStatus>
      </View>
    );
  }

  const lockProposalForm = isProposal && (savingProposal || queuedProposal);
  return (
    <View style={styles.container}>
      <KeyboardAwareScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View
          pointerEvents={lockProposalForm ? 'none' : 'auto'}
          importantForAccessibility={
            lockProposalForm ? 'no-hide-descendants' : 'auto'
          }
        >
          {isProposal && (
            <Text variant="titleMedium">
              Sprawdź i popraw propozycję. Dopiero zapis doda jeden wydatek w
              PLN.
              {loadedProposal?.dateEstimated
                ? ' Nieznana data transakcji — wpisano datę wykrycia.'
                : ''}
            </Text>
          )}
          {isProposal && loadedProposal?.merchant ? (
            <Text>
              Sprzedawca z powiadomienia (tylko do wglądu):{' '}
              {loadedProposal.merchant}
            </Text>
          ) : null}
          {!isSplit && (
            <TextInput
              style={{...styles.input, marginVertical: sizes.sm}}
              label={isProposal ? 'Opis (opcjonalny)' : 'Opis'}
              editable={!lockProposalForm}
              multiline
              onChangeText={text => setForm({...form, description: text})}
              value={form.description}
            />
          )}

          <View style={styles.datePickerContainer}>
            <DatePicker
              label="Wybierz Datę"
              variant="text"
              onChange={date => date && setForm({...form, date})}
              value={form.date}
            />
          </View>

          <TransactionTypeControls
            type={type}
            isPasRecord={isPasRecord || isProposal}
            isSplit={isSplit}
            isSplitDisabled={
              isProposal || (!form.price[0] && !isSplit) || type !== 'expense'
            }
            hasVacationTag={hasVacationTag}
            onSelectType={handleSelectType}
            onSplitToggle={handleSplitToggle}
            onVacationTagToggle={() => setHasVacationTag(!hasVacationTag)}
          />

          {isProposal ? (
            <TextInput
              label="Kwota w PLN"
              editable={!lockProposalForm}
              keyboardType="decimal-pad"
              maxLength={12}
              value={form.price[0]}
              onChangeText={value => {
                const decimal = value.replace(',', '.');
                setForm({...form, price: [decimal, decimal]});
              }}
            />
          ) : (
            (type === 'expense' || type === 'income') && (
              <View style={styles.priceInputRow}>
                <View style={styles.currencyInputContainer}>
                  <CurrencyPriceInput
                    value={form.price[1]}
                    currencies={currencies}
                    disabled={isSplit}
                    exchangeRates={exchangeRates}
                    initialCurrency={currencies[0]}
                    rateType={rateType}
                    showRateTypeSelector={true}
                    onAmountChange={(value, converted) =>
                      setForm({...form, price: [converted, value]})
                    }
                    onExchangeRateChange={newRates => {
                      setManualExchangeRates(newRates);
                    }}
                    onRateTypeChange={setRateType}
                  />
                </View>
              </View>
            )
          )}

          <TransactionCategoryField
            type={type}
            isSplit={isSplit}
            newCustomIncome={newCustomIncome}
            categoryValue={form.category}
            dropdownValue={dropdownValue}
            itemsToSelect={itemsToSelect}
            onIncomeModeChange={handleIncomeModeChange}
            onCustomIncomeChange={text => setForm({...form, category: text})}
            onSelectCategory={handleSelectCategory}
          />

          {isSplit && type === 'expense' && (
            <SplitExpenseEditor
              totalPrice={form.price}
              splitItems={splitItems}
              expenseCategories={expenseCategories}
              onUpdateItem={updateSplitItem}
              onAddItem={addSplitItem}
              onRemoveItem={removeSplitItem}
            />
          )}
        </View>
        <View style={styles.actionControls}>
          {isProposal && (
            <>
              <Text variant="titleMedium">
                {activeHouse
                  ? `Miejsce zapisu: aktywne gospodarstwo (ID: ${activeHouse})`
                  : 'Miejsce zapisu: wydatki osobiste (brak aktywnego gospodarstwa)'}
              </Text>
              <Text>
                Wiewiórka nie przypisuje powiadomienia do konta bankowego. Przed
                zapisem sprawdź, czy wydatek należy do tego miejsca.
              </Text>
            </>
          )}
          {isProposal && proposalError ? (
            <Text accessibilityLiveRegion="polite">{proposalError}</Text>
          ) : null}
          {id && !isProposal ? (
            <ButtonWithStatus
              textColor={warmColors.destructive}
              onPress={handleDelete}
            >
              Usuń
            </ButtonWithStatus>
          ) : null}
          <ButtonWithStatus
            ref={buttonRef}
            showLoading
            mode="contained"
            disabled={
              isProposal
                ? savingProposal || !isBarePlnAmount(form.price[0])
                : !validateForm() || isDataTheSame()
            }
            onPress={handleSave}
          >
            {isProposal
              ? queuedProposal
                ? 'Dokończ zapis'
                : 'Zapisz wydatek w PLN'
              : isPasRecord
                ? 'Zapisz zmiany'
                : 'Zapisz'}
          </ButtonWithStatus>
        </View>
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: warmColors.background,
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 32,
  },
  actionControls: {
    marginTop: 24,
  },
  datePickerContainer: {
    padding: 0,
    marginVertical: sizes.lg,
    minHeight: 80,
  },
  priceInputRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  currencyInputContainer: {
    width: '100%',
  },
  input: {
    marginVertical: sizes.xxxl,
    padding: sizes.lg,
  },
});
