import {useState} from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import {router, useLocalSearchParams} from 'expo-router';
import {
  Card,
  FAB,
  Portal,
  Dialog,
  Button,
  Caption,
  Divider,
  Surface,
} from 'react-native-paper';
import {format} from 'date-fns';

import {Text, TextInput, DatePicker, SwipeToDelete} from '@/components';
import {sizes, useAppTheme} from '@/constants/theme';
import {warmColors} from '@/constants/warmTheme';
import {useAppDispatch, useAppSelector} from '@/hooks';
import {selectDebtById} from '@/redux/main/selectors';
import {
  addDebtPaymentThunk,
  archiveDebtThunk,
  deleteDebtPaymentThunk,
  updateDebtPaymentThunk,
} from '@/redux/main/thunks';
import {DebtPayment} from '@/types';
import {setSnackbar} from '@/redux/main/mainSlice';
import {formatGrosze, parseZlotyToGrosze} from '@/utils/currencyUtils';

type PaymentDialogProps = {
  visible: boolean;
  onDismiss: () => void;
  onSubmit: () => void;
  loading: boolean;
  payment: {amount: string; date: Date; note: string};
  setPayment: React.Dispatch<
    React.SetStateAction<{amount: string; date: Date; note: string}>
  >;
  mode: 'add' | 'edit';
};

const PaymentDialog = ({
  visible,
  onDismiss,
  onSubmit,
  loading,
  payment,
  setPayment,
  mode,
}: PaymentDialogProps) => (
  <Dialog visible={visible} onDismiss={onDismiss} style={styles.dialog}>
    <Dialog.Title>
      {mode === 'add' ? 'Nowa wpłata' : 'Edytuj wpłatę'}
    </Dialog.Title>
    <Dialog.Content>
      <TextInput
        label="Kwota (zł) *"
        mode="outlined"
        value={payment.amount}
        onChangeText={text => setPayment(prev => ({...prev, amount: text}))}
        keyboardType="numeric"
        autoFocus={mode === 'add'}
      />
      <View
        style={{
          marginTop: sizes.lg,
          minHeight: 80,
          backgroundColor: warmColors.background,
        }}
      >
        <DatePicker
          value={payment.date}
          onChange={date =>
            setPayment(prev => ({...prev, date: date || new Date()}))
          }
          label="Data"
        />
      </View>
      <TextInput
        label="Notatka (opcjonalnie)"
        mode="outlined"
        value={payment.note}
        onChangeText={text => setPayment(prev => ({...prev, note: text}))}
        style={{marginTop: sizes.md}}
      />
    </Dialog.Content>
    <Dialog.Actions>
      <Button onPress={onDismiss}>Anuluj</Button>
      <Button onPress={onSubmit} loading={loading} disabled={loading}>
        {mode === 'add' ? 'Dodaj' : 'Zapisz'}
      </Button>
    </Dialog.Actions>
  </Dialog>
);

