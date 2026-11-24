package at.freudenthaler.kieselstein.addon.basis;

import java.lang.reflect.Constructor;
import java.lang.reflect.Method;

import com.lp.server.util.fastlanereader.service.query.FilterBlock;
import com.lp.server.util.fastlanereader.service.query.FilterKriterium;

/**
 * Filter für Kieselstein-Listen, die mit Kieselstein 1.1.x und 2.x laufen.
 *
 * Kieselstein 2.0 hat die Operatoren von Text ({@code FilterKriterium.OPERATOR_EQUAL = "="})
 * auf Aufzählungen ({@code FilterKriterium.Operator.EQUAL}) umgestellt; ein Addon, das
 * eine der beiden Formen direkt schreibt, läuft nur auf einer Version. Hier wird zur
 * Laufzeit der passende Konstruktor gewählt – ein Paket für beide.
 *
 * Operatoren mit ihrem Namen aus 2.x: EQUAL, LIKE, GT, LT, GTE, LTE, NOT_EQUAL, IN, …
 */
public final class Filter {

    private Filter() {
    }

    /** Spalte – Operator – Wert, wie {@code new FilterKriterium(spalte, true, wert, operator, ohneGrossKlein)}. */
    public static FilterKriterium kriterium(String spalte, String wert, String operator, boolean ohneGrossKlein) {
        try {
            for (Constructor<?> c : FilterKriterium.class.getConstructors()) {
                Class<?>[] t = c.getParameterTypes();
                if (t.length == 5 && t[0] == String.class && t[1] == boolean.class && t[2] == String.class
                        && t[4] == boolean.class) {
                    return (FilterKriterium) c.newInstance(spalte, true, wert,
                            operator(t[3], FilterKriterium.class, "OPERATOR_", operator), ohneGrossKlein);
                }
            }
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("FilterKriterium " + operator + " lässt sich nicht bauen", e);
        }
        throw new IllegalStateException("Diese Kieselstein-Version hat keinen passenden FilterKriterium-Konstruktor");
    }

    /** Alle Kriterien mit UND verknüpft. */
    public static FilterBlock und(FilterKriterium... kriterien) {
        return block("AND", kriterien);
    }

    /** Alle Kriterien mit ODER verknüpft. */
    public static FilterBlock oder(FilterKriterium... kriterien) {
        return block("OR", kriterien);
    }

    private static FilterBlock block(String verknuepfung, FilterKriterium... kriterien) {
        FilterKriterium[] k = kriterien == null ? new FilterKriterium[0] : kriterien;
        try {
            for (Constructor<?> c : FilterBlock.class.getConstructors()) {
                Class<?>[] t = c.getParameterTypes();
                if (t.length == 2 && t[0] == FilterKriterium[].class) {
                    // 1.1.x: FilterKriterium.BOOLOPERATOR_AND = "AND"
                    return (FilterBlock) c.newInstance(k, operator(t[1], FilterKriterium.class, "BOOLOPERATOR_", verknuepfung));
                }
            }
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("FilterBlock " + verknuepfung + " lässt sich nicht bauen", e);
        }
        throw new IllegalStateException("Diese Kieselstein-Version hat keinen passenden FilterBlock-Konstruktor");
    }

    /** Aufzählung (2.x) über ihren Namen, sonst die Text-Konstante (1.1.x) über ihren Namen. */
    @SuppressWarnings({ "unchecked", "rawtypes" })
    private static Object operator(Class<?> typ, Class<?> konstanten, String vorsilbe, String name) throws ReflectiveOperationException {
        if (typ.isEnum()) {
            return Enum.valueOf((Class<? extends Enum>) typ, name);
        }
        if (typ == String.class) {
            return konstanten.getField(vorsilbe + name).get(null);
        }
        throw new IllegalStateException("Unbekannter Operator-Typ " + typ.getName());
    }

    /**
     * Der Kennwort-Hash für die Anmeldung: {@code Helper.getMD5Hash(String)} liefert in 1.1.x
     * einen StringBuffer, in 2.x einen String – über toString() passt beides.
     */
    static char[] md5(String text) {
        try {
            Method m = Class.forName("com.lp.util.Helper").getMethod("getMD5Hash", String.class);
            return String.valueOf(m.invoke(null, text)).toCharArray();
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("Helper.getMD5Hash nicht verfügbar", e);
        }
    }
}
