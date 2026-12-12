#!/usr/bin/env python3
"""Build the gallery site: a thumbnail and a search entry for every downloaded image.

    python3 build_site.py [--workers N] [--force]

Reads images/ on the portable drive and writes the site to site/ next to it
(E:\\github_project\\azurlane\\site). Preview it with
`python3 -m http.server -d /mnt/e/github_project/azurlane/site 8000` and publish it to
GitHub Pages with `python3 publish.py site`.

The page code is in this repository's site/ folder. The site shows small WebP thumbnails
from GitHub Pages and loads each full-size image through jsDelivr from the `images`
branch, pinned to the branch's newest commit, so run `python3 publish.py images` first.
Images that are not on that commit are listed, and the site shows them without a
full-size version.

The filters and the Chinese names come from the Azur Lane Wiki's ship and skin tables and
BWIKI's 舰船名称对照表 (one BWIKI request). Each build fetches them again and saves them next
to images/, so a build without network uses the last copy.
"""
import argparse
import datetime
import hashlib
import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata
from concurrent.futures import ProcessPoolExecutor

from PIL import Image

from scraper import CAPTIONS_NAME, DEFAULT_OUT_DIR, MANIFEST_NAME, api_get, bwiki_get, drive_problem, local_path

REPO = os.path.dirname(os.path.abspath(__file__))
PAGE_DIR = os.path.join(REPO, 'site')          # index.html, app.js, style.css, favicon.svg
SITE_FOLDER = 'site'                           # written next to images/ on the drive
CACHE_NAME = '.site_cache.json'                # next to images/: sizes of images already done
IMAGES_BRANCH = 'images'
IMAGE_EXTS = ('.png', '.jpg', '.jpeg', '.gif', '.webp')
# Rows on the site are about 200 px high, so 360 px stays sharp on high-density screens.
THUMB_BOX = (720, 360)
THUMB_QUALITY = 72
# BWIKI story maps can be large; they are still ordinary images from the wikis.
Image.MAX_IMAGE_PIXELS = 400_000_000

# Collection folders in the order the site lists them, with their English and Chinese
# labels. Folders not named here follow, labelled with their folder name.
CATEGORIES = {
    'paintings': ('Ship paintings', '舰船立绘'),
    'story': ('Story CGs', '剧情CG'),
    'loading screens': ('Loading screens', '加载图'),
    'backgrounds': ('Skin backgrounds', '皮肤背景'),
    'artwork': ('Artwork', '插画'),
    'sirens': ('Sirens', '塞壬'),
    'comics': ('Comics', '漫画'),
    'juustagram': ('Juustagram', 'Juustagram'),
    'banners': ('Event banners', '活动横幅'),
    'bwiki/story': ('BWIKI · Story maps & CGs', 'BWIKI · 剧情地图/关卡背景/CG'),
    'bwiki/loading screens': ('BWIKI · Login screens', 'BWIKI · 登录界面/过场图'),
    'bwiki/special backgrounds': ('BWIKI · Special backgrounds', 'BWIKI · 特殊背景'),
    'bwiki/early wallpapers': ('BWIKI · Early wallpapers', 'BWIKI · 早期碧蓝壁纸'),
    'bwiki/update screens': ('BWIKI · Update screens', 'BWIKI · 各服登录加载图'),
    'bwiki/raising project': ('BWIKI · Raising project', 'BWIKI · 养成计划'),
}

# ---- ship data for the filters, after BWIKI's 舰船图鉴 page ----
# The Azur Lane Wiki's `ships` and `ship_skins` tables give each ship's type, rarity and
# faction and each skin's theme. BWIKI's 舰船名称对照表 gives the Chinese names players use
# where the CN server shows a code name (it calls Akagi 凰; BWIKI and players say 赤城).
WIKI_CACHE_NAME = '.wiki_data.json'            # next to images/: the last tables fetched
CARGO_LIMIT = 500                              # rows per cargoquery request
CODENAME_PAGE = '舰船名称对照表'
UNRELEASED_TITLE = '未实装的舰娘'
# ships whose gallery page has another name than their row in the wiki's ship table
SHIP_ALIASES = {'Kaga (Battleship)': 'Kaga(BB)'}