export default function DebtDetailsScreen() {
  const dispatch = useAppDispatch();
  const t = useAppTheme();
  const {id} = useLocalSearchParams<{id: string}>();

  const debt = useAppSelector(selectDebtById(id));

  const [archiveVisible, setArchiveVisible] = useState(false);
  const [addPaymentVisible, setAddPaymentVisible] = useState(false);
  const [editPaymentVisible, setEditPaymentVisible] = useState(false);
  const [editingPayment, setEditingPayment] = useState<DebtPayment | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [newPayment, setNewPayment] = useState({
    amount: '',
    date: new Date(),
    note: '',
  });
  const [editPayment, setEditPayment] = useState({
    amount: '',
    date: new Date(),
    note: '',
  });

  if (!debt) {
    return (
      <View style={styles.container}>
        <Surface style={styles.emptyContainer} elevation={0}>
          <Text>Dług nie znaleziony</Text>
        </Surface>
      </View>
    );
  }

  const {paidAmount, remainingAmount, isPaid} = debt;

  const handleArchive = async () => {
    setLoading(true);
    try {
      await dispatch(archiveDebtThunk(id)).unwrap();
      router.dismissTo('/debt');
    } catch {
      dispatch(
        setSnackbar({
          msg: 'Nie udało się zarchiwizować długu. Spróbuj ponownie.',
          type: 'error',
        }),
      );
    } finally {
      setArchiveVisible(false);
      setLoading(false);
    }
  };

  const handleAddPayment = async () => {
    const amountInGrosze = parseZlotyToGrosze(newPayment.amount);
    if (amountInGrosze <= 0) {
      dispatch(setSnackbar({msg: 'Podaj poprawną kwotę', type: 'error'}));
      return;
    }

    setLoading(true);
    try {
      await dispatch(
        addDebtPaymentThunk({
          debtId: id,
          amount: amountInGrosze,
          date: format(newPayment.date, 'yyyy-MM-dd'),
          note: newPayment.note.trim() || undefined,
        }),
      ).unwrap();

      setNewPayment({amount: '', date: new Date(), note: ''});
      setAddPaymentVisible(false);
    } catch (error) {
      dispatch(setSnackbar({msg: String(error), type: 'error'}));
    } finally {
      setLoading(false);
    }
  };

  const handleCancelPayment = () => {
    setNewPayment({amount: '', date: new Date(), note: ''});
    setAddPaymentVisible(false);
  };

  const handleOpenEditPayment = (payment: DebtPayment) => {
    setEditingPayment(payment);
    setEditPayment({
      amount: (payment.amount / 100).toString(),
      date: new Date(payment.date),
      note: payment.note || '',
    });
    setEditPaymentVisible(true);
  };

  const handleCancelEditPayment = () => {
    setEditingPayment(null);
    setEditPayment({amount: '', date: new Date(), note: ''});
    setEditPaymentVisible(false);
  };

  const handleSaveEditPayment = async () => {
    if (!editingPayment) return;

    const amountInGrosze = parseZlotyToGrosze(editPayment.amount);
    if (amountInGrosze <= 0) {
      dispatch(setSnackbar({msg: 'Podaj poprawną kwotę', type: 'error'}));
      return;
    }

    setLoading(true);
    try {
      await dispatch(
        updateDebtPaymentThunk({
          debtId: id,
          paymentId: editingPayment.id,
          amount: amountInGrosze,
          date: format(editPayment.date, 'yyyy-MM-dd'),
          note: editPayment.note.trim() || undefined,
        }),
      ).unwrap();

      handleCancelEditPayment();
    } catch (error) {
      dispatch(setSnackbar({msg: String(error), type: 'error'}));
    } finally {
      setLoading(false);
    }
  };

  const sortedPayments = [...debt.payments].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
  );

  return (
    <KeyboardAvoidingView
      style={{flex: 1, backgroundColor: warmColors.background}}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <View style={styles.container}>
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <Card style={styles.headerCard}>
            <Card.Content>
              <View style={styles.cardHeader}>
                <Text style={styles.personName}>{debt.personName}</Text>
                {isPaid && (
                  <View
                    style={[
                      styles.paidBadge,
                      {backgroundColor: t.colors.primary},
                    ]}
                  >
                    <Text style={styles.paidBadgeText}>Spłacony</Text>
                  </View>
                )}
              </View>
              {debt.description && (
                <Caption style={styles.description}>{debt.description}</Caption>
              )}
              <Divider style={styles.divider} />
              <View style={styles.summaryRow}>
                <Text>Całkowita kwota:</Text>
                <Text style={styles.amount}>
                  {formatGrosze(debt.totalAmount)}
                </Text>
              </View>
              <View style={styles.summaryRow}>
                <Text>Spłacono:</Text>
                <Text style={[styles.amount, {color: t.colors.primary}]}>
                  {formatGrosze(paidAmount)}
                </Text>
              </View>
              <View style={styles.summaryRow}>
                <Text>Pozostało:</Text>
                <Text
                  style={[
                    styles.amount,
                    {color: isPaid ? t.colors.primary : t.colors.error},
                  ]}
                >
                  {formatGrosze(remainingAmount)}
                </Text>
              </View>
            </Card.Content>
            <Card.Actions>
              <Button
                icon="archive-outline"
                mode="text"
                disabled={loading}
                onPress={() => setArchiveVisible(true)}
              >
                Archiwizuj dług
              </Button>
            </Card.Actions>
          </Card>

          <Text style={styles.sectionTitle}>Historia wpłat</Text>

          {!sortedPayments.length ? (
            <Caption style={styles.noPayments}>Brak wpłat</Caption>
          ) : (
            sortedPayments.map(payment => (
              <SwipeToDelete
                key={payment.id}
                onDelete={async () => {
                  try {
                    await dispatch(
                      deleteDebtPaymentThunk({
                        debtId: id,
                        paymentId: payment.id,
                      }),
                    ).unwrap();
                  } catch (error) {
                    dispatch(setSnackbar({msg: String(error), type: 'error'}));
                  }
                }}
              >
                <Card
                  style={styles.paymentCard}
                  onPress={() => handleOpenEditPayment(payment)}
                >
                  <Card.Content>
                    <View style={styles.paymentRow}>
                      <Text>
                        {format(new Date(payment.date), 'dd/MM/yyyy')}
                      </Text>
                      <Text style={styles.paymentAmount}>
                        {formatGrosze(payment.amount)}
                      </Text>
                    </View>
                    {payment.note && <Caption>{payment.note}</Caption>}
                  </Card.Content>
                </Card>
              </SwipeToDelete>
            ))
          )}
        </ScrollView>

        <FAB
          icon="plus"
          label="Dodaj wpłatę"
          color={t.colors.onPrimary}
          style={[styles.fab, {backgroundColor: t.colors.primary}]}
          onPress={() => setAddPaymentVisible(true)}
        />

        <Portal>
          <Dialog
            visible={archiveVisible}
            dismissable={!loading}
            onDismiss={() => setArchiveVisible(false)}
            style={styles.dialog}
          >
            <Dialog.Title>Zarchiwizować dług?</Dialog.Title>
            <Dialog.Content>
              <Text>
                Dług ({debt.personName}) zniknie z listy. Dług i historia wpłat
                pozostaną zapisane, ale nie będzie można ich edytować.
              </Text>
            </Dialog.Content>
            <Dialog.Actions>
              <Button
                disabled={loading}
                onPress={() => setArchiveVisible(false)}
              >
                Anuluj
              </Button>
              <Button
                loading={loading}
                disabled={loading}
                onPress={handleArchive}
              >
                Archiwizuj
              </Button>
            </Dialog.Actions>
          </Dialog>
          <PaymentDialog
            visible={addPaymentVisible}
            onDismiss={handleCancelPayment}
            onSubmit={handleAddPayment}
            loading={loading}
            payment={newPayment}
            setPayment={setNewPayment}
            mode="add"
          />
          <PaymentDialog
            visible={editPaymentVisible}
            onDismiss={handleCancelEditPayment}
            onSubmit={handleSaveEditPayment}
            loading={loading}
            payment={editPayment}
            setPayment={setEditPayment}
            mode="edit"
          />
        </Portal>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: sizes.md,
  },
  scrollContent: {
    paddingBottom: 100,
  },
  headerCard: {
    marginBottom: sizes.lg,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: sizes.xs,
  },
  personName: {
    fontSize: 22,
    fontWeight: 'bold',
  },
  paidBadge: {
    paddingHorizontal: sizes.sm,
    paddingVertical: 2,
    borderRadius: 4,
  },
  paidBadgeText: {
    color: warmColors.primaryForeground,
    fontSize: 12,
    fontWeight: '500',
  },
  description: {
    marginBottom: sizes.lg,
  },
  divider: {
    marginVertical: sizes.lg,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginVertical: sizes.sm,
  },
  amount: {
    fontWeight: '600',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    marginTop: sizes.lg,
    marginBottom: sizes.md,
  },
  noPayments: {
    textAlign: 'center',
    marginTop: sizes.lg,
  },
  paymentCard: {
    marginVertical: sizes.md,
    minHeight: 60,
  },
  paymentRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  paymentAmount: {
    fontWeight: '600',
  },
  fab: {
    position: 'absolute',
    margin: sizes.xl,
    right: 0,
    bottom: 0,
  },
  dialog: {
    maxWidth: 400,
    alignSelf: 'center',
    width: '90%',
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
});
