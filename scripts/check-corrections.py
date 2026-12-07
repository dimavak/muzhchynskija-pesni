#!/usr/bin/env python3
"""Аўтаправерка новых правак тэксту з сайта па арыгінале (тамы V, VI, VIa Федароўскага).

Запускаецца з .github/workflows/apply-corrections.yml перад унясеннем правак, можна і рукамі:
    SUPABASE_SECRET_KEY=... python3 scripts/check-corrections.py [--dry]
    python3 scripts/check-corrections.py --input rows.json      # без Supabase, вынік у тэрмінал

Для кожнай новай праўкі тэксту (дзе выдзелены кавалак і ёсць прапанова) параўноўваюцца два
незалежныя прачытанні старонак кнігі з тэчкі originals/:
  * тэкставы пласт PDF з knihi.com (ABBYY FineReader), для тамоў V і VI;
  * Tesseract (pol+ita), для ўсіх трох тамоў (у VIa тэкставага пласта няма).
Кожнае прачытанне «галасуе»: бліжэй да яго тэкст з прапановай (за), цяперашні тэкст (супраць)
ці аднолькава (не ведае). Лацінка параўноўваецца як ёсць, кірыліца — праз грубую транслітарацыю
(шкілет), бо кніга запісаная лацінкай.

Вынік (поле auto_status):
  прынята      — хоць адно прачытанне за і ніводнага супраць; праўка становіцца «прынята»
                 і тым самым запускам трапляе ў PR;
  адхілена     — абодва прачытанні супраць і ніводнага за; праўка становіцца «адхілена»;
  незразумела  — астатняе; праўка застаецца «новая» для адміністратара, прычына ў auto_note.
Усё, што вырашана аўтаматычна, відаць у admin.html на ўкладцы «Аўтаправерка» з кнопкай адкату.
"""
import json, os, re, sys, unicodedata, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ORIG = ROOT / 'originals'
DRY = '--dry' in sys.argv
INPUT = sys.argv[sys.argv.index('--input') + 1] if '--input' in sys.argv else None
KEY = os.environ.get('SUPABASE_SECRET_KEY', '')

# ---------------------------------------------------------------- Supabase
def base_url():
    s = (ROOT / 'config.js').read_text(encoding='utf-8')
    m = re.search(r"url:\s*'([^']*)'", s[s.index('corrections:'):])
    return (m.group(1) if m else '').rstrip('/')

def req(method, path, body=None):
    h = {'apikey': KEY, 'Content-Type': 'application/json', 'Prefer': 'return=minimal'}
    if KEY.startswith('eyJ'):
        h['Authorization'] = 'Bearer ' + KEY
    r = urllib.request.Request(base_url() + path, method=method, headers=h,
                               data=json.dumps(body).encode() if body is not None else None)
    with urllib.request.urlopen(r, timeout=60) as resp:
        t = resp.read().decode()
        return json.loads(t) if t else None

def fetch_new():
    if INPUT:
        return json.loads(Path(INPUT).read_text(encoding='utf-8'))
    if not KEY:
        sys.exit('Няма SUPABASE_SECRET_KEY')
    q = 'status=eq.' + urllib.parse.quote('новая') + '&auto_status=is.null&order=id&limit=500'
    try:
        return req('GET', '/rest/v1/corrections?' + q)
    except urllib.error.HTTPError as e:
        body = e.read().decode(errors='replace')
        if 'auto_status' in body:
            print('::warning::У табліцы няма слупкоў аўтаправеркі: выканайце supabase/corrections-4-auto.sql у SQL Editor. Праверку прапускаю.')
            sys.exit(0)
        raise SystemExit(f'Supabase {e.code}: {body}')

def save(row_id, body):
    if DRY or INPUT:
        return
    req('PATCH', f'/rest/v1/corrections?id=eq.{row_id}', body)

# ---------------------------------------------------------------- песні сайта (каб ведаць том)
def load_songs():
    out = {}
    for sec, names in {'main': ['data.js', 'data-all.js'], '18': ['data-18.js', 'data-18-all.js']}.items():
        for n in names:
            p = ROOT / n
            if not p.exists():
                continue
            for line in p.read_text(encoding='utf-8').split('\n'):
                m = re.match(r'^window\.SONGS(?:_ALL)? = (\[.*\]);$', line)
                if m:
                    for s in json.loads(m.group(1)):
                        out.setdefault((sec, str(s['id'])), s)
    return out