# Filter keys are '<row>.<option>'. Within a row any selected option matches; every row
# with a selection must match. Options are (id, English, Chinese).
GROUP_OPTIONS = [('retrofit', 'Retrofit', '改造'), ('oath', 'Oath', '誓约'), ('research', 'Research', '方案'),
                 ('meta', 'META', 'META'), ('collab', 'Collab', '联动'), ('special', 'µ / Little', '特殊')]
SHIP_GROUPS = {'Research': 'research', 'META': 'meta', 'Collab': 'collab', 'Child': 'special'}
TYPE_OPTIONS = [('vanguard', 'Vanguard', '前排先锋'), ('main', 'Main fleet', '后排主力'),
                ('dd', 'Destroyer', '驱逐'), ('cl', 'Light cruiser', '轻巡'), ('ca', 'Heavy cruiser', '重巡'),
                ('cb', 'Large cruiser', '超巡'), ('bc', 'Battlecruiser', '战巡'), ('bb', 'Battleship', '战列'),
                ('bbv', 'Aviation battleship', '航战'), ('cv', 'Carrier', '航母'), ('cvl', 'Light carrier', '轻航'),
                ('bm', 'Monitor', '重炮'), ('ar', 'Repair ship', '维修'), ('ss', 'Submarine', '潜艇'),
                ('ssv', 'Submarine carrier', '潜母'), ('ae', 'Munition ship', '运输'), ('sail', 'Sailing frigate', '风帆')]
# the wiki's types (and retrofit types) -> (type, fleet)
TYPE_OF = {
    'Destroyer': ('dd', 'vanguard'), 'Guided-Missile Destroyer': ('dd', 'vanguard'),
    'Light Cruiser': ('cl', 'vanguard'), 'Heavy Cruiser': ('ca', 'vanguard'), 'Large Cruiser': ('cb', 'vanguard'),
    'Munition Ship': ('ae', 'vanguard'), 'Sailing Frigate (Vanguard)': ('sail', 'vanguard'),
    'Battlecruiser': ('bc', 'main'), 'Battleship': ('bb', 'main'), 'Aviation Battleship': ('bbv', 'main'),
    'Aircraft Carrier': ('cv', 'main'), 'Light Aircraft Carrier': ('cvl', 'main'), 'Monitor': ('bm', 'main'),
    'Repair Ship': ('ar', 'main'), 'Sailing Frigate (Main)': ('sail', 'main'),
    'Submarine': ('ss', None), 'Submarine Carrier': ('ssv', None), 'Sailing Frigate (Submarine)': ('sail', None),
}
RARITY_OPTIONS = [('n', 'Normal', '普通'), ('r', 'Rare', '稀有'), ('sr', 'Elite', '精锐'), ('ssr', 'Super Rare', '超稀有'),
                  ('ur', 'Ultra Rare', '海上传奇'), ('pr', 'Priority', '最高方案'), ('dr', 'Decisive', '决战方案')]
RARITY_OF = {'Normal': 'n', 'Rare': 'r', 'Elite': 'sr', 'Super Rare': 'ssr', 'Ultra Rare': 'ur',
             'Priority': 'pr', 'Decisive': 'dr'}
