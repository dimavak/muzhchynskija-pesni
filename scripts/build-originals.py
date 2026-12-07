#!/usr/bin/env python3
"""Збірае originals/ для аўтаправеркі правак (scripts/check-corrections.py).

    python3 scripts/build-originals.py ШЛЯХ/да/тэчкі/з/PDF [патокі]

У тэчцы павінны быць PDF з knihi.com:
  Michal_Federowski.Lud_Bialoruski_na_Rusi_Litewskiej_5.pdf, …_6.pdf, …_6a.pdf
Патрэбныя: pip install pymupdf; tesseract з мовамі pol і ita (ita дае à, è, ì, ò, ù).
Для кожнага тома пішацца спіс тэкстаў старонак PDF па парадку:
  originals/v5.abbyy.json, v6.abbyy.json — тэкставы пласт PDF (ABBYY FineReader);
  originals/v5.tess.json, v6.tess.json, v6a.tess.json — Tesseract па выявах старонак.
"""
import json, os, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import pymupdf

SRC = Path(sys.argv[1])
THREADS = int(sys.argv[2]) if len(sys.argv) > 2 else os.cpu_count() or 2
OUT = Path(__file__).resolve().parent.parent / 'originals'
OUT.mkdir(exist_ok=True)

for v in ('5', '6', '6a'):
    doc = pymupdf.open(SRC / f'Michal_Federowski.Lud_Bialoruski_na_Rusi_Litewskiej_{v}.pdf')
    if v != '6a':     # у VIa тэкставага пласта няма
        json.dump([p.get_text() for p in doc], open(OUT / f'v{v}.abbyy.json', 'w'), ensure_ascii=False)
    tmp = Path(tempfile.mkdtemp())
    imgs = []
    for i, page in enumerate(doc):
        x = doc.extract_image(page.get_images()[0][0])
        fn = tmp / f'{i}.{x["ext"]}'
        fn.write_bytes(x['image'])
        imgs.append(fn)
    psm = '3' if v == '6a' else '4'    # VIa — развароты з дзвюх старонак
    def ocr(fn):
        r = subprocess.run(['tesseract', str(fn), '-', '-l', 'pol+ita', '--psm', psm], capture_output=True, text=True,
                           env={**os.environ, 'OMP_THREAD_LIMIT': '1'})
        return r.stdout
    with ThreadPoolExecutor(THREADS) as ex:
        tess = list(ex.map(ocr, imgs))
    json.dump(tess, open(OUT / f'v{v}.tess.json', 'w'), ensure_ascii=False)
    print(v, len(tess), 'старонак')
