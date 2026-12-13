import {useRef, useState, useMemo, useCallback, useEffect} from 'react';
import _ from 'lodash';
import {View, StyleSheet, SectionList, AppState, Pressable} from 'react-native';
import {
  Searchbar,
  Divider,
  Text,
  Button,
  Icon,
  ActivityIndicator,
  ProgressBar,
} from 'react-native-paper';
import BottomSheet, {
  BottomSheetView,
  BottomSheetTextInput,
} from '@gorhom/bottom-sheet';
import {useFocusEffect, router} from 'expo-router';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useAppTheme, sizes} from '@/constants/theme';
import {useAppSelector, useAppDispatch} from '@/hooks';
import {
  selectStorageItems,
  selectShopList,
  updateShopListItem,
  addShopListItem,
  removeShopListItem,
  updateStorageItem,
} from '@/redux/storage/storageSlice';
import SwipeableRow from '@/components/storage/SwipeToAdd';
import ConfirmationModal from '@/components/CustomModal';
import Stepper from '@/components/storage/Stepper';
import {getSocket, pantryRequest, refreshPantry} from '@/utils/socket';
import {setSnackbar} from '@/redux/main/mainSlice';
import {
  shoppingGroups,
  purchaseAge,
  RECENT_PURCHASES,
  type EnrichedShopItem,
} from '@/utils/shopList';

