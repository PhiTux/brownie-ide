import random


def lies_zahl(frage):
    """Fragt so lange, bis eine ganze Zahl eingegeben wird."""
    while True:
        text = input(frage)
        if text.isdigit():
            return int(text)
        print("Das ist keine ganze Zahl.")


def spiele(grenze):
    geheim = random.randint(1, grenze)
    versuche = []
    while True:
        zahl = lies_zahl(f"Deine Zahl von 1 bis {grenze}: ")
        versuche.append(zahl)
        if zahl < geheim:
            print("Zu klein!")
        elif zahl > geheim:
            print("Zu groß!")
        else:
            return versuche


versuche = spiele(100)
print(f"Richtig! Du hast {len(versuche)} Versuche gebraucht: {versuche}")