# the wiki's nationalities in the order BWIKI lists them -> Chinese name (and a shorter English
# one). Collab nations are marked from the ships' group; nations not named here are added
# at the end with their wiki name.
FACTIONS = {
    'Eagle Union': '白鹰', 'Royal Navy': '皇家', 'Sakura Empire': '重樱', 'Iron Blood': '铁血',
    'Dragon Empery': '东煌', 'Sardegna Empire': '撒丁帝国', 'Northern Parliament': '北方联合',
    'Iris Libre': '自由鸢尾', 'Vichya Dominion': '维希教廷', 'Kingdom of Tulipa': '郁金王国',
    'Liga de Pedrería': '晶环联盟', 'META': 'META', 'Universal': '其他', 'Tempesta': '飓风',
    'Neptunia': '海王星', 'Bilibili': '哔哩哔哩', 'Utawarerumono': '传颂之物', 'KizunaAI': '绊爱',
    'Hololive': 'Hololive', 'Venus Vacation': '维纳斯假期', 'The Idolmaster': '偶像大师', 'SSSS': 'SSSS',
    'Atelier Ryza': '莱莎的炼金工房', 'Senran Kagura': '闪乱神乐', 'To LOVE-Ru': '出包王女',
    'BLACK★ROCK SHOOTER (Nation)': ('黑岩射手', 'BLACK★ROCK SHOOTER'), 'Atelier Yumia': '优米雅的炼金工房',
    'Danmachi': '地城邂逅', 'Date A Live': '约会大作战', '2.5 Dimensional Seduction': '2.5次元的诱惑',
    'NieR:Automata': '尼尔：自动人形',
}
SKIN_OPTIONS = [('default', 'Default', '原皮'), ('l2d', 'Live2D', '动态'), ('summer', 'Swimsuit', '泳装'),
                ('spring', 'Spring Festival', '春节'), ('party', 'Party', '派对'), ('school', 'School', '校园'),
                ('maid', 'Maid', '女仆'), ('bunny', 'Bunny', '兔女郎'), ('newyear', 'New Year', '新年'),
                ('halloween', 'Halloween', '万圣节'), ('christmas', 'Christmas', '圣诞'), ('casual', 'Casual', '休闲'),
                ('home', 'Home relaxation', '居家'), ('sport', 'Sport', '运动'), ('racequeen', 'Race queen', '赛车女郎'),
                ('festival', 'Festival', '祭典'), ('travel', 'Travel', '旅行'), ('hospital', 'Hospital', '医院'),
                ('rpg', 'RPG', 'RPG'), ('themepark', 'Theme park', '游乐园'), ('idol', 'Idol', '偶像'),
                ('hotsprings', 'Hot springs', '温泉')]
# the wiki's skin categories ('Collab/Summer2' is Collab and Summer) -> filter key
SKIN_CATEGORY = {'Kai': 'g.retrofit', 'Wedding': 'g.oath', 'Summer': 's.summer', 'Spring': 's.spring',
                 'Party': 's.party', 'School': 's.school', 'Maid': 's.maid', 'Bunny': 's.bunny',
                 'New Year': 's.newyear', 'Halloween': 's.halloween', 'Christmas': 's.christmas',
                 'Casual': 's.casual', 'Home Relaxation': 's.home', 'Sport': 's.sport', 'RaceQueen': 's.racequeen',
                 'Festival': 's.festival', 'Travel': 's.travel', 'Hospital': 's.hospital', 'RPG': 's.rpg',
                 'Theme Park': 's.themepark', 'Idol': 's.idol', 'Hot Springs': 's.hotsprings'}
# the gallery tabs that are not named skins: their keys, Chinese names and the category of
# their (unnamed) row in ship_skins
SPECIAL_SKINS = {'Default': ('s.default', '原皮', 'Original'), 'Retrofit': ('g.retrofit', '改造', 'Kai'),
                 'Wedding': ('g.oath', '誓约', 'Wedding')}
FACTIONS_ZH = {nation: (names[0] if isinstance(names, tuple) else names) for nation, names in FACTIONS.items()}
FILTER_ROWS = [('g', 'Group', '分组', GROUP_OPTIONS), ('t', 'Type', '类型', TYPE_OPTIONS),
               ('r', 'Rarity', '稀有度', RARITY_OPTIONS), ('f', 'Faction', '阵营', None),
               ('s', 'Skin', '皮肤', SKIN_OPTIONS)]


def natural_key(text):
    return [int(part) if part.isdigit() else part for part in re.split(r'(\d+)', text.casefold())]


def image_id(path):
    return hashlib.sha1(path.encode('utf-8')).hexdigest()[:16]


def thumb_path(site_dir, path):
    """Where an image's thumbnail goes; the site derives the same path from the id."""
    ident = image_id(path)
    return os.path.join(site_dir, 't', ident[:2], ident + '.webp')


def load_json(path, default):
    try:
        with open(path, encoding='utf-8') as file:
            return json.load(file)
    except FileNotFoundError:
        return default


