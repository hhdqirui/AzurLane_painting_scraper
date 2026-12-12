"""Scrape Azur Lane ship paintings from the Azur Lane Wiki (azurlane.koumakan.jp).

Instead of driving a browser, this uses the wiki's MediaWiki API: a few queries list
every ship gallery, one request per changed gallery returns its rendered page, and
the original paintings are downloaded straight from the image server in parallel.

Every painting variant of every skin is saved (Default, Without BG, Censored, ...).
`--include` additionally downloads the artwork the wiki keeps outside the ship
galleries: story CGs, loading screens, comics and so on, each enumerated from a
wiki category. `--include bwiki` reads one page of the Chinese BWIKI instead.
Images that already exist in the output folder are skipped, so re-running the
scraper only downloads what is new.
"""
import argparse
import hashlib
import json
import os
import re
import string
import sys
import threading
import time
import unicodedata
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from html import unescape
from urllib.parse import quote, unquote, urljoin

import requests
from lxml import html
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

API_URL = 'https://azurlane.koumakan.jp/w/api.php'
GALLERY_SUFFIX = '/Gallery'
IMAGE_BASE_URL = 'https://azurlane.netojuu.com/images/'
# The wiki sits behind Anubis bot protection, which challenges browser-like user
# agents ("Mozilla/..."). A descriptive non-browser user agent is let through.
USER_AGENT = 'AzurLanePaintingScraper/2.0 (+https://github.com/hhdqirui/AzurLane_painting_scraper)'
# The wiki temporarily drops connections from clients that send too many requests,
# so API calls use little concurrency; images come from a separate server.
API_WORKERS = 3
API_BATCH_SIZE = 50
# The images are too many to keep in the repository, so they live on a portable drive.
# Written as a Windows path; under WSL it becomes /mnt/e/... (see local_path).
DEFAULT_OUT_DIR = r'E:\github_project\azurlane\images'
MANIFEST_NAME = 'manifest.json'
MANIFEST_VERSION = 1
MANIFEST_SAVE_INTERVAL = 25
DOWNLOAD_ATTEMPTS = 2
# this many failed requests in a row almost always means the wiki is blocking us
MAX_FAILURES_IN_A_ROW = 10
CATEGORY_LIMIT = 500

BWIKI_API_URL = 'https://wiki.biligame.com/blhx/api.php'
# BWIKI's firewall blocks a network after a few dozen API calls, so each run makes one or two
BWIKI_API_INTERVAL = 3
BWIKI_BLOCKED = ('BWIKI is rate-limiting this network (blocked by its security policy); '
                 'wait about 10 minutes and run again')
# headings of the BWIKI page and the folders their galleries are saved to
BWIKI_SECTIONS = {'剧情地图/关卡背景/CG': 'story', '登录界面/过场图': 'loading screens',
                  '特殊背景': 'special backgrounds', '早期碧蓝壁纸': 'early wallpapers',
                  '国服/国际服/日服登录加载图': 'update screens', '养成计划': 'raising project'}
BWIKI_LEAD_FOLDER = 'loading screens'   # the page opens with the current login screen
BWIKI_STORY_FOLDER = 'story'            # captions there name the story -> a folder per story
BWIKI_FOLDER_MAX = 60
CAPTIONS_NAME = 'captions.json'

# Artwork that is not a ship painting. Each collection becomes one folder in the
# output directory. Most are filled from the wiki categories listed here, which give
# the original image URLs directly, so no page has to be parsed. `bwiki` instead
# parses a single BWIKI page whose galleries hold the game's backgrounds and CGs.
COLLECTIONS = {
    'story': {
        'folder': 'story',
        'about': 'story CGs and their backgrounds, in a folder per story',
        'categories': ['Memory artwork', 'Memory backgrounds', 'Memories', 'Permanent Memories',
                       'Record Memories', 'Campaign Memories', 'Event Memories'],
        'group_by_story': True,
    },
    'loading': {
        'folder': 'loading screens',
        'about': 'event splash art and the faction update screens',
        'categories': ['Loading Screens', 'Update Screens'],
    },
    'comics': {
        'folder': 'comics',
        'about': 'the official comic strips',
        'categories': ['Comics', 'Manga and Anime'],
    },
    'juustagram': {
        'folder': 'juustagram',
        'about': 'in-game Juustagram posts',
        'categories': ['Juustagram'],
    },
    'backgrounds': {
        'folder': 'backgrounds',
        'about': 'the background layer shown behind skin paintings',
        'categories': ['Skin Backgrounds'],
    },
    'sirens': {
        'folder': 'sirens',
        'about': 'Siren artwork, chibis and icons',
        'categories': ['Sirens', 'Siren Chibi', 'Siren icons', 'Siren Shipyard icons'],
    },
    'artwork': {
        'folder': 'artwork',
        'about': 'gallery artwork, living area art and other one-off illustrations',
        'categories': ['Gallery Artwork', 'Living Area', 'Humans', 'Crescendo of Polaris Images'],
    },
    'banners': {
        'folder': 'banners',
        'about': 'event banners',
        'categories': ['Event banners', 'Permanent event banners', 'Event banners JP', 'Arcade banners'],
    },
    'icons': {
        'folder': 'icons',
        'about': 'ship, shipyard and chibi icons',
        'categories': ['Ship icons', 'Shipyard icons', 'Chibi icons'],
    },
    'collectibles': {
        'folder': 'collectibles',
        'about': 'album stickers, medallions, portrait frames and memory thumbnails',
        'categories': ['Commemorative Album stickers', 'Commemorative Album thumbnails', 'Medallions',
                       'Portrait frames', 'Memory thumbnails', 'Character Memory folders', 'Chat stickers'],
    },
    'bwiki': {
        'folder': 'bwiki',
        'about': 'story maps and CGs, login screens and special backgrounds from the Chinese BWIKI',
        'bwiki_page': '影画相关',
    },
}
# "art" is the drawn artwork, leaving out the comic strips as well as the icons
ART_COLLECTIONS = ('story', 'loading', 'backgrounds', 'sirens', 'artwork')
# `Memory A Rose on the High Tower CG 3.png` belongs to the story "A Rose on the High Tower"
STORY_RE = re.compile(r'Memory (.+?) (?:CG|Background|Sprite|Chibi)\b', re.IGNORECASE)
# keeps collection entries in the manifest apart from the `<ship>|<file>` painting entries
COLLECTION_KEY_PREFIX = '@'