VOLS = {'V': '5', 'VI': '6', 'VIa': '6a'}
_pages = {}
def pages(vol, reader):
    k = (vol, reader)
    if k not in _pages:
        p = ORIG / f'v{vol}.{reader}.json'
        _pages[k] = json.loads(p.read_text(encoding='utf-8')) if p.exists() else None
    return _pages[k]

# ---------------------------------------------------------------- нармалізацыя
ACC = re.compile('[̀́̂̆̄̃]')   # націскі і дыякрытыка-«даклады» (̀ ́ ̂ ̆ ̄ ̃)
APOS = re.compile("[’ʼ'`´ʹ]")

def flat(s):
    """Адзін радок, адны прабелы, адзін апостраф; без пераносаў з дэфісам."""
    s = unicodedata.normalize('NFC', s or '')
    s = re.sub(r'-\s*\n\s*', '', s)
    s = APOS.sub("'", s)
    s = re.sub(r'[„“”«»]', '"', s)
    return re.sub(r'\s+', ' ', s)

def lat_space(s):
    return flat(s)

def no_accents(s):
    return unicodedata.normalize('NFC', ACC.sub('', unicodedata.normalize('NFD', s)))

CYR = dict(zip('абвгґдеёжзійклмнопрстуўфхцчшщыьэюя',
               ['a', 'b', 'v', 'h', 'g', 'd', 'e', 'o', 'z', 'z', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p', 'r', 's', 't',
                'u', 'u', 'f', 'h', 'c', 'c', 's', 's', 'y', '', 'e', 'u', 'a']))

def skel_from_lat(s):
    s = no_accents(flat(s)).lower()
    s = s.replace('ŭ', 'u').replace('ō', 'o')
    for a, b in (('dż', 'dz'), ('dź', 'dz'), ('cz', 'c'), ('sz', 's'), ('rz', 'z'), ('ch', 'h'),
                 ('ł', 'l'), ('ż', 'z'), ('ź', 'z'), ('ć', 'c'), ('ś', 's'), ('ń', 'n'), ('ó', 'o'), ('w', 'v'),
                 ('ą', 'o'), ('ę', 'e'), ('š', 's'), ('č', 'c'), ('ž', 'z')):
        s = s.replace(a, b)
    s = re.sub(r'(?<=[a-z])i(?=[aeou])', '', s)      # bièlaja → belaja (мяккасць)
    s = re.sub(r'j(?=[aeou])', '', s)                # ja, je, ju → a, e, u
    return re.sub(r"[^a-z0-9 ]", '', s)

def skel_from_cyr(s):
    s = no_accents(flat(s)).lower()
    out = ''.join(CYR.get(ch, ch) for ch in s)
    return re.sub(r"[^a-z0-9 ]", '', out)

# ---------------------------------------------------------------- пошук і адлегласць
def best_page(texts, needle, hint):
    """Старонка, дзе кантэкст праўкі знаходзіцца найлепш (rapidfuzz, калі ёсць)."""
    try:
        from rapidfuzz import fuzz
        score = lambda t: fuzz.partial_ratio(needle, t)
    except ImportError:
        import difflib
        score = lambda t: difflib.SequenceMatcher(None, needle, t).find_longest_match(0, len(needle), 0, len(t)).size * 100 / max(1, len(needle))
    best, bi = -1, None
    for i, t in enumerate(texts):
        sc = score(t)
        if hint is not None and abs(i - hint) <= 3:
            sc += 0.5            # пры роўных — бліжэй да старонкі песні
        if sc > best:
            best, bi = sc, i
    return bi, best

def sub_dist(pat, text):
    """Найменшая колькасць правак, каб pat стаў нейкім кавалкам text (алгарытм Селерса). Вяртае (адлегласць, канец)."""
    prev = [0] * (len(text) + 1)
    for i, pc in enumerate(pat, 1):
        cur = [i] + [0] * len(text)
        for j, tc in enumerate(text, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (pc != tc))
        prev = cur
    j = min(range(len(prev)), key=prev.__getitem__)
    return prev[j], j