def find_images(images_dir):
    """Paths of every image under images_dir, relative to it and with '/'."""
    found = []
    for folder, dirs, files in os.walk(images_dir):
        dirs[:] = [d for d in dirs if not d.startswith('.')]
        for name in files:
            if name.lower().endswith(IMAGE_EXTS):
                found.append(os.path.relpath(os.path.join(folder, name), images_dir).replace(os.sep, '/'))
    return found


def manifest_details(images_dir):
    """{path: details} from the scraper's manifests: ship, skin and variant of each
    painting, the wiki file each image came from, and BWIKI captions."""
    details = {}
    manifest = load_json(os.path.join(images_dir, MANIFEST_NAME), {})
    galleries = manifest.get('galleries', {})
    for key, path in manifest.get('files', {}).items():
        owner, wiki_file = key.split('|', 1)
        entry = {'f': wiki_file}
        if not owner.startswith('@'):
            entry['n'] = owner
            for position, painting in enumerate(galleries.get(owner, {}).get('paintings', [])):
                if painting['wiki_file'] == wiki_file:
                    entry['k'] = painting['skin']
                    entry['order'] = position
                    if not painting['is_main']:
                        entry['v'] = painting['variant']
                    break
        details[path] = entry

    bwiki_dir = os.path.join(images_dir, 'bwiki')
    for key, path in load_json(os.path.join(bwiki_dir, MANIFEST_NAME), {}).get('files', {}).items():
        details[path] = {'f': key.split('|', 1)[1]}
    for inner_path, captions in load_json(os.path.join(bwiki_dir, CAPTIONS_NAME), {}).items():
        entry = details.setdefault('bwiki/' + inner_path, {})
        texts = list(dict.fromkeys(c['caption'] for c in captions if c.get('caption')))
        links = list(dict.fromkeys(link for c in captions for link in c.get('links', [])
                                   if link.startswith(('http://', 'https://'))))
        if texts:
            entry['x'] = ' / '.join(texts)
        if links:
            entry['l'] = links
    return details


def describe(path, details):
    """The search entry for one image, without its size."""
    parts = path.split('/')
    info = dict(details.get(path, {}))
    order = info.pop('order', 999)
    if len(parts) == 1:
        category, folders = 'paintings', []
        if 'n' not in info:
            # not in the manifest: the file name is <Ship>_<Skin>[_<Variant>].<ext>
            names = os.path.splitext(parts[0])[0].split('_')
            info.update(n=names[0], k=names[1] if len(names) > 1 else 'Default')
            if len(names) > 2:
                info['v'] = '_'.join(names[2:])
    else:
        depth = 2 if parts[0] == 'bwiki' and len(parts) > 2 else 1
        category, folders = '/'.join(parts[:depth]), parts[depth:-1]
        info['n'] = os.path.splitext(parts[-1])[0]
    entry = {'id': image_id(path), 'p': path, 'c': category}
    if folders:
        entry['g'] = ' / '.join(folders)
    entry.update(info)
    sort_key = (natural_key(entry['n']), order, natural_key(path)) if category == 'paintings' else natural_key(path)
    return entry, sort_key


def name_key(name):
    """Names compared without case, spaces and punctuation ("Pamiat' Merkuria")."""
    return re.sub(r'\W', '', name.casefold())


def slug(name):
    ascii_name = unicodedata.normalize('NFKD', name).encode('ascii', 'ignore').decode()
    return re.sub(r'[^a-z0-9]+', '-', ascii_name.casefold()).strip('-')


def cargo_rows(table, fields):
    rows, offset = [], 0
    while True:
        data = api_get(action='cargoquery', tables=table, fields=fields, limit=CARGO_LIMIT, offset=offset,
                       order_by='_ID')
        if 'error' in data:
            raise RuntimeError(data['error'].get('info'))
        page = [row['title'] for row in data['cargoquery']]
        rows += page
        if len(page) < CARGO_LIMIT:
            return rows
        offset += CARGO_LIMIT


