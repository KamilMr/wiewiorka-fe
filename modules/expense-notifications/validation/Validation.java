import finance.notifications.Configuration;
import finance.notifications.Detection;
import finance.notifications.ExpenseAnalyzer;
import finance.notifications.NotificationInput;

import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;

/** Runs only on the synthetic holdout corpus, never device/user data. */
class Validation {
    enum Outcome { TP, FP, FN, TN }

    static String value(String[] row, int field) {
        return row[field].equals("~") ? null : row[field].replace("\\n", "\n");
    }

    static String percentage(int correct, int total) {
        return total == 0 ? "n/a" : String.format(Locale.ROOT, "%.2f%% (%d/%d)", 100.0 * correct / total, correct, total);
    }

    static final class Metrics {
        final int[] counts = new int[Outcome.values().length];
        int amount, currency, classification, merchant, merchantKnown, merchantKnownCorrect, merchantUnexpected;

        void record(Outcome outcome, String[] row, Detection detection) {
            counts[outcome.ordinal()]++;
            if (outcome != Outcome.TP) return;
            if (new BigDecimal(row[6]).compareTo(detection.getAmount()) == 0) amount++;
            if (row[7].equals(detection.getCurrency())) currency++;
            if (row[5].equals(detection.getTransactionType().name())) classification++;
            String expectedMerchant = value(row, 8);
            if (Objects.equals(expectedMerchant, detection.getMerchant())) merchant++;
            if (expectedMerchant != null) {
                merchantKnown++;
                if (expectedMerchant.equals(detection.getMerchant())) merchantKnownCorrect++;
            } else if (detection.getMerchant() != null) merchantUnexpected++;
        }

        void print(String scope) {
            int tp = counts[0], fp = counts[1], fn = counts[2], tn = counts[3];
            System.out.printf(Locale.ROOT,
                "%s: TP=%d FP=%d FN=%d TN=%d | precision %s; recall %s; F1 %s%n",
                scope, tp, fp, fn, tn, percentage(tp, tp + fp), percentage(tp, tp + fn), percentage(2*tp, 2*tp + fp + fn));
            System.out.printf("  TP fields: amount %s; currency %s; class %s; merchant exact %s; merchant known %s; unexpected merchants %d%n",
                percentage(amount, tp), percentage(currency, tp), percentage(classification, tp), percentage(merchant, tp),
                percentage(merchantKnownCorrect, merchantKnown), merchantUnexpected);
        }
    }

    public static void main(String[] args) throws Exception {
        var analyzer = new ExpenseAnalyzer();
        var config = new Configuration();
        var overall = new Metrics();
        Map<String, Metrics> languages = new TreeMap<>();
        Map<String, Metrics> types = new TreeMap<>();
        var ids = new HashSet<String>();
        for (String line : Files.readAllLines(Path.of(args[0]))) {
            String[] row = line.split("\t", -1);
            if (row.length != 10 || !ids.add(row[0])) throw new IllegalArgumentException("Invalid holdout row: " + ids.size());
            var detection = analyzer.analyzeNotification(new NotificationInput(row[1], value(row, 3), value(row, 4),
                null, List.of(), null, null, null, null, null, false), config);
            boolean positive = !row[5].equals("NONE");
            Outcome outcome = detection == null ? (positive ? Outcome.FN : Outcome.TN) : (positive ? Outcome.TP : Outcome.FP);
            for (var m : List.of(overall, languages.computeIfAbsent(row[2], k -> new Metrics()),
                    types.computeIfAbsent(row[5], k -> new Metrics()))) m.record(outcome, row, detection);
            if (outcome == Outcome.FP || outcome == Outcome.FN) System.out.printf("%s %s (%s)%n", outcome, row[0], row[5]);
            if (outcome == Outcome.TP && (!row[5].equals(detection.getTransactionType().name()) ||
                    new BigDecimal(row[6]).compareTo(detection.getAmount()) != 0 || !row[7].equals(detection.getCurrency()) ||
                    !Objects.equals(value(row, 8), detection.getMerchant()))) System.out.printf("FIELD %s (%s)%n", row[0], row[5]);
        }
        if (ids.isEmpty()) throw new IllegalArgumentException("Empty holdout");
        overall.print("Overall");
        languages.forEach((k, v) -> v.print("Language " + k));
        types.forEach((k, v) -> v.print("Expected class " + k));
    }
}
