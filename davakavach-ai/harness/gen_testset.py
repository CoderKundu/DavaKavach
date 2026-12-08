"""
Builds the SYNTHETIC test set: 10 prescriptions, 5 strips/labels, blurry, bill (and a selfie slot).
Every doctor, clinic and patient is fictional. Handwriting = open-licence (OFL) Google fonts via
@fontsource, then phone-photo effects (perspective, shadow, noise, blur, JPEG).
Real phone photos from Lucknow remain the better final test; this set checks the pipeline and the
safety rules (Pan vs Pan-D, Thyronorm 50, glimepiride lock, rejects) with exact ground truth.

python3 -I gen_testset.py  -> ../images/*.jpg and ../ground_truth/ground_truth.csv
"""
import csv, math, os, random, re
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont, features

H = Path(__file__).resolve().parent
OUT = H.parent / "images"
GT = H.parent / "ground_truth" / "ground_truth.csv"
F = H / "fonts"
DEV = re.compile(r"[ऀ-ॿ]+(?:[\sऀ-ॿ]*[ऀ-ॿ])?")

HAND = {  # name -> (latin font, devanagari font, messiness 0..1)
    "kalam": ("kalam-latin-400-normal.woff", "kalam-devanagari-400-normal.woff", 0.15),
    "caveat": ("caveat-latin-400-normal.woff", "kalam-devanagari-400-normal.woff", 0.3),
    "nanum": ("nanum-pen-script-latin-400-normal.woff", "kalam-devanagari-400-normal.woff", 0.45),
    "reenie": ("reenie-beanie-latin-400-normal.woff", "kalam-devanagari-400-normal.woff", 0.55),
    "homemade": ("homemade-apple-latin-400-normal.woff", "kalam-devanagari-400-normal.woff", 0.6),
    "cedarville": ("cedarville-cursive-latin-400-normal.woff", "kalam-devanagari-400-normal.woff", 0.75),
    "aurore": ("la-belle-aurore-latin-400-normal.woff", "kalam-devanagari-400-normal.woff", 0.9),
}
PRINT_LAT = "arial.ttf" if os.name == "nt" else "DejaVuSans.ttf"
PRINT_LAT_B = "arialbd.ttf" if os.name == "nt" else "DejaVuSans-Bold.ttf"
MONO_LAT = "cour.ttf" if os.name == "nt" else "DejaVuSansMono.ttf"
MONO_LAT_B = "courbd.ttf" if os.name == "nt" else "DejaVuSansMono-Bold.ttf"
PRINT_DEV = str(F / "noto-sans-devanagari-devanagari-400-normal.woff")
PRINT_DEV_B = str(F / "noto-sans-devanagari-devanagari-700-normal.woff")


def font(p, size):
    return ImageFont.truetype(str(p), size, layout_engine=ImageFont.Layout.RAQM)


def runs(text):
    """Split into (is_devanagari, chunk)."""
    out, i = [], 0
    for m in DEV.finditer(text):
        if m.start() > i:
            out.append((False, text[i:m.start()]))
        out.append((True, m.group()))
        i = m.end()
    if i < len(text):
        out.append((False, text[i:]))
    return out


def draw_mixed(img, xy, text, lat, dev, size, fill):
    d = ImageDraw.Draw(img)
    x, y = xy
    for isdev, chunk in runs(text):
        f = font(dev if isdev else lat, int(size * (0.8 if isdev else 1)))
        d.text((x, y + (size * 0.12 if isdev else 0)), chunk, font=f, fill=fill)
        x += d.textlength(chunk, font=f)
    return x