def fetch_codenames():
    """{Chinese faction name: {code name: real name}} from BWIKI's 舰船名称对照表."""
    text = bwiki_get(action='parse', page=CODENAME_PAGE, prop='text')['parse']['text']
    if isinstance(text, dict):
        text = text['*']
    names = {}
    for faction, row in re.findall(r'<tr[^>]*data-particle-4="([^"]*)"[^>]*>(.*?)</tr>', text, re.S):
        cells = re.findall(r'<td[^>]*>(.*?)</td>', row, re.S)
        # the first title is the ship's page; ships not in the game yet have a placeholder
        # image titled 未实装的舰娘 and a title like "峰风（未实装的舰娘）"
        titles = re.findall(r'title="([^"（]+)', cells[1]) if len(cells) > 1 else []
        titles = [html.unescape(t).strip() for t in titles if t != UNRELEASED_TITLE]
        if not titles:
            continue
        code = html.unescape(re.sub(r'<[^>]+>', '', re.sub(r'<rt.*?</rt>', '', cells[0], flags=re.S))).strip()
        names.setdefault(html.unescape(faction), {})[code] = titles[0]
    if not names:
        raise RuntimeError('found no code names on the page')
    return names


def wiki_data(cache_path):
    """The wiki tables the filters are made from. A part that cannot be fetched comes from
    the copy saved by the last build."""
    cached = load_json(cache_path, {})
    data = dict(cached)
    parts = [
        ('ships', lambda: cargo_rows('ships', 'Name,CNName,Rarity,Nationality,Type,SubtypeRetro,ShipGroup')),
        ('skins', lambda: cargo_rows('ship_skins', 'ShipName,SkinNameEN,SkinNameTL,SkinNameCN,SkinNameCNTL,'
                                                   'SkinNameJPTL,SkinCategory,Live2D')),
        ('codenames', fetch_codenames),
    ]
    for part, fetch in parts:
        try:
            data[part] = fetch()
        except Exception as error:
            where = 'using the copy from {}'.format(cached.get('fetched')) if part in cached else 'leaving it out'
            print('Warning: could not fetch the wiki\'s {} ({}: {}); {}.'.format(part, type(error).__name__, error, where))
    if data != cached:
        data['fetched'] = datetime.date.today().isoformat()
        tmp = cache_path + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as file:
            json.dump(data, file, ensure_ascii=False)
        os.replace(tmp, cache_path)
    return data


def chinese_names(rows, codenames):
    """{ship: Chinese name}. The CN server's code names are replaced by the real names;
    µ, META and child versions ("Akagi µ", "Akagi-chan") take the real name of their ship."""
    by_name = {row['Name']: row for row in rows}

    def real(row):
        return codenames.get(FACTIONS_ZH.get(row['Nationality'], ''), {}).get(row['CNName'])

    names = {}
    for row in rows:
        name = real(row) or row['CNName']
        bases = [row['Name'][:i] for i, ch in enumerate(row['Name']) if ch in ' -' and row['Name'][:i] in by_name]
        if not real(row) and bases:
            base = by_name[bases[-1]]
            true = real(base) or base['CNName']
            codes = codenames.get(FACTIONS_ZH.get(base['Nationality'], ''), {})
            for code in [base['CNName']] + [c for c, r in codes.items() if r == true]:
                if code and code != true and code in name:
                    name = name.replace(code, true)
                    break
        if name:
            names[row['Name']] = name
    return names


def ship_keys(row):
    keys = []
    for raw in (row['Type'], row['SubtypeRetro']):
        if raw in TYPE_OF:
            kind, fleet = TYPE_OF[raw]
            keys += ['t.' + kind] + (['t.' + fleet] if fleet else [])
    if row['Rarity'] in RARITY_OF:
        keys.append('r.' + RARITY_OF[row['Rarity']])
    if row['Nationality']:
        keys.append('f.' + slug(row['Nationality']))
    if row['ShipGroup'] in SHIP_GROUPS:
        keys.append('g.' + SHIP_GROUPS[row['ShipGroup']])
    if 'µ' in row['Name'] or 'μ' in row['Name']:
        keys.append('g.special')
    return list(dict.fromkeys(keys))


