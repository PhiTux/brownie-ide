/**
 * Eine Lampe, die an oder aus ist.
 */
public class Lampe {
    private String farbe;
    private boolean an;

    public Lampe(String farbe) {
        this.farbe = farbe;
    }

    public void schalte(boolean an) {
        this.an = an;
    }

    public boolean istAn() {
        return an;
    }

    public String gibFarbe() {
        return farbe;
    }
}
