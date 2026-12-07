# Арыгінал для аўтаправеркі правак

Тэкст старонак тамоў V, VI і VIa *Lud białoruski na Rusi Litewskiej* (PDF з [knihi.com](https://knihi.com/Michal_Fiedarouski/Lud_bialoruski_na_Rusi_Litewskiej_zip.html)),
па якім `scripts/check-corrections.py` правярае праўкі наведвальнікаў. Па адным JSON-спісе на том і чытача,
радкі ідуць у парадку старонак PDF:

| Файл | Што ў ім |
|---|---|
| `v5.abbyy.json`, `v6.abbyy.json` | тэкставы пласт PDF (ABBYY FineReader) |
| `v5.tess.json`, `v6.tess.json`, `v6a.tess.json` | Tesseract 5 (`pol+ita`) па выявах старонак; у VIa тэкставага пласта няма |

Два незалежныя прачытанні патрэбныя, бо кожнае OCR памыляецца па-свойму: ABBYY лепш бачыць націскі (à, è, ì),
Tesseract часта іх губляе, затое інакш блытае ł/ì/l. Сабраць нанова: `python3 scripts/build-originals.py <тэчка з PDF>`.
