#!/usr/bin/env python3
"""Artwork for the "Try the mirror" demo on the Magic Mirror page (public/assets/js/booth-demo.js).
Takes 12 of the print designs (3-photo versions) and leaves the name and date off, because the page writes the
visitor's own on top. The look list, with the position and style of that text, is in booth-demo.js.
    python3 demo.py          writes out-demo/html
    PD_OUT=out-demo node render.js
    python3 demo.py finish   writes public/images/magic-mirror/demo/<look>.webp and -thumb.webp, plus the fonts"""
import importlib, json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
PUB = os.path.join(HERE, "..", "public")
IMG = os.path.join(PUB, "images", "magic-mirror", "demo")

LOOKS = {  # module, design id: text to leave off
    "wedding": ("build", {
        "ivory-script": ["The wedding of", "Olivia", "&", "James", "06 · 14 · 2027"],
        "navy-and-gold": ["Olivia", "&", "James", "06 · 14 · 2027"],
        "emerald-frame": ["Forever begins", "Olivia", "&", "James", "June 14, 2027"]}),
    "birthday": ("birthday", {
        "confetti-pop": ["Mia is seven", "March 8, 2027"],
        "midnight-sparkle": ["THIRTY", "Ava", "Cheers to thirty years · March 8, 2027"],
        "terrazzo": ["Grace", "turns sixty", "March 8, 2027"]}),
    "graduation": ("graduation", {
        "diploma": ["Maya Johnson", "Harbor University · Class of 2027"],
        "chalk-notes": ["Northfield High School", "Maya Johnson", "Class of 2027"],
        "commencement": ["Harbor University", "Maya Johnson,", "M.S.", "June 12, 2027"]}),
    "corporate": ("corporate", {
        "velvet-rope": ["VIP Reception", "March 18, 2027"],
        "step-and-repeat": ["Launch Night", "March 18, 2027 · New York"],
        "leather-folio": ["Leadership Summit", "March 18, 2027"]}),
}
FONTS = {  # web font: (file, pinned axes)
    "pinyon": ("PinyonScript-Regular.ttf", {}), "italiana": ("Italiana-Regular.ttf", {}),
    "cormorant": ("Cormorant.ttf", {"wght": 500}), "cormorant-italic": ("Cormorant-Italic.ttf", {"wght": 400}),
    "fraunces": ("Fraunces.ttf", {"wght": 800, "opsz": 144, "SOFT": 100, "WONK": 1}),
    "fraunces-italic": ("Fraunces-Italic.ttf", {"wght": 400, "opsz": 144, "SOFT": 0, "WONK": 0}),
    "yellowtail": ("Yellowtail-Regular.ttf", {}), "fraktur": ("UnifrakturMaguntia-Book.ttf", {}),
    "garamond-italic": ("EBGaramond-Italic.ttf", {"wght": 500}), "caveat": ("Caveat.ttf", {"wght": 600}),
    "cinzel": ("Cinzel.ttf", {"wght": 500}), "archivo": ("Archivo.ttf", {"wght": 800, "wdth": 125}),
}


def pages():
    os.chdir(HERE); sys.path.insert(0, HERE)
    out = os.path.join(HERE, "out-demo", "html"); os.makedirs(out, exist_ok=True)
    wins = {}
    for cat, (mod, ids) in LOOKS.items():
        m = importlib.import_module(mod)
        for d in m.DESIGNS:
            if d[0] not in ids: continue
            hide = ("<script>{const h=new Set(%s),w=document.createTreeWalker(document.body,4),t=[];let n;"
                    "while(n=w.nextNode())if(h.has(n.data.replace(/\\s+/g,' ').trim()))t.push(n);"
                    "t.forEach(n=>{const s=document.createElement('span');s.style.visibility='hidden';n.replaceWith(s);s.append(n)})}</script>"
                    % json.dumps(ids[d[0]]))
            with open(os.path.join(out, f"{cat}-{d[0]}.html"), "w") as f:
                f.write(m.page(d, 3, "overlay") + hide)
            wins[f"{cat}-{d[0]}"] = [w[:4] for w in m.LAYOUTS[d[2]]["n"][3]["wins"]]
    json.dump(wins, open(os.path.join(HERE, "out-demo", "wins.json"), "w"))


def finish():
    from PIL import Image, ImageOps
    from fontTools import subset
    from fontTools.ttLib import TTFont
    from fontTools.varLib import instancer
    os.makedirs(IMG, exist_ok=True)
    png = os.path.join(HERE, "out-demo", "png")
    wins = json.load(open(os.path.join(HERE, "out-demo", "wins.json")))
    poses = [Image.open(os.path.join(IMG, f"pose-{n}.webp")).convert("RGB") for n in (1, 2, 3)]
    for f in sorted(os.listdir(png)):
        im = Image.open(os.path.join(png, f)).convert("RGB")
        filled = im.copy()  # the small picker pictures show the photos in place
        for (x, y, w, h), pose in zip(wins[f[:-4]], poses): filled.paste(ImageOps.fit(pose, (w, h)), (x, y))
        for suffix, side, q in (("", 1080, 82), ("-thumb", 260, 80)):
            t = (filled if suffix else im).copy(); t.thumbnail((side, side), Image.LANCZOS)
            t.save(os.path.join(IMG, f[:-4] + suffix + ".webp"), quality=q, method=6)
    fd = os.path.join(PUB, "assets", "fonts", "demo"); os.makedirs(fd, exist_ok=True)
    for name, (file, axes) in FONTS.items():
        ft = TTFont(os.path.join(HERE, "fonts", file))
        if "fvar" in ft:
            have = {a.axisTag: a.defaultValue for a in ft["fvar"].axes}
            ft = instancer.instantiateVariableFont(ft, {**have, **{k: v for k, v in axes.items() if k in have}})
        opt = subset.Options(); opt.flavor = "woff2"; opt.layout_features = ["kern", "liga", "calt", "mark"]
        s = subset.Subsetter(opt); s.populate(unicodes=list(range(0x20, 0x7F)) + list(range(0xA0, 0x180)) + [0x2013, 0x2018, 0x2019, 0x2026])
        s.subset(ft); ft.flavor = "woff2"; ft.save(os.path.join(fd, name + ".woff2"))


finish() if sys.argv[1:] == ["finish"] else pages()
