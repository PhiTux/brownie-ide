/**
 * Eine Ampel mit vier Phasen: Rot, Rot-Gelb, Grün, Gelb.
 */
public class Ampel {
    private Lampe rot, gelb, gruen;
    private int phase;

    public Ampel() {
        rot = new Lampe("rot");
        gelb = new Lampe("gelb");
        gruen = new Lampe("grün");
        rot.schalte(true);
    }

    // Schaltet in die nächste Phase
    public void weiter() {
        setzePhase((phase + 1) % 4);
    }

    public void setzePhase(int neuePhase) {
        phase = neuePhase;
        rot.schalte(phase == 0 || phase == 1);
        gelb.schalte(phase == 1 || phase == 3);
        gruen.schalte(phase == 2);
    }

    public String gibFarbe() {
        String[] farben = {"rot", "rot-gelb", "grün", "gelb"};
        return farben[phase];
    }

    public Lampe[] gibLampen() {
        return new Lampe[] {rot, gelb, gruen};
    }
}
