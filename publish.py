#!/usr/bin/env python3
"""Publish the downloaded images and the gallery site to GitHub.

    python3 publish.py images [--dry-run]   images/ on the portable drive -> the `images` branch
    python3 publish.py site [--dry-run]     the site made by build_site.py -> the `gh-pages` branch

Each command makes its branch hold exactly the files on the drive: new and changed files
are committed and files that are gone are removed. The commits are made in a throwaway
clone that holds only the branch's newest commit and its trees, never the images, so this
repository's .git stays small (see CLAUDE.md). New files are copied into the clone until
they are pushed, so it is made inside this repository's .git folder and deleted afterwards:
git cannot work on the portable drive itself, where WSL does not let it set permissions.

GitHub refuses a push larger than 2 GB, so large changes go out as several commits of at
most BATCH_BYTES each, and each is pushed on its own.
"""
import argparse
import datetime
import os
import shutil
import subprocess
import sys
import tempfile

from scraper import DEFAULT_OUT_DIR, drive_problem, local_path

REPO = os.path.dirname(os.path.abspath(__file__))
BATCH_BYTES = 1_000_000_000
IMAGES_BRANCH = 'images'
SITE_BRANCH = 'gh-pages'
SITE_FOLDER = 'site'            # next to images/ on the drive; written by build_site.py
SKIP_SUFFIXES = ('.part', '.tmp')
SKIP_NAMES = ('Thumbs.db', 'desktop.ini')   # written by Windows Explorer
# The clone has no images. Anything that would download them fails instead.
GIT_ENV = dict(os.environ, GIT_NO_LAZY_FETCH='1')


def git(*args, git_dir=None, cwd=None, stdin=None):
    cmd = ['git'] + (['--git-dir', git_dir, '--work-tree', cwd] if git_dir else []) + list(args)
    return subprocess.run(cmd, cwd=cwd, input=stdin, stdout=subprocess.PIPE, env=GIT_ENV, check=True).stdout


def split_nul(output):
    return [os.fsdecode(path) for path in output.split(b'\0') if path]


def skipped(path):
    return path.endswith(SKIP_SUFFIXES) or os.path.basename(path) in SKIP_NAMES


def make_batches(sizes):
    """Split {path: size} into lists of paths of at most BATCH_BYTES each."""
    batches, current, total = [], [], 0
    for path in sorted(sizes):
        if current and total + sizes[path] > BATCH_BYTES:
            batches.append(current)
            current, total = [], 0
        current.append(path)
        total += sizes[path]
    return batches + [current] if current else batches


