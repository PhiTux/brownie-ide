/**
 * Was allen Formen gemeinsam ist. Von einer abstrakten Klasse
 * lassen sich keine Objekte erzeugen.
 */
public abstract class Form {
    private String farbe;

    public Form(String farbe) {
        this.farbe = farbe;
    }

    public String gibFarbe() {
        return farbe;
    }

    public abstract double berechneFlaeche();

    public String beschreibe() {
        return farbe + ", Fläche " + berechneFlaeche();
    }
}