def skin_lookup(rows):
    """{(ship key, skin key): row}, so a skin is found by any of its English names. The
    unnamed rows are the default, retrofit and oath tabs of the gallery."""
    special = {category: name for name, (_, _, category) in SPECIAL_SKINS.items()}
    table = {}
    for row in rows:
        names = [row[f] for f in ('SkinNameEN', 'SkinNameTL', 'SkinNameCNTL', 'SkinNameJPTL') if row.get(f)]
        for name in names or [special.get(row['SkinCategory'], '')]:
            if name:
                table.setdefault((name_key(row['ShipName']), name_key(name)), row)
    return table


def skin_details(skin, row):
    """(filter keys, Chinese name) of one skin."""
    keys, chinese = [], None
    if skin in SPECIAL_SKINS:
        key, chinese, _ = SPECIAL_SKINS[skin]
        keys.append(key)
    elif skin.startswith('Original Art'):
        chinese = '原画' + skin[len('Original Art'):]
    if row:
        if row.get('Live2D') not in (None, '', '0'):
            keys.append('s.l2d')
        for part in row['SkinCategory'].split('/'):
            key = SKIN_CATEGORY.get(re.sub(r'\d+$', '', part).strip())
            if key:
                keys.append(key)
        chinese = chinese or row.get('SkinNameCN') or None
    return list(dict.fromkeys(keys)), chinese


def add_ship_details(items, wiki):
    """Give paintings the Chinese name and filter keys of their skin, and return the
    index's ships ({ship: {z: Chinese name, a: filter keys}}) and filter rows."""
    rows = {name_key(row['Name']): row for row in wiki.get('ships', [])}
    chinese = chinese_names(wiki.get('ships', []), wiki.get('codenames', {}))
    skins = skin_lookup(wiki.get('skins', []))
    ships, used, missing = {}, set(), set()
    for item in items:
        if item['c'] != 'paintings':
            continue
        row = rows.get(name_key(SHIP_ALIASES.get(item['n'], item['n'])))
        if row is None:
            missing.add(item['n'])
        elif item['n'] not in ships:
            ships[item['n']] = {'z': chinese.get(row['Name']), 'a': ship_keys(row)}
            if not ships[item['n']]['z'] or ships[item['n']]['z'] == item['n']:
                del ships[item['n']]['z']
            used.update(ships[item['n']]['a'])
        skin = item.get('k', '')
        keys, skin_zh = skin_details(skin, skins.get((name_key(item['n']), name_key(skin))))
        if keys:
            item['a'] = keys
            used.update(keys)
        if skin_zh and skin_zh != skin:
            item['z'] = skin_zh

    collab = {row['Nationality'] for row in wiki.get('ships', []) if row['ShipGroup'] == 'Collab'}
    nations = list(FACTIONS) + sorted({row['Nationality'] for row in wiki.get('ships', [])} - set(FACTIONS))
    filters = []
    for row_id, english, chinese_label, options in FILTER_ROWS:
        if options is None:            # factions
            options = []
            for nation in nations:
                names = FACTIONS.get(nation, nation)
                zh, en = names if isinstance(names, tuple) else (names, nation)
                options.append((slug(nation), en, zh, nation in collab))
        found = []
        for option in options:
            key = row_id + '.' + option[0]
            if key in used:
                found.append(dict({'id': key, 'en': option[1], 'zh': option[2]},
                                  **({'x': 1} if len(option) > 3 and option[3] else {})))
        if found:
            filters.append({'id': row_id, 'en': english, 'zh': chinese_label, 'options': found})
    return ships, filters, missing


def has_alpha(img):
    return img.mode in ('RGBA', 'LA', 'PA') or (img.mode == 'P' and 'transparency' in img.info)


def make_thumb(task):
    """Write one thumbnail. Returns (path, width, height, error)."""
    path, source, target = task
    try:
        with Image.open(source) as img:
            width, height = img.size
            img.seek(0)                      # first frame of an animated GIF
            if img.mode not in ('RGB', 'RGBA'):
                img = img.convert('RGBA' if has_alpha(img) else 'RGB')
            img.thumbnail(THUMB_BOX, Image.Resampling.LANCZOS, reducing_gap=3.0)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            img.save(target + '.tmp', 'WEBP', quality=THUMB_QUALITY, method=4)
        os.replace(target + '.tmp', target)
        return path, width, height, None
    except Exception as error:               # a broken download should not stop the build
        return path, 0, 0, '{}: {}'.format(type(error).__name__, error)


