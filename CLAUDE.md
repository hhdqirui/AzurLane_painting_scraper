# Notes for Claude

## Downloaded images live on a portable drive, not in the repository
The scraper saves images to `E:\github_project\azurlane\images` by default
(`DEFAULT_OUT_DIR` in `scraper.py`; `/mnt/e/github_project/azurlane/images` under WSL).
They are too many and too large for GitHub, so they are not published anywhere.

- Run the scraper from WSL (`cd /mnt/d/github_projects/AzurLane_painting_scraper`), where
  Python is installed. WSL does not always mount the portable drive on its own; the scraper
  refuses to run until it is mounted (`sudo mkdir -p /mnt/e && sudo mount -t drvfs E: /mnt/e`)
  so it never writes images into WSL's own file system.
- `images/` is in `.gitignore`. Never commit images to this repo, and never use
  `git add -f images`.

## The old `images` branch
GitHub still has an `images` branch with a snapshot of the images up to October 2026
(about 9.4 GB). It is no longer updated. This clone fetches only `master` and no tags
(`remote.origin.fetch` and `remote.origin.tagOpt` are set for that), so `.git` stays at a
few MB. Never fetch, check out or merge the `images` branch in this clone, and don't change
the fetch refspec or tag settings: any of these pulls the 9.4 GB back into `.git`.