HTML_COMMENT_RE = re.compile(r'<!--.*?(?:-->|$)', re.S)
# the parts of the BWIKI page that matter: headings, galleries and inline images
BWIKI_TOKEN_RE = re.compile(
    r'^(?P<eq>={2,6})[ \t]*(?P<heading>[^\n]+?)[ \t]*(?P=eq)[ \t]*$'
    r'|<gallery\b[^>]*>(?P<gallery>.*?)</gallery>'
    r'|\[\[[ \t]*(?:file|image|文件|图像)[ \t]*:[ \t]*(?P<link>[^|\]\n]+)', re.I | re.M | re.S)
# the name runs up to its extension, because one line reads `Bg_442.png<a href=...>`
BWIKI_LINE_RE = re.compile(r'^\s*(?:(?:file|image|文件|图像)\s*:\s*)?'
                           r'(?P<name>[^|<>\[\]{}\n]+?\.(?:png|jpe?g|gif|webp))(?=\s*(?:[|<]|$))(?P<rest>.*)$', re.I)
BWIKI_PREFIX_RE = re.compile(r'^\s*(?:file|image|文件|图像)\s*:', re.I)
# rendered file links look like `/blhx/文件:Bg_story_1.png` once unquoted
BWIKI_FILE_LINK_RE = re.compile(r'(?:文件|File):([^?#]+)$')
# options a gallery line may carry besides its caption
GALLERY_OPTION_RE = re.compile(r'^\s*(?:alt|link|page|lang|class)\s*=', re.I)
HREF_RE = re.compile(r'href\s*=\s*["\']([^"\']+)["\']', re.I)
URL_RE = re.compile(r'https?://[^\s<>"\'\[\]|]+', re.I)
BR_RE = re.compile(r'<br\s*/?>', re.I)
EXTERNAL_LINK_RE = re.compile(r'\[(?:https?:)?//[^\s\]]+(?:\s+([^\]]*))?\]', re.I)
WIKI_LINK_RE = re.compile(r'\[\[([^|\]]*)(?:\|([^\]]*))?\]\]')
TAG_RE = re.compile(r'<[^>]*>')
# editors' notes such as {{#info:与educate_tb_1.png一致，仅命名不同}}, shown as a hover icon
INFO_TEMPLATE_RE = re.compile(r'\{\{\s*#info\s*:[^{}]*\}\}', re.I)

PUNCTUATION_TABLE = str.maketrans('', '', string.punctuation)
WINDOWS_ILLEGAL_TABLE = str.maketrans('', '', '<>:"/\\|?*')

_thread_local = threading.local()
stop_event = threading.Event()
_bwiki_last_call = float('-inf')


class Cancelled(Exception):
    """Raised in worker threads after the user pressed Ctrl+C."""


class TooManyFailures(Exception):
    """Raised when so many requests fail in a row that continuing is pointless."""


def get_session():
    """Return a per-thread requests session that retries transient errors."""
    session = getattr(_thread_local, 'session', None)
    if session is None:
        session = requests.Session()
        session.headers['User-Agent'] = USER_AGENT
        # 520-524 are Cloudflare errors for when the image server behind it does not respond
        retry = Retry(total=3, backoff_factor=2, status_forcelist=(429, 500, 502, 503, 504, 520, 521, 522, 523, 524),
                      allowed_methods=('GET',), respect_retry_after_header=True)
        session.mount('https://', HTTPAdapter(max_retries=retry))
        _thread_local.session = session
    return session


def api_get(**params):
    params.update(format='json', formatversion='2')
    res = get_session().get(API_URL, params=params, timeout=(10, 30))
    res.raise_for_status()
    try:
        return res.json()
    except ValueError:
        raise RuntimeError('wiki API did not return JSON (blocked by bot protection?)') from None


def bwiki_get(**params):
    """Call the BWIKI API once. Main thread only.

    BWIKI sits behind a firewall (Tencent EdgeOne) that blocks a network for several
    minutes after a few dozen requests, and its block page comes back with HTTP 567
    or even 200. So calls are spaced out, nothing is retried (the session from
    get_session() would turn one slow parse into four requests), and a run that sees
    an error makes no further BWIKI calls.
    """
    global _bwiki_last_call
    delay = _bwiki_last_call + BWIKI_API_INTERVAL - time.monotonic()
    if delay > 0:
        time.sleep(delay)
    params.update(format='json', formatversion='2')
    try:
        res = requests.get(BWIKI_API_URL, params=params, headers={'User-Agent': USER_AGENT}, timeout=(10, 120))
    finally:
        _bwiki_last_call = time.monotonic()
    if res.status_code == 567:
        raise RuntimeError(BWIKI_BLOCKED)
    res.raise_for_status()
    try:
        return res.json()
    except ValueError:
        raise RuntimeError(BWIKI_BLOCKED) from None


