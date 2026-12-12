# AzurLane Painting Scraper
This is a scraper written in Python that downloads ship paintings from the [Azur Lane Wiki](https://azurlane.koumakan.jp).

It downloads **every painting variant of every skin of every ship**: Default, Without BG, Censored, Censored Without BG and any other variant shown in a skin's painting viewer.

With `--include` it also downloads the artwork that lives outside the ship galleries: story CGs, loading screens, comics, skin backgrounds and more. `--include bwiki` adds the story maps, CGs, login screens and special backgrounds collected on the Chinese [BWIKI](https://wiki.biligame.com/blhx/影画相关). See [Artwork collections](#artwork-collections).

## How it works
The scraper does not use a browser. It talks to the wiki's MediaWiki API directly:
1. A few queries list every ship gallery page on the wiki.
2. One batched query checks which ship galleries changed since the last run. Only those `<Ship>/Gallery` pages are read again.
3. Full-size original images are downloaded from the wiki's image server in parallel.

`--include bwiki` reads a single page of the Chinese BWIKI instead. BWIKI blocks networks that send more than a few dozen requests, so the scraper makes one request per run: the page itself, which carries every caption and a link to every full-size image. The first run, and the first run after the page is edited, makes one more request to look up the odd image the page does not display.

A full scan of all 901 ships takes about 80 seconds, and a re-run with nothing changed takes a few seconds. After that, the download time depends only on how many images are new.

## Only new images are downloaded
Images that already exist in the output folder are skipped, so re-running the scraper only downloads new skins. The scraper keeps `manifest.json` in the output folder, which records downloaded files and cached gallery data. Images stay recognised even if the wiki renames a skin later.

Each image is first written to a `.part` file and renamed only when it is complete. You can stop the scraper at any time (Ctrl+C) and run it again to continue where it left off.

## File names
- Main painting of a skin: `<Ship>_<Skin>.png`, e.g. `Akagi_Wedding.png`
- Other variants: `<Ship>_<Skin>_<Variant>.png`, e.g. `Akagi_Precipice of Sweetness_Without BG.png`

Punctuation is removed from skin names.

Each artwork collection goes into its own folder and keeps the wiki's file name, which is already descriptive, e.g. `comics/Manga 1.png`. Story images are additionally split into a folder per story, e.g. `story/A Rose on the High Tower/Memory A Rose on the High Tower CG 1.png`.

BWIKI images go into `bwiki/<section>/`, e.g. `bwiki/loading screens/Bg 00.png`. Story images are split into a folder per story, named after the Chinese caption on the page, e.g. `bwiki/story/主线剧情/Bg story 1.png`; the few without a caption stay in `bwiki/story/`. The captions themselves (artist credits, descriptions and their links) are kept in `bwiki/captions.json`, keyed by the image's path inside `bwiki/`. `bwiki/manifest.json` holds the BWIKI bookkeeping, so `images/manifest.json` does not change when only BWIKI images are added.

## Artwork collections
`--include` adds artwork that is not a ship painting. The wiki files these under categories, and a category listing gives the original image URLs directly, so listing every collection takes about a minute. `bwiki` is the exception: it comes from one page of the Chinese BWIKI (see [BWIKI images](#bwiki-images)).

| Name | What it is | Files | Size |
| --- | --- | ---: | ---: |
| `story` | Story CGs and their backgrounds, in a folder per story (86 stories) | 550 | 794 MB |
| `loading` | Event splash art and the faction update screens | 598 | 694 MB |
| `comics` | The official comic strips | 401 | 684 MB |
| `juustagram` | In-game Juustagram posts | 410 | 273 MB |
| `backgrounds` | The background layer shown behind skin paintings | 252 | 147 MB |
| `sirens` | Siren artwork, chibis and icons | 114 | 83 MB |
| `artwork` | Gallery artwork, living area art and other one-off illustrations | 63 | 57 MB |
| `banners` | Event banners | 285 | 47 MB |
| `icons` | Ship, shipyard and chibi icons | 7401 | 253 MB |
| `collectibles` | Album stickers, medallions, portrait frames and memory thumbnails | 853 | 68 MB |
| `bwiki` | Story maps and CGs, login screens and special backgrounds from the Chinese BWIKI | 1657 | 2.3 GB |

Two shortcuts select several at once: `art` is the drawn artwork from the English wiki — `story`, `loading`, `backgrounds`, `sirens` and `artwork` (1577 files, about 1.8 GB) — and `all` is every collection (12584 files, about 5.4 GB). The comic strips are not part of `art`; ask for them by name. Neither is `bwiki`: it overlaps `story`, `loading` and `backgrounds` under other file names and often at other sizes, so ask for it by name too.

```
python scraper.py --list-collections             # show the table above
python scraper.py --include story comics         # paintings plus those two collections
python scraper.py --include art                  # paintings plus all artwork
python scraper.py --no-paintings --include art   # only the artwork
python scraper.py --no-paintings --include bwiki # only the BWIKI images
```

### BWIKI images
`bwiki` downloads the galleries of the BWIKI page [影画相关](https://wiki.biligame.com/blhx/影画相关), always as the full-size original. Each section of the page becomes a folder:

| Section on the page | Folder | Files |
| --- | --- | ---: |
| 剧情地图/关卡背景/CG (story maps, level backgrounds and CGs) | `bwiki/story/<story>/` | 797 |
| 登录界面/过场图 (login and loading screens, with the current login screen) | `bwiki/loading screens/` | 642 |
| 特殊背景 (special backgrounds: home screen, oath, guild and skin-theme backgrounds) | `bwiki/special backgrounds/` | 178 |
| 早期碧蓝壁纸 (early wallpapers) | `bwiki/early wallpapers/` | 13 |
| 国服/国际服/日服登录加载图 (faction update screens of the CN, EN and JP servers) | `bwiki/update screens/` | 27 |

BWIKI temporarily blocks networks that send too many requests. If the scraper reports that BWIKI is rate-limiting your network, wait about 10 minutes and run it again. If image downloads fail, run it again with `--workers 2`.

## Where the images are saved
The images are too many and too large to keep on GitHub, so the scraper saves them to `E:\github_project\azurlane\images` on a portable drive by default. Use `--out DIR` to save them somewhere else. A Windows path like `E:\...` also works under WSL, where it becomes `/mnt/e/...`.

The scraper stops with an error if the drive is not plugged in. Under WSL the drive must also be mounted, otherwise the images would be saved inside WSL instead:
```
sudo mkdir -p /mnt/e && sudo mount -t drvfs E: /mnt/e
```

An older snapshot of the images (up to October 2026, about 9.4 GB, not `bwiki`) is still on the [`images`](https://github.com/hhdqirui/AzurLane_painting_scraper/tree/images) branch, but it is no longer updated. Its `images/` folder includes `manifest.json`, so you can copy it to your output folder and run the scraper to download only what is new.

## How to run
```
pip install -r requirements.txt
python scraper.py
```

Options:

| Option | Description |
| --- | --- |
| `--ships NAME ...` | Only scrape these ships, e.g. `--ships Akagi "Émile Bertin"` |
| `--dry-run` | List the images that would be downloaded without downloading them |
| `--workers N` | Number of parallel image downloads (default: 4). Keep it low: the wiki temporarily blocks networks that send too many requests |
| `--out DIR` | Folder to save images to (default: `E:\github_project\azurlane\images`) |
| `--include NAME ...` | Also download artwork collections, e.g. `--include story comics` or `--include art` |
| `--no-paintings` | Skip the ship paintings and download only the `--include` collections |
| `--list-collections` | Show which collections `--include` accepts, then exit |
| `--force` | Read every gallery again and re-download images that already exist |

If some downloads fail (e.g. network errors), they are listed at the end. Run the scraper again to retry them. If many requests fail in a row, the scraper stops: the wiki is probably limiting your network, so wait a while (possibly hours) before running it again.

## Tech stack
- Python
- requests
- lxml

## Welcome to contribute!
You are welcome to submit PRs and post in issue tracker.

[中文](https://github.com/hhdqirui/AzurLane_painting_scraper/blob/master/README_zh.md)