def publish(branch, work_tree, prefix, message, dry_run):
    """Make `branch` hold exactly the files under work_tree/prefix (all of work_tree if prefix is None).

    Returns the branch's commit afterwards (None for a dry run of a new branch).
    """
    remote = git('-C', REPO, 'remote', 'get-url', 'origin').decode().strip()
    exists = bool(git('ls-remote', '--heads', remote, 'refs/heads/' + branch).strip())
    tmp = tempfile.mkdtemp(prefix='publish-', dir=git('-C', REPO, 'rev-parse', '--absolute-git-dir').decode().strip())
    git_dir = os.path.join(tmp, 'repo.git')
    try:
        if exists:
            print('Fetching the commits and trees of the {} branch...'.format(branch))
            git('clone', '-q', '--bare', '--filter=blob:none', '--depth', '1', '--single-branch',
                '--branch', branch, remote, git_dir)
        else:
            print('The {} branch does not exist yet; it will be created.'.format(branch))
            git('init', '-q', '--bare', git_dir)
            git('--git-dir', git_dir, 'remote', 'add', 'origin', remote)
        settings = {'core.bare': 'false',
                    # drives mounted from Windows show every file as executable
                    'core.filemode': 'false', 'core.autocrlf': 'false', 'core.quotepath': 'false',
                    'user.name': git('-C', REPO, 'config', 'user.name').decode().strip(),
                    'user.email': git('-C', REPO, 'config', 'user.email').decode().strip()}
        for key, value in settings.items():
            git('--git-dir', git_dir, 'config', key, value)

        def g(*args, stdin=None):
            return git(*args, git_dir=git_dir, cwd=work_tree, stdin=stdin)

        pathspec = ['--', prefix] if prefix else []
        if exists:
            # Fill the index from the branch, then hash the files on disk against it.
            # --refresh only compares hashes and writes no objects.
            print('Comparing the files with the branch (this reads every file once)...')
            g('read-tree', 'HEAD')
            subprocess.run(['git', '--git-dir', git_dir, '--work-tree', work_tree, 'update-index', '-q', '--refresh'],
                           cwd=work_tree, stdout=subprocess.DEVNULL, env=GIT_ENV)
        changed = list(dict.fromkeys(split_nul(g('ls-files', '-z', '--modified', '--deleted', *pathspec))))
        added = [path for path in split_nul(g('ls-files', '-z', '--others', *pathspec)) if not skipped(path)]
        gone = {path for path in changed if not os.path.lexists(os.path.join(work_tree, path))}
        deleted = [path for path in changed if path in gone]
        modified = [path for path in changed if path not in gone]
        kinds = {**dict.fromkeys(added, 'added'), **dict.fromkeys(modified, 'modified'),
                 **dict.fromkeys(deleted, 'deleted')}

        if not (added or modified or deleted):
            print('The {} branch is already up to date.'.format(branch))
            return g('rev-parse', 'HEAD').decode().strip() if exists else None
        sizes = {path: os.path.getsize(os.path.join(work_tree, path)) for path in added + modified}
        print('{} added, {} modified, {} deleted ({:.2f} GB to upload):'.format(
            len(added), len(modified), len(deleted), sum(sizes.values()) / 1e9))
        listing = (['A ' + p for p in added] + ['M ' + p for p in modified] + ['D ' + p for p in deleted])
        print('\n'.join(listing[:20]) + ('\n...' if len(listing) > 20 else ''))
        if dry_run:
            print('Dry run: nothing committed or pushed.')
            return g('rev-parse', 'HEAD').decode().strip() if exists else None

        batches = make_batches(sizes) or [[]]
        batches[0] += deleted
        for number, paths in enumerate(batches, 1):
            # update-index takes the paths literally, so names with [ ] * ? are safe
            g('update-index', '--add', '--remove', '-z', '--stdin', stdin=os.fsencode('\0'.join(paths)) + b'\0')
            # Porcelain `git commit` would read files such as .gitignore out of the branch,
            # and so download them. --missing-ok skips checking for the images the clone lacks.
            tree = g('write-tree', '--missing-ok').decode().strip()
            title = message + (' ({} of {})'.format(number, len(batches)) if len(batches) > 1 else '')
            counts = ', '.join('{} {}'.format(sum(kinds[p] == kind for p in paths), kind)
                               for kind in ('added', 'modified', 'deleted')) + '.'
            parent = ['-p', 'HEAD'] if exists or number > 1 else []
            commit = g('commit-tree', tree, *parent, '-m', title, '-m', counts).decode().strip()
            g('update-ref', 'HEAD', commit)
            print('Pushing commit {} of {} ({:.2f} GB)...'.format(
                number, len(batches), sum(sizes.get(p, 0) for p in paths) / 1e9))
            # --no-thin: a thin pack would use the branch's old images as delta bases.
            # pack.window=0: images do not delta against each other; skip the search.
            g('-c', 'pack.window=0', 'push', '-q', '--no-thin', 'origin', 'HEAD:refs/heads/' + branch)
        head = g('rev-parse', 'HEAD').decode().strip()
        print('Pushed {} to the {} branch.'.format(head[:7], branch))
        return head
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    parser = argparse.ArgumentParser(description='Publish the images or the gallery site to GitHub.')
    parser.add_argument('what', choices=['images', 'site'],
                        help='images: images/ on the drive -> the images branch; '
                             'site: the site made by build_site.py -> the gh-pages branch')
    parser.add_argument('--dry-run', action='store_true', help='show what would change without committing or pushing')
    args = parser.parse_args()

    images_dir = local_path(DEFAULT_OUT_DIR)
    problem = drive_problem(images_dir)
    if problem:
        sys.exit('Error: ' + problem)
    drive_dir = os.path.dirname(images_dir)
    today = datetime.date.today().isoformat()
    if args.what == 'images':
        if not os.path.isdir(images_dir):
            sys.exit('Error: {} does not exist; run scraper.py first'.format(images_dir))
        publish(IMAGES_BRANCH, drive_dir, os.path.basename(images_dir),
                'Add downloaded images ({})'.format(today), args.dry_run)
        if not args.dry_run:
            print('Next: python3 build_site.py && python3 publish.py site')
    else:
        site_dir = os.path.join(drive_dir, SITE_FOLDER)
        if not os.path.isfile(os.path.join(site_dir, 'index.html')):
            sys.exit('Error: {} has no site yet; run build_site.py first'.format(site_dir))
        publish(SITE_BRANCH, site_dir, None, 'Update the gallery site ({})'.format(today), args.dry_run)


if __name__ == '__main__':
    main()