def fetch_ship_names():
    """Return every ship that has a gallery page on the wiki.

    The wiki's `ships` table misses a few ships that do have skins, so the list of
    `<Ship>/Gallery` pages is used instead. Redirects are left out, otherwise ships
    renamed on the wiki would be downloaded twice.
    """
    names = []
    params = {}
    while True:
        data = api_get(action='query', list='allpages', apnamespace=0, aplimit=500,
                       apfilterredir='nonredirects', **params)
        if 'error' in data:
            raise RuntimeError('ship list query failed: {}'.format(data['error'].get('info')))
        names += [page['title'][:-len(GALLERY_SUFFIX)] for page in data['query']['allpages']
                  if page['title'].endswith(GALLERY_SUFFIX)]
        if 'continue' not in data:
            break
        params = data['continue']
    return sorted(names)


def fetch_category_files(category):
    """Return [{wiki_file, url, size}] for every image in a wiki category.

    The category listing already carries the URL of each original image, so one
    request covers up to 500 files and nothing has to be parsed out of a page.
    """
    found = []
    params = {}
    while True:
        if stop_event.is_set():
            raise Cancelled
        data = api_get(action='query', generator='categorymembers', gcmtitle='Category:' + category,
                       gcmtype='file', gcmlimit=CATEGORY_LIMIT, prop='imageinfo', iiprop='url|size|mime',
                       **params)
        if 'error' in data:
            raise RuntimeError('category "{}" failed: {}'.format(category, data['error'].get('info')))
        # a category that does not exist simply comes back without any pages
        for page in data.get('query', {}).get('pages', []):
            info = (page.get('imageinfo') or [{}])[0]
            # categories also hold the odd sound clip or video, which is not wanted here
            if info.get('url') and (info.get('mime') or '').startswith('image/'):
                found.append({'wiki_file': page['title'].split(':', 1)[1],
                              'url': info['url'], 'size': info.get('size') or 0})
        if 'continue' not in data:
            return found
        params = data['continue']


def fetch_collection_files(key, cache=None):
    """Return the images of every wiki category that makes up a collection.

    A BWIKI collection is read from its page instead; `cache` is where it keeps the
    answers of earlier runs (see fetch_bwiki_files).
    """
    if 'bwiki_page' in COLLECTIONS[key]:
        return fetch_bwiki_files(COLLECTIONS[key]['bwiki_page'], {} if cache is None else cache)
    found = {}
    for category in COLLECTIONS[key]['categories']:
        for item in fetch_category_files(category):
            # a few files are filed under two of the categories
            found.setdefault(item['wiki_file'], item)
    return sorted(found.values(), key=lambda item: item['wiki_file'])


def safe_path_part(name):
    return name.translate(WINDOWS_ILLEGAL_TABLE).strip(' .') or 'unnamed'


def collection_path(key, item):
    """Where one collection image is saved, relative to the output folder.

    Wiki file names are already descriptive and unique, so they are kept as they
    are. Story images are additionally split into a folder per story, and BWIKI
    images into a folder per page section. Paths always use `/`, so the manifest
    reads the same on every platform.
    """
    wiki_file = item['wiki_file']
    parts = [COLLECTIONS[key]['folder']]
    parts += [safe_path_part(part) for part in item.get('subfolder', ())]
    if COLLECTIONS[key].get('group_by_story'):
        story = STORY_RE.match(wiki_file)
        if story:
            parts.append(safe_path_part(story.group(1)))
    parts.append(safe_path_part(wiki_file))
    return '/'.join(parts)


def expand_collections(names):
    """Turn --include values into collection keys, expanding the "art" and "all" shortcuts."""
    keys = []
    for name in names or []:
        chosen = ART_COLLECTIONS if name == 'art' else tuple(COLLECTIONS) if name == 'all' else (name,)
        keys += [key for key in chosen if key not in keys]
    return keys


def has_class(cls):
    return 'contains(concat(" ", normalize-space(@class), " "), " {} ")'.format(cls)


def panel_label(panel):
    """Return the title of the tab that shows the given tabber panel."""
    tabber = panel.xpath('ancestor::div[{}][1]'.format(has_class('tabber')))[0]
    tabs = tabber.xpath('./header//a[{}]'.format(has_class('tabber__tab')))
    for tab in tabs:
        if tab.get('aria-controls') == panel.get('id'):
            return tab.text_content().strip()
    panels = tabber.xpath('./section/article[{}]'.format(has_class('tabber__panel')))
    index = panels.index(panel)
    return tabs[index].text_content().strip() if index < len(tabs) else None


def thumb_to_original(thumb_src, base):
    """Turn a thumbnail URL into the URL of the full-size original."""
    url = urljoin(base, thumb_src)
    if '/thumb/' in url:
        # .../images/thumb/5/53/Name.png/468px-Name.png -> .../images/5/53/Name.png
        url = url.replace('/thumb/', '/', 1).rsplit('/', 1)[0]
    return url


def original_url(thumb_src, wiki_file):
    """Turn a gallery thumbnail URL into the URL of the full-size original."""
    if thumb_src:
        return thumb_to_original(thumb_src, IMAGE_BASE_URL)
    # MediaWiki stores files under md5-based directories
    name = wiki_file.replace(' ', '_')
    digest = hashlib.md5(name.encode('utf-8')).hexdigest()
    return '{}{}/{}/{}'.format(IMAGE_BASE_URL, digest[0], digest[:2], quote(name))