def vote(t, c, s):
    """Галас аднаго прачытання t (ужо нармалізаванага) за c (цяперашні тэкст) ці s (прапанова):
    'за', 'супраць', 'аднолькава' або None (не знайшлося), плюс кавалак, які прачытаў гэты чытач."""
    if not c or not s:
        return None, ''
    # звузіць да акна вакол кантэксту
    try:
        from rapidfuzz import fuzz
        al = fuzz.partial_ratio_alignment(c, t)
        lo, hi = max(0, al.dest_start - 30), min(len(t), al.dest_end + 30)
    except ImportError:
        lo, hi = 0, len(t)
    win = t[lo:hi]
    dc, end_c = sub_dist(c, win)
    ds, end_s = sub_dist(s, win)
    if min(dc, ds) > max(4, 0.3 * min(len(c), len(s))):
        return None, ''
    end = end_s if ds < dc else end_c
    seen = win[max(0, end - len(c) - 5):end]
    if ds < dc:
        return 'за', seen
    if dc < ds:
        return 'супраць', seen
    return 'аднолькава', seen

# ---------------------------------------------------------------- правілы
CONFUSABLE = re.compile(r'[łlìíi;j]|uo|ŭō|ŭo|uō')

def changed_part(a, b):
    i = 0
    while i < min(len(a), len(b)) and a[i] == b[i]:
        i += 1
    j = 0
    while j < min(len(a), len(b)) - i and a[-1 - j] == b[-1 - j]:
        j += 1
    return a[i:len(a) - j], b[i:len(b) - j]