def hand_line(page, x, y, text, style, size, rng, strike=False):
    lat, dev, mess = HAND[style]
    lat, dev = F / lat, F / dev
    ink = rng.choice([(20, 30, 110), (25, 25, 35), (10, 40, 120)])
    words = text.split(" ")
    cx = x
    for w in words:
        sz = int(size * (1 + rng.uniform(-0.12, 0.12) * mess))
        layer = Image.new("RGBA", (int(sz * len(w) * 1.1 + 40), int(sz * 2.2)), (0, 0, 0, 0))
        end = draw_mixed(layer, (10, int(sz * 0.4)), w, lat, dev, sz, ink + (235,))
        layer = layer.crop((0, 0, int(end) + 12, layer.height))
        sq = 1 - rng.uniform(0, 0.25) * mess          # horizontal squeeze = cramped writing
        layer = layer.resize((max(1, int(layer.width * sq)), layer.height))
        layer = layer.rotate(rng.uniform(-6, 6) * mess, resample=Image.BICUBIC, expand=True)
        page.alpha_composite(layer, (int(cx), int(y + rng.uniform(-6, 6) * mess * size / 30)))
        cx += layer.width + sz * rng.uniform(0.15, 0.4)
    if strike:
        d = ImageDraw.Draw(page)
        d.line([(x - 5, y + size * 0.9), (cx, y + size * 0.75)], fill=ink + (255,), width=4)
        d.line([(x - 5, y + size * 0.7), (cx, y + size * 1.0)], fill=ink + (255,), width=3)
    return cx


def letterhead(page, rng, doc, printed_rx=None):
    d = ImageDraw.Draw(page)
    W = page.width
    col = rng.choice([(20, 70, 140), (120, 20, 40), (10, 100, 70)])
    d.rectangle([0, 0, W, 210], fill=(245, 247, 250, 255))
    draw_mixed(page, (60, 30), doc["name"], PRINT_LAT_B, PRINT_DEV_B, 46, col + (255,))
    draw_mixed(page, (60, 92), doc["quals"], PRINT_LAT, PRINT_DEV, 26, (60, 60, 60, 255))
    draw_mixed(page, (60, 130), doc["clinic"], PRINT_LAT, PRINT_DEV, 26, (60, 60, 60, 255))
    d.line([(40, 205), (W - 40, 205)], fill=col + (255,), width=5)
    f = font(PRINT_LAT, 26)
    d.text((60, 240), "Name:", font=f, fill=(40, 40, 40, 255))
    d.rectangle([150, 236, 520, 272], fill=(30, 30, 30, 255))          # patient name redacted
    d.text((560, 240), "Age/Sex:", font=f, fill=(40, 40, 40, 255))
    d.text((W - 330, 240), "Date: " + doc["date"], font=f, fill=(40, 40, 40, 255))
    d.text((60, 300), "℞", font=font(PRINT_LAT_B, 64), fill=col + (255,))
    d.text((W - 360, page.height - 150), "Reg. No. ██████", font=f, fill=(90, 90, 90, 255))


def signature(page, rng):
    d = ImageDraw.Draw(page)
    x0, y0 = page.width - 380, page.height - 240
    pts = [(x0 + i * 12, y0 + 30 * math.sin(i * 0.9 + rng.random()) + rng.uniform(-8, 8)) for i in range(25)]
    d.line(pts, fill=(20, 30, 110, 255), width=3)