def parse_gallery(page_html):
    """Return (paintings, empty_skins) for a rendered `<Ship>/Gallery` page.

    paintings is a list of dicts (skin, variant, is_main, wiki_file, url), one per
    painting variant of every skin; empty_skins lists skin tabs without paintings.
    """
    doc = html.fromstring(page_html)
    paintings = []
    empty_skins = []
    seen_files = set()
    for skin_div in doc.xpath('//div[{}]'.format(has_class('shipskin'))):
        outer_panel = skin_div.xpath('ancestor::article[{}][1]'.format(has_class('tabber__panel')))
        if outer_panel:
            skin = panel_label(outer_panel[0])
        else:
            header = skin_div.xpath('.//div[{}]'.format(has_class('shipskin-name')))
            skin = header[0].text_content().split(':', 1)[-1].strip() if header else 'Default'

        # Chibi, icons, banner and background live outside `shipskin-image`
        links = skin_div.xpath('.//div[{}]//a[{}]'.format(has_class('shipskin-image'), has_class('mw-file-description')))
        links = [link for link in links if 'File:' in (link.get('href') or '')]
        if not links:
            empty_skins.append(skin)
            continue

        main_stem = os.path.splitext(unquote(links[0].get('href').rsplit('File:', 1)[1]))[0]
        for index, link in enumerate(links):
            wiki_file = unquote(link.get('href').rsplit('File:', 1)[1])
            if wiki_file in seen_files:
                continue
            seen_files.add(wiki_file)

            # variants (Without BG, Censored, ...) are tabs nested inside the skin
            inner_panel = link.xpath('ancestor::article[{}][ancestor::div[{}]][1]'.format(
                has_class('tabber__panel'), has_class('shipskin')))
            variant = panel_label(inner_panel[0]) if inner_panel else None
            if not variant:
                stem = os.path.splitext(wiki_file)[0]
                variant = stem[len(main_stem):] if index and stem.startswith(main_stem) else stem
                variant = variant or 'Default'

            img = link.find('.//img')
            paintings.append({
                'skin': skin,
                'variant': variant,
                'is_main': index == 0,
                'wiki_file': wiki_file,
                'url': original_url(img.get('src') if img is not None else None, wiki_file),
            })
    return paintings, empty_skins


def fetch_gallery_timestamps(ships):
    """Return ({ship: last-changed timestamp}, [ships without a gallery page]).

    Ship names are returned as the wiki spells them, e.g. `akagi` becomes `Akagi`.
    """
    touched = {}
    missing = []
    for start in range(0, len(ships), API_BATCH_SIZE):
        titles = {ship + GALLERY_SUFFIX: ship for ship in ships[start:start + API_BATCH_SIZE]}
        data = api_get(action='query', prop='info', titles='|'.join(titles), redirects='1')
        if 'error' in data:
            raise RuntimeError('gallery timestamp query failed: {}'.format(data['error'].get('info')))
        query = data.get('query', {})
        # the API reports the titles it normalised or followed redirects for
        for step in query.get('normalized', []) + query.get('redirects', []):
            if step['from'] in titles:
                titles[step['to']] = titles.pop(step['from'])
        for page in query.get('pages', []):
            if page['title'] in titles and 'missing' not in page and 'invalid' not in page:
                titles.pop(page['title'])
                ship = page['title'][:-len(GALLERY_SUFFIX)]
                # `touched` also changes when a template used by the page changes
                touched[ship] = page['touched']
        missing.extend(titles.values())
    return touched, missing


def fetch_paintings(ship):
    """Return (paintings, empty_skins) for a ship, or None if it has no gallery page."""
    if stop_event.is_set():
        raise Cancelled
    data = api_get(action='parse', page=ship + GALLERY_SUFFIX, prop='text', redirects='1')
    if 'error' in data:
        if data['error'].get('code') == 'missingtitle':
            return None
        raise RuntimeError(data['error'].get('info'))
    return parse_gallery(data['parse']['text'])


def bwiki_name(name):
    """Return a file name the way BWIKI stores it, e.g. `bg_story_1.png` -> `Bg story 1.png`.

    The page's wikitext spells names loosely and the rendered links percent-encode
    them, so both sides are brought to this form before they are matched.
    """
    if '%' in name:
        name = unquote(name)
    name = BWIKI_PREFIX_RE.sub('', name)
    name = unicodedata.normalize('NFC', re.sub(r'[\s_]+', ' ', name).strip())
    return name[:1].upper() + name[1:]


def clean_caption(raw):
    """Return (text, links) for a gallery caption, which mixes wikitext and HTML.

    Captions are artist credits such as `<a href="https://www.pixiv.net/...">P站 by:D.</a>`
    or descriptions such as `主界面白天<br>画师：[https://twitter.com/x name]`; the
    text keeps what a reader sees and the links keep where it points to.
    """
    raw = INFO_TEMPLATE_RE.sub('', raw)
    links = []
    for url in HREF_RE.findall(raw) + URL_RE.findall(raw):
        url = unescape(url)
        if url not in links:
            links.append(url)
    text = BR_RE.sub(' ', raw)
    text = EXTERNAL_LINK_RE.sub(lambda m: m.group(1) or '', text)
    text = WIKI_LINK_RE.sub(lambda m: m.group(2) if m.group(2) is not None else m.group(1), text)
    text = re.sub(r"'{2,}", '', text)
    text = unescape(TAG_RE.sub('', text))
    # split() also breaks at the ideographic space U+3000
    return unicodedata.normalize('NFC', ' '.join(text.split())), links


def gallery_caption(rest):
    """Return the raw caption from what follows the file name on a gallery line.

    MediaWiki uses the last part that is not an option such as `alt=`; `|` inside
    `[[...]]` does not separate parts.
    """
    rest = rest.strip()
    if rest.startswith('|'):
        rest = rest[1:]
    parts = re.split(r'\|(?![^\[]*\]\])', rest)
    parts = [part for part in parts if not GALLERY_OPTION_RE.match(part)]
    return parts[-1].strip() if parts else ''


def story_folder(raw_caption):
    """Name the folder of a story image after its caption, which names the story."""
    first_line = BR_RE.split(raw_caption, 1)[0]
    text = ' '.join(URL_RE.sub('', clean_caption(first_line)[0]).split())
    return text[:BWIKI_FOLDER_MAX].strip()