def branch_files(remote):
    """The images branch's newest commit and the paths on it, read without its images."""
    env = dict(os.environ, GIT_NO_LAZY_FETCH='1')
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(['git', 'clone', '-q', '--bare', '--filter=blob:none', '--depth', '1', '--single-branch',
                        '--branch', IMAGES_BRANCH, remote, tmp], check=True, env=env)
        commit = subprocess.run(['git', '--git-dir', tmp, 'rev-parse', 'HEAD'], check=True, env=env,
                                stdout=subprocess.PIPE).stdout.decode().strip()
        listing = subprocess.run(['git', '--git-dir', tmp, 'ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', 'images'],
                                 check=True, env=env, stdout=subprocess.PIPE).stdout
    return commit, {os.fsdecode(p)[len('images/'):] for p in listing.split(b'\0') if p}


def repo_slug(remote):
    match = re.search(r'github\.com[:/](.+?)(?:\.git)?/?$', remote)
    if not match:
        sys.exit('Error: origin ({}) is not a GitHub repository'.format(remote))
    return match.group(1)


def copy_page(site_dir, version):
    for name in os.listdir(PAGE_DIR):
        source = os.path.join(PAGE_DIR, name)
        if not os.path.isfile(source):
            continue
        if name == 'index.html':
            with open(source, encoding='utf-8') as file:
                text = file.read().replace('__VERSION__', version)
            with open(os.path.join(site_dir, name), 'w', encoding='utf-8') as file:
                file.write(text)
        else:
            shutil.copyfile(source, os.path.join(site_dir, name))
    open(os.path.join(site_dir, '.nojekyll'), 'w').close()   # serve the files as they are


def remove_stale(site_dir, keep):
    """Delete files in site_dir that this build did not write (thumbnails of removed images)."""
    removed = 0
    for folder, dirs, files in os.walk(site_dir, topdown=False):
        for name in files:
            path = os.path.join(folder, name)
            if os.path.relpath(path, site_dir).replace(os.sep, '/') not in keep:
                os.remove(path)
                removed += 1
        if folder != site_dir and not os.listdir(folder):
            os.rmdir(folder)
    return removed


