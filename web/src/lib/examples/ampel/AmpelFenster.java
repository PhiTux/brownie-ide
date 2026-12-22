import java.awt.*;
import javax.swing.*;

/**
 * Zeigt eine Ampel in einem Fenster.
 */
public class AmpelFenster extends JFrame {
    private Ampel ampel = new Ampel();

    public AmpelFenster() {
        super("Ampel");
        JButton knopf = new JButton("Weiter");
        knopf.addActionListener(e -> {
            ampel.weiter();
            repaint();
        });
        add(new Anzeige(), BorderLayout.CENTER);
        add(knopf, BorderLayout.SOUTH);
        setSize(210, 380);
        setLocation(500, 120);
        setDefaultCloseOperation(DISPOSE_ON_CLOSE);
        setVisible(true);
    }

    public static void main(String[] args) {
        new AmpelFenster();
    }

    private class Anzeige extends JPanel {
        @Override
        protected void paintComponent(Graphics g) {
            super.paintComponent(g);
            ((Graphics2D) g).setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g.setColor(Color.DARK_GRAY);
            g.fillRoundRect(50, 15, 100, 270, 30, 30);
            Color[] farben = {Color.RED, Color.YELLOW, Color.GREEN};
            Lampe[] lampen = ampel.gibLampen();
            for (int i = 0; i < lampen.length; i++) {
                g.setColor(lampen[i].istAn() ? farben[i] : farben[i].darker().darker().darker());
                g.fillOval(65, 25 + i * 85, 70, 70);
            }
        }
    }
}