def parse_bwiki_page(wikitext):
    """Return (entries, warnings) for the wikitext of the BWIKI page.

    The page is a run of `===Heading===` sections, each holding `<gallery>` blocks
    with one `File.png|caption` per line. Every gallery line becomes an entry
    {name, section, subfolder, caption, links}, in page order; a file may appear more
    than once. Images placed before the first heading are the page's lead images.
    """
    entries = []
    warnings = []
    section, folder = None, BWIKI_LEAD_FOLDER
    found = {heading: 0 for heading in BWIKI_SECTIONS}
    unknown = {}
    unparsed = []
    # the page keeps old galleries around in comments
    for match in BWIKI_TOKEN_RE.finditer(HTML_COMMENT_RE.sub('', wikitext)):
        if match.group('heading') is not None:
            section = match.group('heading').strip()
            folder = BWIKI_SECTIONS.get(section) or safe_path_part(section)
        elif match.group('link') is not None:
            if section is None:
                entries.append({'name': bwiki_name(match.group('link')), 'section': None,
                                'subfolder': [folder], 'caption': '', 'links': []})
        else:
            for line in match.group('gallery').splitlines():
                if not line.strip():
                    continue
                parsed = BWIKI_LINE_RE.match(line)
                if not parsed:
                    unparsed.append(line.strip())
                    continue
                raw = gallery_caption(parsed.group('rest'))
                caption, links = clean_caption(raw)
                subfolder = [folder]
                story = story_folder(raw) if folder == BWIKI_STORY_FOLDER else ''
                if story:
                    subfolder.append(story)
                entries.append({'name': bwiki_name(parsed.group('name')), 'section': section,
                                'subfolder': subfolder, 'caption': caption, 'links': links})
                if section in found:
                    found[section] += 1
                elif section is not None:
                    unknown[section, folder] = unknown.get((section, folder), 0) + 1
    for (heading, folder), count in unknown.items():
        warnings.append('{} images under the unknown heading "{}" go to the folder "{}"'.format(count, heading, folder))
    for heading, count in found.items():
        if not count:
            warnings.append('no images under the heading "{}"; the page layout may have changed'.format(heading))
    if unparsed:
        warnings.append('{} gallery lines could not be read, e.g. {!r}'.format(len(unparsed), unparsed[0]))
    return entries, warnings


def bwiki_image_urls(page_html):
    """Return {file name: (original URL, width, height)} for every image on the rendered page.

    Files are stored under hashed names, so the URL cannot be built from the file
    name; the thumbnail on the page leads to the full-size original instead.
    """
    found = {}
    for link in html.fromstring(page_html).xpath('//a[.//img]'):
        title = BWIKI_FILE_LINK_RE.search(unquote(link.get('href') or ''))
        img = link.find('.//img')
        if not title or not img.get('src'):
            continue
        name = bwiki_name(title.group(1))
        if name not in found:
            width, height = img.get('data-file-width'), img.get('data-file-height')
            found[name] = (thumb_to_original(img.get('src'), BWIKI_API_URL),
                           int(width) if width and width.isdigit() else None,
                           int(height) if height and height.isdigit() else None)
    return found


def lookup_bwiki_files(names):
    """Ask the BWIKI API about files the rendered page shows no image for.

    Returns {name: {url, size, width, height}}, or {name: None} for a file that does
    not exist or is not an image. A `continue` in the answer is ignored on purpose:
    here it pages through a file's older revisions, not on to the next files, and
    following it only repeats the request until the firewall steps in.
    """
    titles = {}
    for name in names:
        titles.setdefault('File:' + name, []).append(name)
    data = bwiki_get(action='query', prop='imageinfo', iiprop='url|size|mime', redirects='1',
                     titles='|'.join(titles))
    if 'error' in data:
        raise RuntimeError('file lookup failed: {}'.format(data['error'].get('info')))
    query = data.get('query', {})
    # two spellings of one file must not overwrite each other, hence the lists
    for step in query.get('normalized', []) + query.get('redirects', []):
        if step['from'] in titles:
            titles.setdefault(step['to'], []).extend(titles.pop(step['from']))
    found = {}
    for page in query.get('pages', []):
        info = (page.get('imageinfo') or [{}])[0]
        answer = None
        if info.get('url') and (info.get('mime') or '').startswith('image/'):
            answer = {'url': info['url'], 'size': info.get('size') or 0,
                      'width': info.get('width'), 'height': info.get('height')}
        for name in titles.get(page.get('title'), []):
            found[name] = answer
    return found


def fetch_bwiki_files(page, cache):
    """Return [{wiki_file, url, width, height, subfolder, captions}] for a BWIKI page.

    One parse request returns the page's wikitext, which gives the sections and
    captions, and its rendered HTML, whose thumbnails give the original URLs. Only
    files the HTML shows no thumbnail for are looked up, in at most one more
    request, and the answers are kept in `cache` until the page is edited.
    """
    data = bwiki_get(action='parse', page=page, prop='text|wikitext|revid', redirects='1')
    if 'error' in data or 'parse' not in data:
        raise RuntimeError('page "{}" failed: {}'.format(page, data.get('error', {}).get('info')))
    parsed = data['parse']
    if cache.get('revid') != parsed['revid']:
        cache.clear()
        cache.update(revid=parsed['revid'], lookups={})
    entries, warnings = parse_bwiki_page(parsed['wikitext'])
    urls = bwiki_image_urls(parsed['text'])

    # a file listed twice is saved once, where it first appears, but keeps both captions
    by_name = {}
    for entry in entries:
        item = by_name.setdefault(entry['name'], {'wiki_file': entry['name'], 'subfolder': entry['subfolder'],
                                                  'captions': []})
        if entry['caption'] or entry['links']:
            item['captions'].append({key: entry[key] for key in ('section', 'caption', 'links')})

    lookups = cache['lookups']
    unknown = [name for name in by_name if name not in urls and name not in lookups]
    if unknown:
        try:
            lookups.update(lookup_bwiki_files(unknown[:API_BATCH_SIZE]))
        except Exception as e:
            warnings.append('could not look up {} files, re-run to retry: {}'.format(len(unknown), e))

    items = []
    missing = []
    not_looked_up = 0
    for name, item in by_name.items():
        if name in urls:
            url, width, height = urls[name]
            item.update(url=url, width=width, height=height)
        elif lookups.get(name):
            item.update(lookups[name])
        else:
            if name in lookups:
                missing.append(name)
            else:
                not_looked_up += 1
            continue
        items.append(item)
    if missing:
        warnings.append('{} files on the page do not exist: {}'.format(len(missing), ', '.join(sorted(missing))))
    if not_looked_up and len(unknown) > API_BATCH_SIZE:
        warnings.append('{} files are not shown on the page; re-run to look up the rest'.format(not_looked_up))
    for warning in warnings:
        print('    warning: ' + warning)
    return sorted(items, key=lambda item: item['wiki_file'])