export default function ShopListScreen() {
  const t = useAppTheme();
  const insets = useSafeAreaInsets();
  const dispatch = useAppDispatch();
  const storageItems = useAppSelector(selectStorageItems);
  const shopList = useAppSelector(selectShopList);
  const [search, setSearch] = useState('');
  const [drawerText, setDrawerText] = useState('');
  const [editingItem, setEditingItem] = useState<EnrichedShopItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editQuantity, setEditQuantity] = useState(1);
  const [boughtOpen, setBoughtOpen] = useState(false);
  const [deleteItem, setDeleteItem] = useState<EnrichedShopItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [renameChoice, setRenameChoice] = useState<{
    item: EnrichedShopItem;
    name: string;
    quantity: number;
  } | null>(null);
  const syncStatus = useAppSelector(state => state.storage.syncStatus);
  const [now, setNow] = useState(Date.now);
  const [pending, setPending] = useState<number[]>([]);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const bottomSheetRef = useRef<BottomSheet>(null);

  useFocusEffect(
    useCallback(() => {
      refreshPantry(dispatch);
      setNow(Date.now());
      const timer = setInterval(() => setNow(Date.now()), 15000);
      const subscription = AppState.addEventListener('change', state => {
        if (state === 'active') {
          setNow(Date.now());
          refreshPantry(dispatch);
        }
      });
      return () => {
        clearInterval(timer);
        subscription.remove();
      };
    }, [dispatch]),
  );

  const {active, bought} = useMemo(
    () => shoppingGroups(shopList, storageItems, search),
    [shopList, storageItems, search],
  );
  const searching = Boolean(search.trim());
  const canExpand = !searching && bought.length > RECENT_PURCHASES;
  const sections = useMemo(() => {
    const result = [];
    if (active.length) result.push({key: 'active', data: active});
    if (bought.length)
      result.push({
        key: 'bought',
        data:
          canExpand && !boughtOpen ? bought.slice(0, RECENT_PURCHASES) : bought,
      });
    return result;
  }, [active, bought, boughtOpen, canExpand]);

  const reportFailure = useCallback(
    (err: string, fallback: string) => {
      const messages: Record<string, string> = {
        offline: 'Brak połączenia z listą. Spróbuj ponownie.',
        timeout: 'Brak potwierdzenia. Odświeżam listę.',
        E_400_cooldown: 'Zakup można cofnąć po 30 sekundach.',
        E_400_duplicate: 'Ten produkt jest już na liście.',
      };
      dispatch(
        setSnackbar({
          msg: messages[err] ?? fallback,
          type: 'error',
          setTime: 3500,
        }),
      );
      if (err === 'timeout') refreshPantry(dispatch);
    },
    [dispatch],
  );

  // A change on a second row must not cancel the first row's quantity.
  const quantityWrites = useRef(
    new Map<number, _.DebouncedFunc<(value: number) => Promise<boolean>>>(),
  ).current;
  useEffect(
    () => () => {
      quantityWrites.forEach(write => write.flush());
    },
    [quantityWrites],
  );

  const handleQuantityChange = (item: EnrichedShopItem, value: number) => {
    if (!getSocket()?.connected) return reportFailure('offline', '');
    dispatch(updateShopListItem({id: item.id, itemNumber: value}));
    let write = quantityWrites.get(item.id);
    if (!write) {
      write = _.debounce(async (itemNumber: number) => {
        const {err} = await pantryRequest('shopList:update', {
          id: item.id,
          itemNumber,
        });
        if (err) {
          reportFailure(err, 'Nie udało się zmienić ilości');
          if (err !== 'timeout') refreshPantry(dispatch);
        }
        return !err;
      }, 500);
      quantityWrites.set(item.id, write);
    }
    write(value);
  };

  const toggleBought = async (item: EnrichedShopItem) => {
    const {id} = item;
    if (pending.includes(id)) return;
    setPending(ids => [...ids, id]);
    try {
      const write = quantityWrites.get(id);
      quantityWrites.delete(id);
      if (write && !(await write.flush())) return;
      const boughtAt = item.boughtAt ? null : new Date().toISOString();
      const {d, err} = await pantryRequest('shopList:update', {id, boughtAt});
      if (d) dispatch(updateShopListItem(d));
      else reportFailure(err, 'Nie udało się zmienić statusu zakupu');
    } finally {
      setPending(ids => ids.filter(value => value !== id));
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteItem) return;
    setDeleting(true);
    const {d, err} = await pantryRequest('shopList:delete', {
      id: deleteItem.id,
    });
    setDeleting(false);
    setDeleteItem(null);
    if (d) dispatch(removeShopListItem(deleteItem.id));
    else reportFailure(err, 'Nie udało się usunąć');
  };

  const handleDrawerSubmit = async () => {
    const items = drawerText
      .split(/[,\n]/)
      .map(i => i.trim())
      .filter(Boolean);
    if (!items.length || adding) return;
    setAdding(true);
    const replies = await Promise.all(
      items.map(name =>
        pantryRequest('shopList:create', {name, itemNumber: 1}),
      ),
    );
    setAdding(false);
    const failed = items.filter((_, i) => {
      const {d} = replies[i];
      if (d) dispatch(addShopListItem(d));
      return !d;
    });
    setDrawerText(failed.join(', '));
    if (failed.length) {
      const failure = replies.find(reply => reply.err);
      reportFailure(
        failure?.err ?? '',
        'Nie udało się dodać wszystkich produktów',
      );
    } else bottomSheetRef.current?.close();
  };

  const openEdit = (item: EnrichedShopItem) => {
    setEditingItem(item);
    setEditName(item.name);
    setEditQuantity(item.itemNumber);
    bottomSheetRef.current?.snapToIndex(0);
  };

  const openCreate = () => {
    setEditingItem(null);
    bottomSheetRef.current?.snapToIndex(0);
  };

  const handleEditSubmit = () => {
    if (!editingItem || saving) return;
    const trimmed = editName.trim();
    if (!trimmed) return;
    const nameChanged = trimmed !== editingItem.name;
    if (nameChanged && editingItem.storageId) {
      setRenameChoice({
        item: editingItem,
        name: trimmed,
        quantity: editQuantity,
      });
      bottomSheetRef.current?.close();
      return;
    }
    submitShopListEdit(editingItem, trimmed, editQuantity);
  };

  const submitShopListEdit = async (
    item: EnrichedShopItem,
    name: string,
    quantity: number,
  ) => {
    setSaving(true);
    const {d, err} = await pantryRequest('shopList:update', {
      id: item.id,
      itemNumber: quantity,
      name,
    });
    setSaving(false);
    if (!d) {
      reportFailure(err, 'Nie udało się zaktualizować');
      return false;
    }
    dispatch(updateShopListItem(d));
    bottomSheetRef.current?.close();
    setEditingItem(null);
    return true;
  };

  const handleRenameStorage = async () => {
    if (!renameChoice) return;
    const {item, name, quantity} = renameChoice;
    setRenameChoice(null);
    if (!(await submitShopListEdit(item, name, quantity))) return;
    const {d, err} = await pantryRequest('storage:update', {
      id: item.storageId,
      name,
    });
    if (d) dispatch(updateStorageItem(d));
    else reportFailure(err, 'Nie udało się zmienić nazwy w magazynie');
  };

  const handleRenameUnlink = async () => {
    if (!renameChoice) return;
    const {item, name, quantity} = renameChoice;
    setRenameChoice(null);
    const deleted = await pantryRequest('shopList:delete', {id: item.id});
    if (!deleted.d) return reportFailure(deleted.err, 'Nie udało się odłączyć');
    dispatch(removeShopListItem(item.id));
    const {d, err} = await pantryRequest('shopList:create', {
      name,
      itemNumber: quantity,
    });
    if (d) dispatch(addShopListItem(d));
    else reportFailure(err, 'Usunięto, ale nie udało się utworzyć nowego');
    setEditingItem(null);
  };

  const retry = () => {
    const socket = getSocket();
    if (socket?.connected) refreshPantry(dispatch);
    else if (socket) {
      dispatch(setSnackbar({msg: 'Ponawiam połączenie…', type: 'info'}));
      socket.connect();
    } else reportFailure('offline', '');
  };

  return (
    <View style={[styles.root, {backgroundColor: t.colors.background}]}>
      <Searchbar
        placeholder="Szukaj na liście"
        value={search}
        onChangeText={setSearch}
        style={styles.search}
      />
      {syncStatus === 'offline' || syncStatus === 'error' ? (
        <View style={[styles.notice, {backgroundColor: t.colors.warningLight}]}>
          <Icon
            source="cloud-off-outline"
            size={20}
            color={t.colors.textPrimary}
          />
          <Text style={styles.flex} accessibilityLiveRegion="polite">
            {syncStatus === 'offline'
              ? 'Brak połączenia z listą.'
              : 'Nie udało się odświeżyć listy.'}{' '}
            Dane mogą być nieaktualne.
          </Text>
          <Button compact onPress={retry}>
            Ponów
          </Button>
        </View>
      ) : syncStatus === 'loading' ? (
        <ProgressBar indeterminate />
      ) : null}
      <SectionList
        sections={sections}
        extraData={now}
        keyExtractor={item => String(item.id)}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          !searching && !active.length && syncStatus === 'ready' ? (
            <View style={styles.empty}>
              <Icon
                source={
                  bought.length ? 'check-circle-outline' : 'basket-outline'
                }
                color={bought.length ? t.colors.success : t.colors.primary}
                size={36}
              />
              <Text variant="titleMedium">
                {bought.length
                  ? 'Wszystko kupione'
                  : 'Lista zakupów jest pusta'}
              </Text>
            </View>
          ) : null
        }
        ListEmptyComponent={
          searching && syncStatus === 'ready' ? (
            <Text variant="bodyLarge" style={styles.noMatches}>
              Brak pasujących produktów
            </Text>
          ) : null
        }
        renderSectionHeader={({section}) => {
          const history = section.key === 'bought';
          return (
            <View
              style={[styles.section, {backgroundColor: t.colors.background}]}
            >
              <Text
                variant="titleMedium"
                style={styles.title}
                accessibilityRole="header"
              >
                {history
                  ? `Kupione (${bought.length})`
                  : `Do kupienia (${active.length})`}
              </Text>
              {history && canExpand && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{expanded: boughtOpen}}
                  onPress={() => setBoughtOpen(value => !value)}
                  style={styles.expand}
                >
                  <Text variant="labelLarge" style={{color: t.colors.primary}}>
                    {boughtOpen ? 'Zwiń' : 'Pokaż wszystkie'}
                  </Text>
                  <Icon
                    source={boughtOpen ? 'chevron-up' : 'chevron-down'}
                    size={20}
                    color={t.colors.primary}
                  />
                </Pressable>
              )}
            </View>
          );
        }}
        renderItem={({item}) => {
          const checked = Boolean(item.boughtAt);
          const busy = pending.includes(item.id);
          return (
            <SwipeableRow onDelete={() => setDeleteItem(item)}>
              <View style={[styles.row, {backgroundColor: t.colors.surface}]}>
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityLabel={item.name}
                  accessibilityState={{checked, busy}}
                  disabled={busy}
                  onPress={() => toggleBought(item)}
                  style={styles.check}
                >
                  {busy ? (
                    <ActivityIndicator size={20} />
                  ) : (
                    <Icon
                      source={
                        checked ? 'checkbox-marked' : 'checkbox-blank-outline'
                      }
                      size={24}
                      color={
                        checked ? t.colors.success : t.colors.textSecondary
                      }
                    />
                  )}
                </Pressable>
                {checked ? (
                  <>
                    <View style={styles.flex}>
                      <Text variant="bodyLarge">{item.name}</Text>
                      <Text
                        variant="bodySmall"
                        style={{color: t.colors.textSecondary}}
                      >
                        {item.itemNumber} {item.unit || 'szt.'}
                      </Text>
                    </View>
                    <Text
                      variant="labelLarge"
                      style={{color: t.colors.textPrimary}}
                    >
                      {purchaseAge(item.boughtTime, now)}
                    </Text>
                  </>
                ) : (
                  <>
                    <Pressable
                      onPress={() => openEdit(item)}
                      style={styles.flex}
                    >
                      <Text variant="bodyLarge">{item.name}</Text>
                    </Pressable>
                    <Stepper
                      value={item.itemNumber}
                      unit={item.unit}
                      step={item.step}
                      onChange={v => handleQuantityChange(item, v)}
                      min={0}
                    />
                  </>
                )}
              </View>
              <Divider />
            </SwipeableRow>
          );
        }}
        contentContainerStyle={styles.list}
      />
      <View
        style={[
          styles.actions,
          {paddingBottom: insets.bottom + 12, borderColor: t.colors.outline},
        ]}
      >
        <Button
          mode="text"
          icon="arrow-left"
          onPress={() => router.dismissTo('/storage')}
        >
          Spiżarnia
        </Button>
        <Button mode="contained" icon="plus" onPress={openCreate}>
          Dodaj produkt
        </Button>
      </View>

      <BottomSheet
        ref={bottomSheetRef}
        index={-1}
        snapPoints={['35%']}
        enablePanDownToClose
        enableDynamicSizing={false}
        backgroundStyle={{backgroundColor: t.colors.surface}}
        handleIndicatorStyle={{backgroundColor: t.colors.textSecondary}}
      >
        <BottomSheetView style={styles.drawerContent}>
          {editingItem ? (
            <>
              <BottomSheetTextInput
                value={editName}
                onChangeText={setEditName}
                style={[
                  styles.drawerInput,
                  {
                    backgroundColor: t.colors.surfaceVariant,
                    color: t.colors.textPrimary,
                    minHeight: 0,
                  },
                ]}
                placeholderTextColor={t.colors.textTertiary}
                placeholder="Nazwa"
              />
              <View style={styles.editStepperRow}>
                <Text variant="bodyLarge" style={{color: t.colors.textPrimary}}>
                  Ilość
                </Text>
                <Stepper
                  value={editQuantity}
                  unit={editingItem.unit}
                  onChange={setEditQuantity}
                  min={0}
                />
              </View>
              <View style={styles.editButtons}>
                <Button
                  mode="outlined"
                  onPress={() => {
                    bottomSheetRef.current?.close();
                    setEditingItem(null);
                  }}
                >
                  Przerwij
                </Button>
                <Button
                  mode="contained"
                  onPress={handleEditSubmit}
                  disabled={saving}
                  loading={saving}
                >
                  Zapisz
                </Button>
              </View>
            </>
          ) : (
            <>
              <BottomSheetTextInput
                placeholder="kminek, mleko, gruszki 2kg, chleb"
                value={drawerText}
                editable={!adding}
                onChangeText={setDrawerText}
                multiline
                numberOfLines={3}
                style={[
                  styles.drawerInput,
                  {
                    backgroundColor: t.colors.surfaceVariant,
                    color: t.colors.textPrimary,
                  },
                ]}
                placeholderTextColor={t.colors.textTertiary}
              />
              <Button
                mode="contained"
                onPress={handleDrawerSubmit}
                loading={adding}
                disabled={adding}
              >
                Dodaj
              </Button>
            </>
          )}
        </BottomSheetView>
      </BottomSheet>

      <ConfirmationModal
        visible={!!deleteItem}
        title="Potwierdź usunięcie"
        content={`Czy na pewno chcesz usunąć "${deleteItem?.name}"?`}
        onApprove={handleDeleteConfirm}
        onDismiss={() => setDeleteItem(null)}
        loading={deleting}
      />

      <ConfirmationModal
        visible={!!renameChoice}
        title="Zmiana nazwy"
        content={
          <View style={styles.renameActions}>
            <Text variant="bodyMedium">
              Ten produkt jest powiązany z magazynem. Co chcesz zrobić?
            </Text>
            <Button mode="contained" onPress={handleRenameStorage}>
              Zmień też w magazynie
            </Button>
            <Button mode="outlined" onPress={handleRenameUnlink}>
              Utwórz nowy (odłącz)
            </Button>
            <Button onPress={() => setRenameChoice(null)}>Anuluj</Button>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  flex: {flex: 1},
  search: {marginHorizontal: sizes.xl, marginVertical: sizes.lg},
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: sizes.xl,
    paddingVertical: sizes.lg,
    gap: sizes.lg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
    paddingVertical: sizes.md,
    paddingLeft: sizes.md,
    paddingRight: sizes.xl,
    gap: sizes.md,
  },
  check: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: {paddingBottom: sizes.xl},
  empty: {alignItems: 'center', paddingVertical: sizes.xl, gap: sizes.lg},
  noMatches: {textAlign: 'center', marginTop: sizes.xxl},
  title: {fontWeight: '600'},
  section: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: sizes.xl,
    minHeight: 52,
    alignContent: 'center',
    flexWrap: 'wrap',
  },
  expand: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    gap: sizes.md,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    paddingHorizontal: sizes.xl,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  drawerContent: {
    padding: 20,
    gap: 12,
  },
  editStepperRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: sizes.sm,
  },
  editButtons: {
    flexDirection: 'row',
    gap: 8,
    marginTop: sizes.sm,
  },
  drawerInput: {
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
    minHeight: 80,
    textAlignVertical: 'top',
  },
  renameActions: {
    gap: 12,
  },
});
