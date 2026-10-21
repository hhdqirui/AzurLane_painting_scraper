# Notes for Claude

## Downloaded images live on the `images` branch, not on `master`
`master` tracks code only. `images/` is in `.gitignore`, and this clone fetches only
`master` and no tags (`remote.origin.fetch` and `remote.origin.tagOpt` are set for that),
so `.git` stays at a few MB. The `images` branch on GitHub holds the images (about 9.4 GB).

After a scraper run that downloads new images (anything except `--dry-run` or
`--list-collections`), publish them to GitHub:

```
./publish_images.sh --dry-run   # show what would be committed
./publish_images.sh             # commit to the images branch and push it
```

The script commits every file under `images/` except `images/bwiki/` and `*.part` files
to the `images` branch and pushes it. It works from a throwaway partial clone in
`.git/publish-images.*`, which it deletes when done. It downloads no existing images and
leaves this repo's refs, index and history untouched. It reads every image once to find
the changes, which takes a few minutes.

Rules:
- Never commit anything under `images/` to `master`, and never use `git add -f images`
  in this repo.
- Never fetch, check out or merge the `images` branch in this clone, and don't change the
  fetch refspec or tag settings. Any of these pulls the 9.4 GB of images back into `.git`.
- BWIKI images (`images/bwiki/`) are not committed anywhere.
- Code changes go to `master` as usual. The code on the `images` branch is an old snapshot
  and doesn't need updating.
- Run the script from WSL (`cd /mnt/d/github_projects/AzurLane_painting_scraper`), where
  git and Python are installed.