def clean(text, keep_punctuation=False):
    return text.translate(WINDOWS_ILLEGAL_TABLE if keep_punctuation else PUNCTUATION_TABLE).strip()


def local_filename(ship, painting, keep_punctuation=False):
    """`Ship_Skin.png` for the main painting (same as older versions), `Ship_Skin_Variant.png` otherwise."""
    parts = [ship.translate(WINDOWS_ILLEGAL_TABLE).strip(' .'), clean(painting['skin'], keep_punctuation)]
    if not painting['is_main']:
        parts.append(clean(painting['variant'], keep_punctuation))
    ext = os.path.splitext(painting['wiki_file'])[1].lower() or '.png'
    return '_'.join(parts) + ext


def existing_filename(ship, painting, filename, existing):
    """Return the name this painting already has in the output folder, if any.

    Older versions of the scraper kept the punctuation in skin names, so
    `Akatsuki_Santa's Lost Helper!.png` counts as already downloaded too.
    """
    candidates = [filename, local_filename(ship, painting, keep_punctuation=True)]
    for candidate in candidates:
        if normalize(candidate) in existing:
            return candidate
    return None


def normalize(filename):
    # Windows file systems are case-insensitive, and names may differ in unicode form
    return unicodedata.normalize('NFC', filename).casefold()


def download(task, out_dir):
    """Download one painting to the output folder and return its size in bytes."""
    path = os.path.join(out_dir, task['filename'])
    # collection images are saved in subfolders, paintings straight into out_dir
    os.makedirs(os.path.dirname(path), exist_ok=True)
    part_path = path + '.part'
    for attempt in range(1, DOWNLOAD_ATTEMPTS + 1):
        if stop_event.is_set():
            raise Cancelled
        try:
            size = 0
            with get_session().get(task['url'], stream=True, timeout=(10, 30)) as res:
                res.raise_for_status()
                if not res.headers.get('Content-Type', '').startswith('image/'):
                    raise RuntimeError('unexpected content type {!r}'.format(res.headers.get('Content-Type')))
                expected = int(res.headers.get('Content-Length', 0)) if 'Content-Encoding' not in res.headers else 0
                with open(part_path, 'wb') as file:
                    for chunk in res.iter_content(chunk_size=1 << 16):
                        if stop_event.is_set():
                            raise Cancelled
                        file.write(chunk)
                        size += len(chunk)
            if expected and size != expected:
                raise IOError('incomplete download ({}/{} bytes)'.format(size, expected))
            # write to a temporary name first so an interrupted run never leaves a
            # truncated image that later runs would mistake for a finished one
            os.replace(part_path, path)
            return size
        except (requests.RequestException, IOError):
            if attempt == DOWNLOAD_ATTEMPTS:
                raise
        finally:
            if os.path.exists(part_path):
                os.remove(part_path)


def run_parallel(func, items, workers, on_done):
    """Run func over items in a thread pool, calling on_done(count, item, future) as each finishes."""
    count = 0
    with ThreadPoolExecutor(max_workers=workers) as pool:
        pending = {pool.submit(func, item): item for item in items}
        try:
            while pending:
                # poll with a timeout so Ctrl+C is handled promptly on every platform
                done, _ = wait(pending, timeout=1, return_when=FIRST_COMPLETED)
                for future in done:
                    count += 1
                    on_done(count, pending.pop(future), future)
        except BaseException:
            stop_event.set()
            pool.shutdown(cancel_futures=True)
            raise


def load_manifest(path):
    """Load the manifest: downloaded files and a cache of parsed galleries."""
    try:
        with open(path, encoding='utf-8') as file:
            manifest = json.load(file)
    except FileNotFoundError:
        manifest = {}
    manifest.setdefault('files', {})
    if manifest.get('version') != MANIFEST_VERSION:
        # cached galleries from another scraper version may have been parsed differently
        manifest['galleries'] = {}
        manifest['version'] = MANIFEST_VERSION
    return manifest


def save_manifest(path, manifest):
    tmp_path = path + '.tmp'
    with open(tmp_path, 'w', encoding='utf-8') as file:
        json.dump(manifest, file, ensure_ascii=False, indent=1, sort_keys=True)
    os.replace(tmp_path, path)


def local_path(path):
    """Return a Windows path such as E:\\dir as this system sees it: /mnt/e/dir under WSL."""
    match = re.match(r'([A-Za-z]):[\\/](.*)$', path)
    if os.name == 'nt' or not match:
        return path
    return '/mnt/{}/{}'.format(match.group(1).lower(), match.group(2).replace('\\', '/'))


