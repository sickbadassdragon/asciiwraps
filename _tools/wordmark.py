"""Draws the title, wordmark.png and christmas-wordmark.png: python _tools/wordmark.py"""
import random
from pathlib import Path
from PIL import Image

SITE = Path(__file__).resolve().parent.parent
def rgb(h): return tuple(int(h[i:i+2],16) for i in (1,3,5))
# every letter square is 4x4 pixels
WM=""".####...#####..#####.######.######.##....##.#####...####..#####...#####
##..##.##.....##.......##.....##...##....##.##..##.##..##.##..##.##....
##..##.##.....##.......##.....##...##....##.##..##.##..##.##..##.##....
######..####..##.......##.....##...##.##.##.#####..######.#####...####.
##..##.....##.##.......##.....##...##.##.##.####...##..##.##.........##
##..##.....##.##.......##.....##...########.##.##..##..##.##.........##
##..##.#####...#####.######.######..##..##..##..##.##..##.##.....#####.""".split("\n")
cw,ch=len(WM[0]),len(WM); U=4
def on(x,y): return 0<=y<ch and 0<=x<cw and WM[y][x]=='#'
def wordmark(snow):
    im=Image.new('RGBA',(cw*U,ch*U+2+4),(0,0,0,0)); p=im.load(); oy=4
    for y in range(ch):
        for x in range(cw):
            if not on(x,y): continue
            c='#f5da8e' if not on(x,y-1) else '#e3c170'
            for a in range(U):
                for b in range(U): p[x*U+a,oy+y*U+b]=rgb(c)+(255,)
            if not on(x,y+1):
                for a in range(U):
                    for b in range(2): p[x*U+a,oy+(y+1)*U+b]=rgb('#8d6f31')+(255,)
    if snow:
        random.seed(12); d=2
        for X in range(cw*U):
            x=X//U; y=next((y for y in range(2) if on(x,y)),None)
            if y is None: continue
            if X%2==0: d=max(1,min(4,d+random.choice([-1,0,0,1])))
            t=oy+y*U
            for Y in range(t-2,t+d): p[X,Y]=rgb('#f6f4ea')+(255,)
            p[X,t+d]=rgb('#c3cbc6')+(255,)
    return im
for name, snow in (('wordmark.png', False), ('christmas-wordmark.png', True)):
    im = wordmark(snow); im.save(SITE / name, optimize=True); print(name, im.size)