def check(c, songs):
    if c.get('kind') != 'text' or not c.get('quote') or not c.get('suggestion') or c.get('script') not in ('lat', 'cyr'):
        return 'незразумела', 'няма выдзеленага тэксту і прапановы: правяраць няма з чым', {}
    q, sg = c['quote'], c['suggestion']
    if q.count('\n') != sg.count('\n'):
        return 'незразумела', 'мяняецца колькасць радкоў', {}
    if len(q) > 80 or len(sg) > 80:
        return 'незразумела', 'вялікая змена (больш за 80 знакаў)', {}
    a, b = changed_part(flat(q), flat(sg))
    if len(a) > 25 or len(b) > 25:
        return 'незразумела', 'вялікая змена (больш за 25 знакаў запар)', {}
    if re.search(r'\d', b) and not re.search(r'\d', a):
        return 'незразумела', 'у прапанове з’явіліся лічбы', {}
    if c['script'] == 'cyr' and re.search('[a-zA-Z]', sg):
        return 'незразумела', 'лацінскія літары ў кірыліцы', {}
    song = songs.get((c.get('section') or 'main', str(c.get('song_id'))))
    if not song:
        return 'незразумела', 'песня не знойдзена', {}
    vol = VOLS.get(song.get('vol'))
    if not vol:
        return 'незразумела', 'невядомы том', {}

    before, after = c.get('context_before') or '', c.get('context_after') or ''
    cur = before + q + after
    if c['script'] == 'lat':
        accent_only = no_accents(flat(q)) == no_accents(flat(sg))
    else:
        if skel_from_cyr(q) == skel_from_cyr(sg):
            return 'незразумела', 'змена ў кірыліцы, якую па лацінцы кнігі не праверыш (націск, мяккі знак, апостраф…)', {}
        accent_only = False
        cur_sk = skel_from_cyr(cur)
    confusable = bool(CONFUSABLE.search(a + b)) and c['script'] == 'lat'

    # кантэксты для галасавання: блізкі (30 знакаў з абодвух бакоў) і толькі свой радок
    # (Tesseract чытае дзве калонкі кнігі ўперамешку, таму праз мяжу радка ў яго кантэкст рвецца)
    line_b, line_a = before.split('\n')[-1], after.split('\n')[0]
    sp_piece = lat_space if c['script'] == 'lat' else skel_from_cyr
    variants = []
    for b0, a0 in ((sp_piece(before)[-30:], sp_piece(after)[:30]), (sp_piece(line_b)[-30:], sp_piece(line_a)[:30])):
        nc, ns = b0 + sp_piece(q) + a0, b0 + sp_piece(sg) + a0
        if (nc, ns) not in variants:
            variants.append((nc, ns))
    needle_cur = lat_space(cur) if c['script'] == 'lat' else cur_sk

    readers, page_found = {}, None
    for reader in ('abbyy', 'tess'):
        texts = pages(vol, reader)
        if not texts:
            continue
        page_texts = [lat_space(t) if c['script'] == 'lat' else skel_from_lat(t) for t in texts]
        if page_found is None:
            hint = song.get('page')
            pi, sc = best_page(page_texts, needle_cur, None if hint is None else int(hint))
            if pi is None or sc < 60:
                pi2, sc2 = best_page(page_texts, variants[-1][0], None if hint is None else int(hint))
                if sc2 >= 75:
                    pi, sc = pi2, sc2
            if pi is None or sc < 60:
                readers[reader] = {'vote': None}
                continue
            page_found = pi
        pi = page_found       # нумарацыя старонак PDF аднолькавая ў абодвух чытачоў
        # кантэкст можа перайсці на суседнюю старонку
        joined = (page_texts[pi - 1][-300:] + ' ' if pi > 0 else '') + page_texts[pi] + ' ' + (page_texts[pi + 1][:300] if pi + 1 < len(page_texts) else '')
        v, seen = None, ''
        for nc, ns in variants:
            v, seen = vote(joined, nc, ns)
            if v is not None:
                break
        if reader == 'tess' and accent_only and v is not None:
            # Tesseract часта губляе цяжкі націск (à, è, ì): верым яму, толькі калі ён націск бачыць
            has_acc = lambda x: no_accents(x) != x
            if (v == 'за') != has_acc(b) and v != 'аднолькава':
                v = 'аднолькава'
        readers[reader] = {'vote': v, 'pdf_page': pi + 1, 'seen': seen[-160:]}

    votes = [r['vote'] for r in readers.values()]
    pro, con = votes.count('за'), votes.count('супраць')
    found = [r for r in votes if r is not None]
    names = {'abbyy': 'ABBYY', 'tess': 'Tesseract'}
    summary = ', '.join(f"{names[k]}: {r['vote'] or 'не знайшоў'}" for k, r in readers.items()) or 'арыгінала няма'
    readers['vol'] = vol
    if pro >= 1 and con == 0:
        if confusable and pro < 2 and len(found) >= 1 and readers.get('tess', {}).get('vote') != 'за' and 'abbyy' in readers:
            return 'незразумела', f'літары, якія OCR часта блытае (ł/ì/l/;/j, uo), а пацвярджае толькі адно прачытанне ({summary})', readers
        return 'прынята', f'арыгінал пацвярджае прапанову ({summary})', readers
    if con >= 2 and pro == 0:
        return 'адхілена', f'у арыгінале так, як цяпер на сайце ({summary})', readers
    if not found:
        return 'незразумела', f'месца ў арыгінале не знайшлося ({summary})', readers
    if con and not pro:
        return 'незразумела', f'арыгінал хутчэй за цяперашні тэкст, але гэта пацвярджае толькі адно прачытанне ({summary})', readers
    if pro and con:
        return 'незразумела', f'прачытанні не згодныя ({summary})', readers
    return 'незразумела', f'па арыгінале розніцы не відаць ({summary})', readers

def main():
    songs = load_songs()
    rows = fetch_new()
    stat = {'прынята': 0, 'адхілена': 0, 'незразумела': 0}
    lines = []
    for c in rows:
        try:
            st, note, readers = check(c, songs)
        except Exception as e:      # адна дрэнная праўка не павінна спыняць астатнія
            st, note, readers = 'незразумела', f'памылка праверкі: {e}', {}
        stat[st] += 1
        body = {'auto_status': st, 'auto_note': note, 'auto_data': readers,
                'auto_at': datetime.now(timezone.utc).isoformat()}
        if st in ('прынята', 'адхілена'):
            body['status'] = st
        save(c['id'], body)
        lines.append(f"- #{c['id']} № {c.get('song_id')}: **{st}**: {note}. «{(c.get('quote') or '')[:60]}» → «{(c.get('suggestion') or '')[:60]}»")
    md = ['### Аўтаправерка новых правак', '',
          f"Праверана: {len(rows)}. Прынята: {stat['прынята']}, адхілена: {stat['адхілена']}, засталося адміністратару: {stat['незразумела']}.", ''] + lines
    print('\n'.join(md))
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf-8') as f:
            f.write('\n'.join(md) + '\n\n')

if __name__ == '__main__':
    main()