def main():
    parser = argparse.ArgumentParser(description='Build the gallery site from the downloaded images.')
    parser.add_argument('--workers', type=int, default=min(12, os.cpu_count() or 1),
                        help='number of thumbnails made in parallel (default: %(default)s)')
    parser.add_argument('--force', action='store_true', help='make every thumbnail again')
    args = parser.parse_args()

    images_dir = local_path(DEFAULT_OUT_DIR)
    problem = drive_problem(images_dir)
    if problem:
        sys.exit('Error: ' + problem)
    if not os.path.isdir(images_dir):
        sys.exit('Error: {} does not exist; run scraper.py first'.format(images_dir))
    drive_dir = os.path.dirname(images_dir)
    site_dir = os.path.join(drive_dir, SITE_FOLDER)
    cache_path = os.path.join(drive_dir, CACHE_NAME)

    remote = subprocess.run(['git', '-C', REPO, 'remote', 'get-url', 'origin'], check=True,
                            stdout=subprocess.PIPE).stdout.decode().strip()
    print('Reading the file list of the {} branch...'.format(IMAGES_BRANCH))
    commit, uploaded = branch_files(remote)

    print('Listing the images in {}...'.format(images_dir))
    paths = find_images(images_dir)
    details = manifest_details(images_dir)
    cache = {} if args.force else load_json(cache_path, {})
    entries, todo = {}, []
    for path in paths:
        source = os.path.join(images_dir, path)
        stat = os.stat(source)
        entry, sort_key = describe(path, details)
        entry['s'] = stat.st_size
        entries[path] = (sort_key, entry)
        known = cache.get(path)
        stamp = [stat.st_size, int(stat.st_mtime)]
        if known and known[:2] == stamp and os.path.exists(thumb_path(site_dir, path)):
            entry['w'], entry['h'] = known[2:]
        else:
            cache.pop(path, None)
            todo.append((path, source, thumb_path(site_dir, path)))

    failed = []
    if todo:
        print('Making {} thumbnails with {} workers...'.format(len(todo), args.workers))
        with ProcessPoolExecutor(args.workers) as pool:
            for done, (path, width, height, error) in enumerate(pool.map(make_thumb, todo, chunksize=8), 1):
                if error:
                    failed.append((path, error))
                else:
                    entries[path][1].update(w=width, h=height)
                    cache[path] = [entries[path][1]['s'], int(os.stat(os.path.join(images_dir, path)).st_mtime),
                                   width, height]
                if done % 250 == 0 or done == len(todo):
                    print('  {}/{}'.format(done, len(todo)))
        tmp = cache_path + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as file:
            json.dump({p: cache[p] for p in sorted(cache) if p in entries}, file, ensure_ascii=False)
        os.replace(tmp, cache_path)
    for path, _ in failed:
        del entries[path]

    order = list(CATEGORIES)
    present = sorted({entry['c'] for _, entry in entries.values()},
                     key=lambda c: (order.index(c) if c in order else len(order), natural_key(c)))
    # by collection, then by name; sort keys are only compared within one collection
    items = [entry for _, entry in sorted(entries.values(), key=lambda pair: (present.index(pair[1]['c']), pair[0]))]
    missing = [item['p'] for item in items if item['p'] not in uploaded]
    for item in items:
        if item['p'] not in uploaded:
            item['u'] = 0

    print('Reading the ship and skin lists of the wikis...')
    ships, filters, unknown = add_ship_details(items, wiki_data(os.path.join(drive_dir, WIKI_CACHE_NAME)))
    labels = {c: CATEGORIES.get(c, (c.split('/')[-1].capitalize(),) * 2) for c in present}
    index = {
        'repo': repo_slug(remote),
        'commit': commit,
        'generated': datetime.date.today().isoformat(),
        'categories': [{'id': c, 'en': labels[c][0], 'zh': labels[c][1]} for c in present],
        'filters': filters,
        'ships': ships,
        'items': items,
    }
    os.makedirs(os.path.join(site_dir, 'data'), exist_ok=True)
    text = json.dumps(index, ensure_ascii=False, separators=(',', ':'))
    with open(os.path.join(site_dir, 'data', 'index.json'), 'w', encoding='utf-8') as file:
        file.write(text)

    version = hashlib.sha1(text.encode('utf-8'))
    for name in sorted(os.listdir(PAGE_DIR)):
        with open(os.path.join(PAGE_DIR, name), 'rb') as file:
            version.update(file.read())
    copy_page(site_dir, version.hexdigest()[:10])
    keep = {'data/index.json', '.nojekyll'} | set(os.listdir(PAGE_DIR))
    keep |= {os.path.relpath(thumb_path(site_dir, item['p']), site_dir).replace(os.sep, '/') for item in items}
    removed = remove_stale(site_dir, keep)

    thumbs_mb = sum(os.path.getsize(os.path.join(site_dir, p)) for p in keep) / 1e6
    print('Wrote {} images to {} ({:.0f} MB; {} stale files removed).'.format(len(items), site_dir, thumbs_mb, removed))
    print('Filters: {} ships with wiki data{}.'.format(
        len(ships), '; not on the wiki\'s ship list: ' + ', '.join(sorted(unknown)) if unknown else ''))
    if missing:
        print('{} images are not on the {} branch yet, so the site has no full-size version of them. '
              'Run python3 publish.py images, then build again. For example:'.format(len(missing), IMAGES_BRANCH))
        print('\n'.join('  ' + p for p in missing[:10]))
    for path, error in failed:
        print('Could not read {}: {}'.format(path, error))
    print('Preview: python3 -m http.server -d {} 8000'.format(site_dir))
    print('Publish: python3 publish.py site')


if __name__ == '__main__':
    main()
