from turtle import *


def blatt(groesse):
    begin_fill()
    for _ in range(2):
        circle(groesse, 60)
        left(120)
    end_fill()


def bluete(blaetter, groesse, farbe):
    fillcolor(farbe)
    for _ in range(blaetter):
        blatt(groesse)
        right(360 / blaetter)


def pflanzen(x, y):
    farbe = farben[len(blumen) % len(farben)]
    blumen.append((x, y))
    penup()
    goto(x, y)
    pendown()
    bluete(8, 60, farbe)
    dot(20, "gold")


farben = ["tomato", "orchid", "skyblue", "orange"]
blumen = []

title("Blumenwiese: klicke, wo eine Blume wachsen soll")
bgcolor("honeydew")
shape("turtle")
speed(0)

pflanzen(0, 0)
onscreenclick(pflanzen)
done()