def drive_problem(path):
    """Return why the drive that path is on cannot be used, or None if it can."""
    if os.name == 'nt':
        drive = os.path.splitdrive(path)[0]
        if drive and not os.path.isdir(drive + '\\'):
            return 'drive {} is not available; plug in the drive that holds the images'.format(drive)
        return None
    match = re.match(r'/mnt/([a-z])(/|$)', path)
    # an unmounted /mnt/e is a plain folder inside WSL: images saved there would
    # not reach the drive, and the manifest on the drive would not be found
    if match and not os.path.ismount('/mnt/' + match.group(1)):
        return ('drive {0}: is not mounted in WSL. Plug it in, then run: '
                'sudo mkdir -p /mnt/{1} && sudo mount -t drvfs {0}: /mnt/{1}').format(match.group(1).upper(), match.group(1))
    return None


def parse_args():
    parser = argparse.ArgumentParser(description='Download Azur Lane ship paintings from the Azur Lane Wiki.')
    parser.add_argument('--out', default=DEFAULT_OUT_DIR,
                        help='folder to save images to (default: {})'.format(DEFAULT_OUT_DIR.replace('%', '%%')))
    parser.add_argument('--workers', type=int, default=4, help='number of parallel image downloads (default: 4)')
    parser.add_argument('--ships', nargs='+', metavar='NAME', help='only scrape these ships, e.g. --ships Akagi "Emile Bertin"')
    parser.add_argument('--dry-run', action='store_true', help='list the images that would be downloaded without downloading')
    parser.add_argument('--force', action='store_true', help='re-read every gallery and download images again even if they already exist')
    parser.add_argument('--include', nargs='+', metavar='NAME', default=[],
                        choices=sorted(COLLECTIONS) + ['art', 'all'],
                        help='also download artwork that is not a ship painting; "art" selects the drawn '
                             'artwork and "all" every collection (see --list-collections)')
    parser.add_argument('--no-paintings', action='store_true',
                        help='skip the ship paintings and download only the --include collections')
    parser.add_argument('--list-collections', action='store_true',
                        help='show what --include accepts and exit')
    return parser.parse_args()


def print_collections():
    print('Collections that --include accepts:')
    for key in sorted(COLLECTIONS):
        print('  {:<13} {}'.format(key, COLLECTIONS[key]['about']))
    print('\nShortcuts:')
    print('  {:<13} {}'.format('art', ', '.join(ART_COLLECTIONS)))
    print('  {:<13} {}'.format('all', ', '.join(COLLECTIONS)))