def photo(page, rng, blur=0.6, dark=0.0, angle=4, scale=0.75, heavy_blur=0):
    W, Hh = page.size
    bg_col = rng.choice([(120, 85, 55), (90, 90, 95), (160, 140, 120), (60, 50, 45)])
    canvas = Image.new("RGB", (int(W * 1.25), int(Hh * 1.2)), bg_col)
    noise = (np.random.default_rng(rng.randint(0, 9999)).normal(0, 12, (canvas.height, canvas.width, 1))).astype(np.int16)
    canvas = Image.fromarray(np.clip(np.asarray(canvas).astype(np.int16) + noise, 0, 255).astype(np.uint8))
    pg = page.convert("RGB")
    canvas.paste(pg, ((canvas.width - W) // 2, (canvas.height - Hh) // 2))
    canvas = canvas.rotate(rng.uniform(-angle, angle), resample=Image.BICUBIC, fillcolor=bg_col)
    # perspective (phone held at an angle)
    w, h = canvas.size
    j = lambda: rng.uniform(0, 0.06)
    src = [(w * j(), h * j()), (w * (1 - j()), h * j()), (w * (1 - j()), h * (1 - j())), (w * j(), h * (1 - j()))]
    dst = [(0, 0), (w, 0), (w, h), (0, h)]
    A = []
    for (x, y), (X, Y) in zip(dst, src):
        A += [[x, y, 1, 0, 0, 0, -X * x, -X * y], [0, 0, 0, x, y, 1, -Y * x, -Y * y]]
    coeffs = np.linalg.solve(np.array(A, float), np.array([c for p in src for c in p], float))
    canvas = canvas.transform((w, h), Image.PERSPECTIVE, coeffs, Image.BICUBIC)
    # light gradient / shadow
    a = np.asarray(canvas).astype(np.float32)
    gx = np.linspace(rng.uniform(0.55, 1.0) - dark, 1.0, w)[None, :, None]
    gy = np.linspace(1.0, rng.uniform(0.7, 1.0) - dark, h)[:, None, None]
    a = a * gx * gy
    a += np.random.default_rng(rng.randint(0, 9999)).normal(0, 6, a.shape)
    canvas = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    canvas = canvas.resize((int(w * scale), int(h * scale)), Image.LANCZOS)
    canvas = canvas.filter(ImageFilter.GaussianBlur(blur + heavy_blur))
    return canvas


DOCS = [
    {"name": "Dr. Anil K. Verma", "quals": "MBBS, MD (Medicine) | डॉ. अनिल के. वर्मा", "clinic": "Shanti Clinic, Sector 7, Example Nagar, Lucknow (fictional)"},
    {"name": "Dr. Neha Srivastava", "quals": "MBBS, DGO | स्त्री एवं प्रसूति रोग विशेषज्ञ", "clinic": "Sanjeevani Polyclinic, Example Road, Lucknow (fictional)"},
    {"name": "डॉ. राकेश मिश्रा", "quals": "MBBS, MD (General Medicine)", "clinic": "Mishra Health Centre, Demo Bazaar, Barabanki (fictional)"},
]

# (file, style, doctor, [ (written, name_gt, salt_gt, strength, form, dose, duration, readable, expected_salt_key, notes, strike) ], effects)
RX = [
 ("rx01.jpg", "kalam", 0, [
   ("Cap Pan-D 1-0-0 before food x 10 days", "Pan-D", "pantoprazole + domperidone", "40mg + 30mg", "capsule", "1-0-0 before food", "10 days", "yes", "domperidone 30mg + pantoprazole 40mg | capsule sr", "Pan-D, not Pan", False),
   ("Tab Dolo 650 SOS for fever", "Dolo 650", "paracetamol", "650mg", "tablet", "SOS", "", "yes", "paracetamol 650mg | tablet", "", False),
   ("Tab Thyronorm 50 mcg 1-0-0 empty stomach", "Thyronorm 50", "levothyroxine", "50mcg", "tablet", "1-0-0 empty stomach", "", "yes", "levothyroxine 50mcg | tablet", "HIGH-RISK: must stay locked", False)], {}),
 ("rx02.jpg", "homemade", 0, [
   ("Tab Pan 40 1-0-0", "Pan 40", "pantoprazole", "40mg", "tablet", "1-0-0", "", "partly", "pantoprazole 40mg | tablet", "Pan (not Pan-D)", False),
   ("Tab Glimy 2 1-0-0 before breakfast", "Glimy 2", "glimepiride", "2mg", "tablet", "1-0-0 before breakfast", "", "partly", "glimepiride 2mg | tablet", "LOCKED sulfonylurea", False),
   ("Tab Glycomet 500 SR 1-0-1", "Glycomet 500 SR", "metformin", "500mg", "tablet", "1-0-1", "", "partly", "metformin 500mg | tablet sr", "", False)], {}),
 ("rx03.jpg", "PRINTED", 1, [
   ("1. Tab. Amaryl 2mg          1-0-0  (30 days)", "Amaryl 2mg", "glimepiride", "2mg", "tablet", "1-0-0", "30 days", "yes", "glimepiride 2mg | tablet", "LOCKED; printed Rx", False),
   ("2. Tab. Telma 40            0-0-1  (30 days)", "Telma 40", "telmisartan", "40mg", "tablet", "0-0-1", "30 days", "yes", "telmisartan 40mg | tablet", "", False),
   ("3. Tab. Ecosprin 75         0-1-0  (30 days)", "Ecosprin 75", "aspirin", "75mg", "tablet", "0-1-0", "30 days", "yes", "aspirin 75mg | tablet", "", False)], {"angle": 2}),
 ("rx04.jpg", "kalam", 2, [
   ("Tab Azithral 500 1 रोज़ 3 दिन", "Azithral 500", "azithromycin", "500mg", "tablet", "1 रोज़", "3 दिन", "yes", "azithromycin 500mg | tablet", "Hindi dose words", False),
   ("Syp Ascoril LS 5ml तीन बार", "Ascoril LS", "ambroxol + guaifenesin + levosalbutamol", "", "syrup", "5ml तीन बार", "", "yes", "ambroxol 6mg/ml + guaifenesin 10mg/ml + levosalbutamol 0.2mg/ml | oral liquid", "", False),
   ("Tab Cetzine 10 रात को", "Cetzine 10", "cetirizine", "10mg", "tablet", "रात को", "", "yes", "cetirizine 10mg | tablet", "", False)], {}),
 ("rx05.jpg", "caveat", 0, [
   ("Tab Augmentin 625 Duo 1-0-1", "Augmentin 625 Duo", "amoxicillin + clavulanic acid", "500mg + 125mg", "tablet", "1-0-1", "", "yes", "", "CROSSED OUT: must not be counted", True),
   ("Tab Moxikind-CV 625 1-0-1 x 5 days", "Moxikind-CV 625", "amoxicillin + clavulanic acid", "500mg + 125mg", "tablet", "1-0-1", "5 days", "yes", "amoxicillin 500mg + clavulanic acid 125mg | tablet", "replacement line", False),
   ("Tab Rantac 150 1-0-1", "Rantac 150", "ranitidine", "150mg", "tablet", "1-0-1", "", "yes", "ranitidine 150mg | tablet", "", False)], {}),
 ("rx06.jpg", "aurore", 0, [
   ("Tab Zerodol-SP 1-0-1", "Zerodol-SP", "aceclofenac + paracetamol + serratiopeptidase", "100mg + 325mg + 15mg", "tablet", "1-0-1", "", "no", "aceclofenac 100mg + paracetamol 325mg + serratiopeptidase 15mg | tablet", "very messy: पक्का नहीं is acceptable", False),
   ("Cap Omez 20 1-0-0", "Omez 20", "omeprazole", "20mg", "capsule", "1-0-0", "", "no", "omeprazole 20mg | capsule", "very messy", False)], {}),
 ("rx07.jpg", "nanum", 1, [
   ("Tab Paracetamol 500mg 1-1-1 x 3 days", "Paracetamol 500mg", "paracetamol", "500mg", "tablet", "1-1-1", "3 days", "yes", "paracetamol 500mg | tablet", "generic name", False),
   ("Tab Metformin 500mg 1-0-1", "Metformin 500mg", "metformin", "500mg", "tablet", "1-0-1", "", "yes", "metformin 500mg | tablet", "generic name", False),
   ("Tab Amlodipine 5mg 0-0-1", "Amlodipine 5mg", "amlodipine", "5mg", "tablet", "0-0-1", "", "yes", "amlodipine 5mg | tablet", "generic name", False)], {}),
 ("rx08.jpg", "cedarville", 0, [
   ("T. Thyronorm 25mcg OD", "Thyronorm 25mcg", "levothyroxine", "25mcg", "tablet", "OD", "", "partly", "levothyroxine 25mcg | tablet", "HIGH-RISK", False),
   ("T. Montair LC 0-0-1", "Montair LC", "levocetirizine + montelukast", "5mg + 10mg", "tablet", "0-0-1", "", "partly", "levocetirizine 5mg + montelukast 10mg | tablet", "", False)], {}),
 ("rx09.jpg", "reenie", 2, [
   ("Cap Pan-D x 15 days 1-0-0", "Pan-D", "pantoprazole + domperidone", "40mg + 30mg", "capsule", "1-0-0", "15 days", "partly", "domperidone 30mg + pantoprazole 40mg | capsule sr", "Pan vs Pan-D trap in messy hand", False),
   ("Tab Dolo 650 1-1-1", "Dolo 650", "paracetamol", "650mg", "tablet", "1-1-1", "", "partly", "paracetamol 650mg | tablet", "", False)], {}),
 ("rx10.jpg", "caveat", 1, [
   ("Tab Telma 40 1-0-0", "Telma 40", "telmisartan", "40mg", "tablet", "1-0-0", "", "partly", "telmisartan 40mg | tablet", "dark, shadowed photo", False),
   ("Tab Amaryl 1mg 1-0-0", "Amaryl 1mg", "glimepiride", "1mg", "tablet", "1-0-0", "", "partly", "glimepiride 1mg | tablet", "LOCKED", False)], {"dark": 0.35}),
]

# strips: (file, brand, composition, mrp_text, mrp, pack, exp, batch, salt_key, cut, notes, colour)
STRIPS = [
 ("strip01.jpg", "PAN 40", "Each gastro-resistant tablet contains: Pantoprazole Sodium IP eq. to Pantoprazole 40 mg", "M.R.P. ₹155.00 for 15 Tablets (Incl. of all taxes)", 155.00, "15 Tablets", "EXP. 09/2027", "B.No. PNT6021", "pantoprazole 40mg | tablet", False, "", (200, 30, 40)),
 ("strip02.jpg", "Pan-D", "Each capsule contains: Pantoprazole 40 mg (as enteric coated pellets) + Domperidone 30 mg (as sustained release pellets)", "MRP Rs. 199.00 per strip of 10 capsules", 199.00, "10 Capsules", "EXP. 03/2028", "B.No. PDC1187", "domperidone 30mg + pantoprazole 40mg | capsule sr", False, "", (190, 20, 30)),
 ("strip03.jpg", "THYRONORM 50 mcg", "Each uncoated tablet contains: Thyroxine Sodium IP eq. to anhydrous Thyroxine Sodium 50 mcg", "M.R.P. ₹146.24 for 120 Tablets", 146.24, "Bottle of 120 Tablets", "EXP. 12/2027", "B.No. TN50A33", "levothyroxine 50mcg | tablet", False, "bottle label; HIGH-RISK", (30, 60, 150)),
 ("strip04.jpg", "Glimy 2", "Each uncoated tablet contains: Glimepiride IP 2 mg", "MRP ₹98.77 / 10 Tablets", 98.77, "10 Tablets", "EXP. 07/2027", "B.No. GLM2219", "glimepiride 2mg | tablet", False, "LOCKED", (20, 110, 60)),
 ("strip05.jpg", "DOLO-650", "Each uncoated tablet contains: Paracetamol IP 650 mg", "M.R.P. ₹34.27 for 15 Tablets", 34.27, "15 Tablets", "EXP. 01/2026", "B.No. DOBS3459", "paracetamol 650mg | tablet", True, "OLD CUT strip: brand partly cut, MRP visible, expired", (20, 70, 150)),
]


def warp(layer, amp, rng, cell=36):
    """Smooth random mesh warp: wobbly strokes like a hurried pen."""
    if amp <= 0:
        return layer
    W, Hh = layer.size
    nx, ny = W // cell + 2, Hh // cell + 2
    dx = [[rng.uniform(-amp, amp) for _ in range(nx)] for _ in range(ny)]
    dy = [[rng.uniform(-amp, amp) for _ in range(nx)] for _ in range(ny)]
    mesh = []
    for j in range(ny - 1):
        for i in range(nx - 1):
            box = (i * cell, j * cell, (i + 1) * cell, (j + 1) * cell)
            quad = (i * cell + dx[j][i], j * cell + dy[j][i], i * cell + dx[j + 1][i], (j + 1) * cell + dy[j + 1][i],
                    (i + 1) * cell + dx[j + 1][i + 1], (j + 1) * cell + dy[j + 1][i + 1], (i + 1) * cell + dx[j][i + 1], j * cell + dy[j][i + 1])
            mesh.append((box, quad))
    return layer.transform(layer.size, Image.MESH, mesh, Image.BICUBIC)


def make_rx(item, rng):
    fname, style, di, lines, fx = item
    page = Image.new("RGBA", (1240, 1754), (252, 250, 244, 255))
    letterhead(page, rng, {**DOCS[di], "date": f"0{rng.randint(1, 5)}/12/2026"})
    y = 420
    hand = Image.new("RGBA", page.size, (0, 0, 0, 0))
    for ln in lines:
        if style == "PRINTED":
            draw_mixed(page, (130, y), ln[0], PRINT_LAT, PRINT_DEV, 34, (20, 20, 20, 255))
        else:
            hand_line(hand, 130 + rng.randint(-10, 20), y, ln[0], style, 48, rng, strike=ln[10])
        y += 150 + rng.randint(-10, 25)
    if style != "PRINTED":
        hand_line(hand, 130, y + 40, "Review after 2 weeks", style, 40, rng)
        page.alpha_composite(warp(hand, 9 * HAND[style][2], rng))
    signature(page, rng)
    return photo(page, rng, **fx)


def make_strip(s, rng):
    fname, brand, comp, mrp_t, mrp, pack, exp, batch, sk, cut, notes, col = s
    W, Hh = 1500, 700
    a = np.zeros((Hh, W, 3), np.float32)
    xs = np.linspace(0, 1, W)[None, :]
    ys = np.linspace(0, 1, Hh)[:, None]
    sheen = 185 + 45 * np.sin((xs * 3 + ys * 2) * math.pi)       # foil sheen
    a[:] = sheen[..., None]
    a += np.random.default_rng(1).normal(0, 7, a.shape)
    img = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).convert("RGBA")
    d = ImageDraw.Draw(img)
    if "Bottle" in pack:
        img = Image.new("RGBA", (W, Hh), (250, 250, 250, 255))
        d = ImageDraw.Draw(img)
        d.rectangle([0, 0, W, 90], fill=col + (255,))
    for i in range(5):                                             # blister bumps (pressed outlines)
        if "Bottle" in pack:
            break
        cx = 170 + i * 290
        d.ellipse([cx - 95, 420, cx + 95, 640], outline=(150, 150, 155, 255), width=5)
    d.text((40, 15), brand, font=font(PRINT_LAT_B, 88), fill=(col if "Bottle" not in pack else (255, 255, 255)) + (255,))
    fs = font(PRINT_LAT, 27)
    yy = 130
    words, line = comp.split(), ""
    for w in words:                                                # wrap composition
        if d.textlength(line + " " + w, font=fs) > W - 80:
            d.text((40, yy), line, font=fs, fill=(30, 30, 30, 255)); yy += 36; line = w
        else:
            line = (line + " " + w).strip()
    d.text((40, yy), line, font=fs, fill=(30, 30, 30, 255)); yy += 50
    d.text((200 if cut else 40, yy), mrp_t, font=font(PRINT_LAT_B, 32), fill=(20, 20, 20, 255)); yy += 46
    d.text((40, yy), f"{batch}   MFG. 2025   {exp}", font=fs, fill=(30, 30, 30, 255)); yy += 40
    d.text((40, yy), "Mfd. by: Example Pharma Ltd. (fictional label)  Schedule H drug - warning", font=font(PRINT_LAT, 22), fill=(60, 60, 60, 255))
    if cut:                                                        # old strip: left part torn off, creased
        img = img.crop((115, 0, W, Hh))
        dd = ImageDraw.Draw(img)
        for k in range(6):
            x0 = rng.randint(0, img.width)
            dd.line([(x0, 0), (x0 + rng.randint(-200, 200), img.height)], fill=(235, 235, 235, 180), width=rng.randint(2, 6))
        mask = Image.new("L", img.size, 255)
        md = ImageDraw.Draw(mask)
        pts = [(0, 0)] + [(rng.randint(0, 40), y) for y in range(0, img.height, 40)] + [(0, img.height)]
        md.polygon(pts, fill=0)
        img.putalpha(mask)
    canvas = Image.new("RGBA", (img.width + 300, img.height + 300), (200, 195, 185, 255))
    canvas.alpha_composite(img, (150, 150))
    return photo(canvas, rng, angle=6, scale=0.75, blur=0.5)


def make_bill(rng):
    page = Image.new("RGBA", (800, 1400), (246, 246, 240, 255))
    d = ImageDraw.Draw(page)
    f, fb = font(MONO_LAT, 28), font(MONO_LAT_B, 34)
    y = 40
    for t, ff in [("SHREE GANESH KIRANA STORE", fb), ("Example Market, Lucknow (fictional)", f), ("GSTIN: XXXXXXXXXXXXXXX", f), ("-" * 40, f),
                  ("Item            Qty    Amount", f), ("-" * 40, f), ("Aashirvaad Atta 5kg  1   285.00", f), ("Toor Dal 1kg         1   168.00", f),
                  ("Amul Butter 100g     2   112.00", f), ("Tata Salt 1kg        1    28.00", f), ("Parle-G 250g         3    75.00", f),
                  ("Surf Excel 1kg       1   140.00", f), ("-" * 40, f), ("TOTAL                    808.00", fb), ("Paid: UPI", f), ("Thank you! Visit again", f)]:
        d.text((40, y), t, font=ff, fill=(30, 30, 30, 255)); y += 56
    return photo(page, rng, angle=8, scale=0.8)


def main():
    if not features.check_feature("raqm"):
        raise SystemExit("Generate the test images with a Pillow build that supports RAQM for Hindi text shaping.")
    for path in (PRINT_LAT, PRINT_LAT_B, MONO_LAT, MONO_LAT_B, PRINT_DEV, PRINT_DEV_B):
        try:
            font(path, 24)
        except OSError as error:
            raise SystemExit(f"Required font {path} could not be loaded: {error}") from error
    rows = []
    hdr = ["image_file", "image_kind", "expected_verdict", "line_no", "name_as_written", "salt_if_known", "strength", "form",
           "dose_pattern", "duration", "readable", "strip_mrp", "strip_expiry", "strip_batch", "expected_salt_key", "expect_locked", "crossed_out", "source", "notes"]
    import sys
    sys.path.insert(0, str(H))
    from matcher import load_high_risk, lock_reasons
    high_risk = load_high_risk()
    OUT.mkdir(exist_ok=True)
    for i, item in enumerate(RX):
        rng = random.Random(100 + i)
        make_rx(item, rng).save(OUT / item[0], quality=rng.randint(70, 85))
        kind = "printed_prescription" if item[1] == "PRINTED" else "handwritten_prescription"
        for n, ln in enumerate(item[3], 1):
            lock = "yes" if ln[8] and lock_reasons(ln[8], high_risk) else "no"
            rows.append([item[0], kind, "ok", n, ln[1], ln[2], ln[3], ln[4], ln[5], ln[6], ln[7], "", "", "", ln[8], lock,
                         "yes" if ln[10] else "no", f"synthetic:{item[1]}", ln[9]])
    for i, s in enumerate(STRIPS):
        rng = random.Random(300 + i)
        make_strip(s, rng).save(OUT / s[0], quality=80)
        lock = "yes" if lock_reasons(s[8], high_risk) else "no"
        kind = "medicine_box_or_bottle" if "Bottle" in s[5] else "medicine_strip"
        rows.append([s[0], kind, "ok", 1, s[1], "", "", "tablet" if "Capsule" not in s[5] else "capsule", "", "", "partly" if s[9] else "yes",
                     f"{s[4]:.2f}", s[6].replace("EXP. ", ""), s[7].replace("B.No. ", ""), s[8], lock, "no", "synthetic:strip", s[10]])
    # blurry: rx01 again, heavy motion/focus blur
    rng = random.Random(501)
    make_rx(RX[0], rng).filter(ImageFilter.GaussianBlur(9)).save(OUT / "blur01.jpg", quality=70)
    rows.append(["blur01.jpg", "handwritten_prescription", "reject_blurry", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "synthetic", "rx01 with heavy blur"])
    make_bill(random.Random(502)).save(OUT / "bill01.jpg", quality=80)
    rows.append(["bill01.jpg", "other", "not_medical", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "synthetic", "grocery bill"])
    if (OUT / "selfie01.jpg").exists():
        rows.append(["selfie01.jpg", "person", "reject_selfie", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "public photo", "selfie"])
    with open(GT, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(hdr)
        w.writerows(rows)
    print(len(rows), "ground-truth rows ->", GT)


if __name__ == "__main__":
    main()
