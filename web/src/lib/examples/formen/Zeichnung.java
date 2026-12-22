import java.util.ArrayList;

/**
 * Sammelt Formen. Erzeuge erst einen Kreis und ein Rechteck
 * und übergib sie dann an fuegeHinzu.
 */
public class Zeichnung {
    private ArrayList<Form> formen = new ArrayList<>();

    public void fuegeHinzu(Form form) {
        formen.add(form);
    }

    public double berechneGesamtflaeche() {
        double summe = 0;
        for (Form form : formen) {
            summe += form.berechneFlaeche();
        }
        return summe;
    }

    public void gibAus() {
        for (Form form : formen) {
            System.out.println(form.beschreibe());
        }
    }

    public static void main(String[] args) {
        Zeichnung zeichnung = new Zeichnung();
        zeichnung.fuegeHinzu(new Kreis("rot", 2));
        zeichnung.fuegeHinzu(new Rechteck("blau", 3, 4));
        zeichnung.gibAus();
        System.out.println("Zusammen: " + zeichnung.berechneGesamtflaeche());
    }
}