def main():
    # file names from BWIKI are Chinese, which a non-UTF-8 console cannot print
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(errors='backslashreplace')
    args = parse_args()
    if args.list_collections:
        print_collections()
        return 0
    collections = expand_collections(args.include)
    if args.no_paintings and not collections:
        print('--no-paintings leaves nothing to do; add --include (see --list-collections)')
        return 1
    out_dir = os.path.abspath(local_path(args.out))
    problem = drive_problem(out_dir)
    if problem:
        print('Cannot save images to {}: {}'.format(out_dir, problem))
        return 1
    os.makedirs(out_dir, exist_ok=True)
    manifest_path = os.path.join(out_dir, MANIFEST_NAME)
    manifest = load_manifest(manifest_path)
    files, galleries = manifest['files'], manifest['galleries']

    ships = [] if args.no_paintings else (args.ships or fetch_ship_names())
    touched, no_gallery = fetch_gallery_timestamps(ships)
    # only galleries edited since the last run need to be read again
    changed = [ship for ship in touched if args.force or galleries.get(ship, {}).get('touched') != touched[ship]]
    if ships:
        print('{} ships, {} galleries changed since the last run'.format(len(ships), len(changed)))

    # Phase 1: find every painting of every skin
    failures = []
    failures_in_a_row = 0

    def record_failure(message):
        nonlocal failures_in_a_row
        failures.append(message)
        failures_in_a_row += 1
        if failures_in_a_row >= MAX_FAILURES_IN_A_ROW:
            raise TooManyFailures

    def record_success():
        nonlocal failures_in_a_row
        failures_in_a_row = 0

    def on_gallery(count, ship, future):
        try:
            result = future.result()
            if result is None:
                raise RuntimeError('gallery page disappeared')
        except Exception as e:
            print('[{}/{}] {}: FAILED to read gallery: {}'.format(count, len(changed), ship, e))
            record_failure('{} (gallery): {}'.format(ship, e))
            return
        record_success()
        paintings, empty_skins = result
        galleries[ship] = {'touched': touched[ship], 'paintings': paintings}
        skins = len({p['skin'] for p in paintings})
        print('[{}/{}] {}: {} skins, {} images'.format(count, len(changed), ship, skins, len(paintings)))
        for skin in empty_skins:
            print('    warning: skin "{}" has no images'.format(skin))

    try:
        run_parallel(fetch_paintings, changed, API_WORKERS, on_gallery)
    finally:
        # keep the galleries read so far, even when interrupted
        save_manifest(manifest_path, manifest)
    # a gallery that failed to load falls back to its cached version, if any
    paintings_by_ship = {ship: galleries[ship]['paintings'] for ship in touched if ship in galleries}

    # Phase 2: work out which images are new
    existing = {normalize(name) for name in os.listdir(out_dir)}
    tasks = []
    present = 0
    for ship in sorted(paintings_by_ship):
        used_names = set()
        for painting in paintings_by_ship[ship]:
            filename = local_filename(ship, painting)
            stem, ext = os.path.splitext(filename)
            suffix = 2
            while normalize(filename) in used_names:
                filename = '{}_{}{}'.format(stem, suffix, ext)
                suffix += 1
            used_names.add(normalize(filename))

            key = '{}|{}'.format(ship, painting['wiki_file'])
            if not args.force:
                # a manifest entry keeps a file recognised even if the wiki renames the skin later
                already = files[key] if key in files and normalize(files[key]) in existing else None
                already = already or existing_filename(ship, painting, filename, existing)
                if already:
                    files[key] = already
                    present += 1
                    continue
            tasks.append(dict(painting, ship=ship, filename=filename, key=key))

    if ships:
        total_images = sum(len(p) for p in paintings_by_ship.values())
        total_skins = sum(len({p['skin'] for p in paintings}) for paintings in paintings_by_ship.values())
        print('\nFound {} skins and {} images: {} already downloaded, {} new'.format(
            total_skins, total_images, present, len(tasks)))

    # Phase 2b: artwork that lives outside the ship galleries
    # A BWIKI collection keeps its bookkeeping in a manifest inside its own folder, so
    # the manifest in out_dir does not change when only those images are added.
    side_manifests = {}

    def save_side_manifests():
        for path, side_manifest in side_manifests.items():
            os.makedirs(os.path.dirname(path), exist_ok=True)
            save_manifest(path, side_manifest)

    if collections:
        print('\nArtwork collections:')
    try:
        for key in collections:
            collection = COLLECTIONS[key]
            own_manifest, cache = manifest, None
            if 'bwiki_page' in collection:
                path = os.path.join(out_dir, collection['folder'], MANIFEST_NAME)
                if path not in side_manifests:
                    side_manifests[path] = load_manifest(path)
                own_manifest = side_manifests[path]
                if args.force or not isinstance(own_manifest.get('bwiki'), dict):
                    own_manifest['bwiki'] = {}
                cache = own_manifest['bwiki']
            own_files = own_manifest['files']
            try:
                items = fetch_collection_files(key, cache)
            except Exception as e:
                print('  {:<13} FAILED to list: {}'.format(key, e))
                failures.append('{} (collection): {}'.format(key, e))
                continue
            new_bytes = 0
            new_count = 0
            keys = ['{}{}|{}'.format(COLLECTION_KEY_PREFIX, key, item['wiki_file']) for item in items]
            # a downloaded file stays where the manifest says, even if its folder is renamed
            # later, and no other image may take its name
            saved = {} if args.force else {
                manifest_key: own_files[manifest_key] for manifest_key in keys
                if manifest_key in own_files and os.path.exists(os.path.join(out_dir, own_files[manifest_key]))}
            used_names = {normalize(filename) for filename in saved.values()}
            captions = {}
            for item, manifest_key in zip(items, keys):
                filename = saved.get(manifest_key)
                if filename is None:
                    filename = collection_path(key, item)
                    stem, ext = os.path.splitext(filename)
                    suffix = 2
                    # the output folder may be case-insensitive
                    while normalize(filename) in used_names:
                        filename = '{}_{}{}'.format(stem, suffix, ext)
                        suffix += 1
                    used_names.add(normalize(filename))
                if item.get('captions'):
                    captions[filename.split('/', 1)[1]] = item['captions']
                if not args.force and os.path.exists(os.path.join(out_dir, filename)):
                    own_files[manifest_key] = filename
                    continue
                tasks.append({'filename': filename, 'url': item['url'], 'key': manifest_key, 'files': own_files})
                new_bytes += item.get('size') or 0
                new_count += 1
            # images listed from a BWIKI page come without their size
            size = ' ({:.0f} MB)'.format(new_bytes / 1e6) if all('size' in item for item in items) else ''
            print('  {:<13} {} files, {} already downloaded, {} new{}'.format(
                key, len(items), len(items) - new_count, new_count, size))
            if 'bwiki_page' in collection and not args.dry_run:
                captions_path = os.path.join(out_dir, collection['folder'], CAPTIONS_NAME)
                os.makedirs(os.path.dirname(captions_path), exist_ok=True)
                save_manifest(captions_path, captions)
    finally:
        # keep what was learned about BWIKI, even on a dry run or when interrupted
        save_side_manifests()
    if collections and ships:
        print('\n{} images to download in total'.format(len(tasks)))

    if args.dry_run:
        for task in tasks:
            print('  would download {}  <-  {}'.format(task['filename'], task['url']))
        print_summary(len(ships), no_gallery, failures)
        return 1 if failures else 0

    # Phase 3: download the new images
    downloaded = []

    def on_download(count, task, future):
        try:
            size = future.result()
        except Exception as e:
            print('[{}/{}] FAILED {}: {}'.format(count, len(tasks), task['filename'], e))
            record_failure('{}: {}'.format(task['filename'], e))
            return
        record_success()
        task.get('files', files)[task['key']] = task['filename']
        downloaded.append(size)
        print('[{}/{}] Saved {} ({:.1f} MB)'.format(count, len(tasks), task['filename'], size / 1e6))
        if len(downloaded) % MANIFEST_SAVE_INTERVAL == 0:
            save_manifest(manifest_path, manifest)
            save_side_manifests()

    try:
        run_parallel(lambda task: download(task, out_dir), tasks, args.workers, on_download)
    finally:
        save_manifest(manifest_path, manifest)
        save_side_manifests()

    print('\nDownloaded {} images ({:.1f} MB)'.format(len(downloaded), sum(downloaded) / 1e6))
    print_summary(len(ships), no_gallery, failures)
    return 1 if failures else 0


def print_summary(ship_count, no_gallery, failures):
    if ship_count:
        print('Scanned {} ships'.format(ship_count))
    if no_gallery:
        print('Ships without a gallery page ({}): {}'.format(len(no_gallery), ', '.join(sorted(no_gallery))))
    if failures:
        print('{} failures (re-run the scraper to retry):'.format(len(failures)))
        for failure in failures:
            print('  ' + failure)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print('\nInterrupted. Finished downloads are kept; re-run to continue.')
        sys.exit(130)
    except TooManyFailures:
        print('\nStopped after {} failed requests in a row. The wiki is probably limiting requests from '
              'your network; wait a while (this can take hours) and run the scraper again. '
              'Finished downloads are kept.'.format(MAX_FAILURES_IN_A_ROW))
        sys.exit(1)
