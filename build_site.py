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
"""
import argparse
import datetime
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor

from PIL import Image

from scraper import CAPTIONS_NAME, DEFAULT_OUT_DIR, MANIFEST_NAME, drive_problem, local_path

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

# Collection folders in the order the site lists them. Folders not named here follow,
# labelled with their folder name.
CATEGORIES = {
    'paintings': 'Ship paintings',
    'story': 'Story CGs',
    'loading screens': 'Loading screens',
    'backgrounds': 'Skin backgrounds',
    'artwork': 'Artwork',
    'sirens': 'Sirens',
    'comics': 'Comics',
    'juustagram': 'Juustagram',
    'banners': 'Event banners',
    'bwiki/story': 'BWIKI · Story maps & CGs',
    'bwiki/loading screens': 'BWIKI · Login screens',
    'bwiki/special backgrounds': 'BWIKI · Special backgrounds',
    'bwiki/early wallpapers': 'BWIKI · Early wallpapers',
    'bwiki/update screens': 'BWIKI · Update screens',
}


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
    index = {
        'repo': repo_slug(remote),
        'commit': commit,
        'generated': datetime.date.today().isoformat(),
        'categories': [{'id': c, 'label': CATEGORIES.get(c, c.split('/')[-1].capitalize())} for c in present],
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
