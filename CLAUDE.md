# Notes for Claude

## Downloaded images live on a portable drive, not in this clone
The scraper saves images to `E:\github_project\azurlane\images` by default
(`DEFAULT_OUT_DIR` in `scraper.py`; `/mnt/e/github_project/azurlane/images` under WSL).
`build_site.py` writes the gallery site next to them, in `E:\github_project\azurlane\site`.

- Run everything from WSL (`cd /mnt/d/github_projects/AzurLane_painting_scraper`), where
  Python is installed. WSL does not always mount the portable drive on its own; the scripts
  refuse to run until it is mounted (`sudo mkdir -p /mnt/e && sudo mount -t drvfs E: /mnt/e`)
  so they never write images into WSL's own file system.
- WSL mounts `E:` as owned by root, so git cannot run there (chmod fails). That is why
  `publish.py` makes its temporary clone inside this repo's `.git` on `D:`.
- `images/` is in `.gitignore`. Never commit images to `master`, and never use
  `git add -f images`.

## The `images` and `gh-pages` branches: publish with publish.py, never fetch them
- `images` holds a copy of `images/` from the drive, `bwiki/` included (about 12 GB).
  `python3 publish.py images` uploads what is new.
- `gh-pages` holds the gallery site (page, search index, about 250 MB of thumbnails),
  served by GitHub Pages at https://hhdqirui.github.io/AzurLane_painting_scraper/.
  `python3 build_site.py` builds it and `python3 publish.py site` uploads it.
- The site's filters and Chinese names come from the Azur Lane Wiki's `ships` and
  `ship_skins` Cargo tables and BWIKI's 舰船名称对照表, fetched on every build (one BWIKI
  request, so it counts against BWIKI's firewall limit) and saved in `.wiki_data.json` next
  to `images/` for builds that cannot fetch them. The wiki's `CNName` is the CN server's
  name, a code name for many Sakura Empire and Iron Blood ships (Akagi is 凰). Don't show it
  without the code-name table, which gives the names players use (赤城).
- The site loads full-size images through jsDelivr from the `images` branch, pinned to the
  commit that `build_site.py` read. So after `publish.py images`, rebuild and republish
  the site, or the new images show as "not uploaded yet".
- `publish.py` commits from a throwaway clone holding only the branch's newest commit and
  trees, with `GIT_NO_LAZY_FETCH=1` so nothing can download the images. In such a clone,
  porcelain `git commit` reads blobs such as `.gitignore`, so it uses `write-tree
  --missing-ok` and `commit-tree` instead. Keep it that way. It pushes at most 1 GB at a
  time, because GitHub refuses pushes over 2 GB.
- This clone fetches only `master` and no tags (`remote.origin.fetch` and
  `remote.origin.tagOpt` are set for that), so `.git` stays at a few MB. Never fetch, check
  out or merge `images` or `gh-pages` in this clone, and don't change the fetch refspec or
  tag settings: any of these pulls gigabytes into `.git`.

## Things outside this repo depend on it
- The user's blog (`hhdqirui/blog`) loads paintings through jsDelivr from tag `v1.0` of this
  repo. Never delete or move the `v1.0` or `v2.0` tags.
- jsDelivr's terms forbid using it as general media hosting. The gallery keeps that use low by
  serving thumbnails from GitHub Pages and loading only the full-size image a visitor opens.
  Don't make the grid load images from jsDelivr.
- Git in WSL logs in to GitHub through Windows' Git Credential Manager
  (`credential.helper` in `~/.gitconfig`).
