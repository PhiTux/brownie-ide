import random

import pygame

BREITE, HOEHE = 640, 480
HIMMEL = (222, 238, 250)
KORB = (31, 71, 214)
APFEL = (200, 40, 40)


class Apfel:
    def __init__(self):
        self.neu()

    def neu(self):
        self.x = random.randint(20, BREITE - 20)
        self.y = -20
        self.tempo = random.uniform(2, 4)

    def fallen(self):
        self.y += self.tempo

    def zeichnen(self, fenster):
        pygame.draw.circle(fenster, APFEL, (self.x, self.y), 14)


pygame.init()
fenster = pygame.display.set_mode((BREITE, HOEHE))
pygame.display.set_caption("Äpfel fangen: mit den Pfeiltasten")
schrift = pygame.font.Font(None, 36)
uhr = pygame.time.Clock()

korb = pygame.Rect(BREITE // 2 - 45, HOEHE - 40, 90, 24)
aepfel = [Apfel() for _ in range(3)]
punkte = 0
leben = 5

laeuft = True
while laeuft and leben > 0:
    for ereignis in pygame.event.get():
        if ereignis.type == pygame.QUIT:
            laeuft = False

    tasten = pygame.key.get_pressed()
    if tasten[pygame.K_LEFT]:
        korb.x = max(0, korb.x - 7)
    if tasten[pygame.K_RIGHT]:
        korb.x = min(BREITE - korb.width, korb.x + 7)

    for apfel in aepfel:
        apfel.fallen()
        if korb.collidepoint(apfel.x, apfel.y + 14):
            punkte += 1
            apfel.neu()
        elif apfel.y > HOEHE:
            leben -= 1
            apfel.neu()

    fenster.fill(HIMMEL)
    for apfel in aepfel:
        apfel.zeichnen(fenster)
    pygame.draw.rect(fenster, KORB, korb, border_radius=8)
    fenster.blit(schrift.render(f"Punkte: {punkte}   Leben: {leben}", True, (20, 32, 28)), (12, 10))
    pygame.display.flip()
    uhr.tick(60)

pygame.quit()
print(f"Du hast {punkte} Äpfel gefangen.")
