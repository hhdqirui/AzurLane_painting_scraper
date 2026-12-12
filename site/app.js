'use strict';
// Azur Lane Gallery: searches data/index.json (written by build_site.py) and shows the
// thumbnails from this site; full-size images come through jsDelivr from the images branch.
//
// Index entries: id, p (path under images/), c (category), n (ship or title), k (skin),
// v (variant; absent for a skin's main painting), g (story or folder), x (caption),
// l (caption links), f (wiki file name), w, h (pixels), s (bytes), u: 0 (not uploaded).
(() => {
  const CHUNK = 180;
  const $ = (id) => document.getElementById(id);
  const ui = {
    q: $('q'), names: $('names'), variants: $('variants'), chips: $('chips'), status: $('status'),
    grid: $('grid'), more: $('more'), updated: $('updated'), repo: $('repo-link'),
    viewer: $('viewer'), stage: $('v-stage'), thumb: $('v-thumb'), full: $('v-full'), loading: $('v-loading'),
    prev: $('v-prev'), next: $('v-next'), close: $('v-close'), count: $('v-count'), title: $('v-title'),
    sub: $('v-sub'), variantsBox: $('v-variants'), meta: $('v-meta'), caption: $('v-caption'),
    open: $('v-open'), source: $('v-source'),
  };

  let data = null;
  let items = [];
  let byId = new Map();
  let labels = new Map();
  const groups = new Map();      // "ship|skin" -> indexes of its paintings
  const leaders = new Map();     // "ship|skin" -> index of the painting shown when variants are hidden
  const state = { q: '', c: '', v: false };
  let results = [];
  let rendered = 0;
  let shown = null;              // item in the viewer
  let pushedHistory = false;

  const fmt = (n) => n.toLocaleString('en');
  const norm = (s) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const bare = (s) => s.replace(/[^\p{L}\p{N}\s]+/gu, '');
  const thumbUrl = (it) => `t/${it.id.slice(0, 2)}/${it.id}.webp`;
  const fullUrl = (it) => `https://cdn.jsdelivr.net/gh/${data.repo}@${data.commit}/images/` +
    it.p.split('/').map(encodeURIComponent).join('/');
  const size = (bytes) => bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;
  const subtitle = (it) => it.c === 'paintings'
    ? [it.k, it.v].filter(Boolean).join(' · ')
    : [labels.get(it.c), it.g].filter(Boolean).join(' · ');

  function sourceUrl(it) {
    if (!it.f) return '';
    const title = it.f.replace(/ /g, '_');
    return it.c.startsWith('bwiki/')
      ? 'https://wiki.biligame.com/blhx/' + encodeURIComponent('文件:' + title)
      : 'https://azurlane.koumakan.jp/wiki/File:' + encodeURIComponent(title);
  }

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c !== null && c !== undefined && c !== ''));
    return node;
  }

  // ---------- state in the URL: #q=akagi&c=paintings&v=1&i=<id> ----------
  function readHash() {
    const params = new URLSearchParams(location.hash.slice(1));
    state.q = params.get('q') || '';
    state.c = labels.has(params.get('c')) ? params.get('c') : '';
    state.v = params.get('v') === '1';
    return params.get('i') || '';
  }

  function hashFor(id) {
    const params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.c) params.set('c', state.c);
    if (state.v) params.set('v', '1');
    if (id) params.set('i', id);
    const text = params.toString();
    return text ? '#' + text : location.pathname + location.search;
  }

  // ---------- loading ----------
  fetch(document.body.dataset.index)
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    })
    .then(start)
    .catch((error) => {
      ui.status.textContent = `Could not load the gallery index (${error.message}). Try reloading the page.`;
    });

  function start(index) {
    data = index;
    items = index.items;
    labels = new Map(index.categories.map((c) => [c.id, c.label]));
    const names = new Set();
    items.forEach((it, i) => {
      byId.set(it.id, it);
      const words = [it.n, it.k, it.v, it.g, it.x, it.f, labels.get(it.c)].filter(Boolean).join(' ');
      it.hay = norm(words);
      it.hay += ' ' + bare(it.hay);
      if (it.c === 'paintings') {
        names.add(it.n);
        it.grp = `${it.n}|${it.k || ''}`;
        if (!groups.has(it.grp)) groups.set(it.grp, []);
        groups.get(it.grp).push(i);
        if (!it.v && !leaders.has(it.grp)) leaders.set(it.grp, i);
      }
    });
    for (const [key, members] of groups) if (!leaders.has(key)) leaders.set(key, members[0]);
    ui.names.append(...[...names].sort((a, b) => a.localeCompare(b)).map((n) => el('option', { value: n })));
    ui.repo.href = `https://github.com/${data.repo}`;
    ui.updated.textContent = `Updated ${data.generated}.`;

    const id = readHash();
    syncControls();
    apply();
    if (byId.has(id)) openViewer(byId.get(id), false);
  }

  // ---------- searching ----------
  function score(it, query) {
    const name = norm(it.n);
    if (name === query) return 0;
    if (name.startsWith(query) || (it.k && norm(it.k) === query)) return 1;
    if (name.includes(query)) return 2;
    return 3;
  }

  function compute() {
    const query = norm(state.q).trim();
    const terms = query.split(/\s+/).filter(Boolean);
    const matches = (it) => terms.every((t) => it.hay.includes(t));
    const counts = new Map();
    const list = [];
    const seen = new Set();
    let total = 0;
    for (const it of items) {
      let pick = it;
      let ok;
      if (it.grp && !state.v) {
        if (seen.has(it.grp)) continue;
        seen.add(it.grp);
        ok = !terms.length || groups.get(it.grp).some((i) => matches(items[i]));
        pick = items[leaders.get(it.grp)];
      } else {
        ok = !terms.length || matches(it);
      }
      if (!ok) continue;
      total++;
      counts.set(pick.c, (counts.get(pick.c) || 0) + 1);
      if (!state.c || pick.c === state.c) list.push(pick);
    }
    if (terms.length) {
      const ranked = list.map((it, i) => [score(it, query), i, it]);
      ranked.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      return { list: ranked.map((r) => r[2]), counts, total };
    }
    return { list, counts, total };
  }

  function apply() {
    const { list, counts, total } = compute();
    results = list;
    renderChips(counts, total);
    const hidden = !state.v && (!state.c || state.c === 'paintings');
    const what = hidden ? 'images (painting variants hidden)' : 'images';
    if (!list.length) {
      ui.status.textContent = state.q ? `No images match “${state.q}”.` : 'No images in this collection.';
    } else if (state.q) {
      ui.status.textContent = `${fmt(list.length)} ${list.length === 1 ? 'image matches' : 'images match'} “${state.q}”.`;
    } else {
      ui.status.textContent = `${fmt(list.length)} ${what}.`;
    }
    ui.grid.replaceChildren();
    rendered = 0;
    renderMore();
  }

  function renderChips(counts, total) {
    const chip = (id, label, n) => {
      const button = el('button', { type: 'button', className: 'chip' + (n ? '' : ' empty') },
        label, el('span', { className: 'n', textContent: fmt(n) }));
      button.setAttribute('aria-pressed', String(state.c === id));
      button.addEventListener('click', () => {
        state.c = state.c === id || !id ? '' : id;
        update();
      });
      return button;
    };
    ui.chips.replaceChildren(chip('', 'All', total),
      ...data.categories.map((c) => chip(c.id, c.label, counts.get(c.id) || 0)));
  }

  // ---------- grid ----------
  function card(it, position) {
    const ratio = it.w / it.h || 1;
    const link = el('a', { className: 'card', href: hashFor(it.id) });
    link.dataset.pos = position;
    link.style.setProperty('--ar', ratio.toFixed(4));
    const img = el('img', { src: thumbUrl(it), alt: [it.n, subtitle(it)].filter(Boolean).join(' — '),
                            loading: 'lazy', decoding: 'async', width: it.w, height: it.h });
    link.append(img, el('span', { className: 'cap' }, el('b', { textContent: it.n }), subtitle(it)));
    return link;
  }

  function renderMore() {
    const end = Math.min(rendered + CHUNK, results.length);
    const fragment = document.createDocumentFragment();
    for (; rendered < end; rendered++) fragment.append(card(results[rendered], rendered));
    ui.grid.append(fragment);
    ui.more.hidden = rendered >= results.length;
    // observe again: the observer only reports changes, and the sentinel may still be in view
    observer.unobserve(ui.more);
    if (!ui.more.hidden) observer.observe(ui.more);
  }

  const observer = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) renderMore();
  }, { rootMargin: '1600px 0px' });

  ui.grid.addEventListener('click', (event) => {
    const link = event.target.closest('.card');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    openViewer(results[Number(link.dataset.pos)], true);
  });

  // ---------- controls ----------
  function syncControls() {
    ui.q.value = state.q;
    ui.variants.checked = state.v;
  }

  function update() {
    history.replaceState(null, '', hashFor(ui.viewer.open && shown ? shown.id : ''));
    apply();
  }

  let typing = 0;
  ui.q.addEventListener('input', () => {
    clearTimeout(typing);
    typing = setTimeout(() => {
      state.q = ui.q.value.trim();
      update();
      window.scrollTo({ top: 0 });
    }, 160);
  });
  ui.variants.addEventListener('change', () => {
    state.v = ui.variants.checked;
    update();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === '/' && !ui.viewer.open && document.activeElement !== ui.q) {
      event.preventDefault();
      ui.q.focus();
      ui.q.select();
    }
  });

  window.addEventListener('popstate', () => {
    if (!data) return;
    const before = JSON.stringify(state);
    const id = readHash();
    syncControls();
    if (JSON.stringify(state) !== before) apply();
    if (byId.has(id)) {
      openViewer(byId.get(id), false);
    } else if (ui.viewer.open) {
      pushedHistory = false;
      ui.viewer.close();
    }
  });

  // ---------- viewer ----------
  // Where the item sits in the results: a variant counts as its group's card.
  function position(it) {
    const at = results.indexOf(it);
    if (at >= 0 || !it.grp) return at;
    return results.findIndex((r) => r.grp === it.grp);
  }

  function openViewer(it, addHistory) {
    if (!ui.viewer.open) {
      ui.viewer.showModal();
      if (addHistory) {
        history.pushState(null, '', hashFor(it.id));
        pushedHistory = true;
      }
    }
    show(it);
  }

  function show(it) {
    shown = it;
    history.replaceState(null, '', hashFor(it.id));
    ui.stage.classList.remove('zoomed');
    ui.stage.scrollTo(0, 0);
    ui.full.classList.remove('ready');
    ui.full.removeAttribute('src');
    ui.thumb.src = thumbUrl(it);
    ui.thumb.alt = '';
    ui.full.alt = [it.n, subtitle(it)].filter(Boolean).join(' — ');

    if (it.u === 0) {
      ui.loading.textContent = 'The full-size image is not uploaded yet.';
      ui.open.hidden = true;
    } else {
      const url = fullUrl(it);
      ui.loading.textContent = `Loading full size · ${size(it.s)}`;
      ui.full.dataset.id = it.id;
      ui.full.onload = () => { if (ui.full.dataset.id === it.id) ui.full.classList.add('ready'); };
      ui.full.onerror = () => {
        if (ui.full.dataset.id === it.id) ui.loading.textContent = 'Could not load the full-size image. Try “Open full size”.';
      };
      ui.full.src = url;
      ui.open.href = url;
      ui.open.hidden = false;
    }
    const source = sourceUrl(it);
    ui.source.hidden = !source;
    if (source) ui.source.href = source;

    const at = position(it);
    ui.count.textContent = at >= 0 ? `${fmt(at + 1)} / ${fmt(results.length)}` : '';
    ui.prev.disabled = at <= 0;
    ui.next.disabled = at < 0 || at >= results.length - 1;

    ui.title.textContent = it.n;
    ui.sub.textContent = subtitle(it);

    ui.variantsBox.replaceChildren();
    if (it.grp && groups.get(it.grp).length > 1) {
      for (const i of groups.get(it.grp)) {
        const other = items[i];
        const button = el('button', { type: 'button', className: 'chip', textContent: other.v || 'Default' });
        button.setAttribute('aria-pressed', String(other === it));
        button.addEventListener('click', () => show(other));
        ui.variantsBox.append(button);
      }
    }

    const rows = [
      ['Collection', labels.get(it.c)],
      it.c === 'paintings' ? null : ['Folder', it.g],
      ['Size', it.w ? `${fmt(it.w)} × ${fmt(it.h)} px · ${size(it.s)}` : size(it.s)],
      ['File', it.p.split('/').pop()],
    ].filter((row) => row && row[1]);
    ui.meta.replaceChildren(...rows.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]));

    ui.caption.replaceChildren();
    if (it.x) ui.caption.append(el('p', { textContent: it.x }));
    if (it.l && it.l.length) {
      ui.caption.append(el('ul', {}, ...it.l.map((href) =>
        el('li', {}, el('a', { href, textContent: href.replace(/^https?:\/\//, ''), target: '_blank', rel: 'noopener' })))));
    }
  }

  function step(delta) {
    if (!shown) return;
    const at = position(shown);
    const next = results[at + delta];
    if (at >= 0 && next) show(next);
  }

  ui.prev.addEventListener('click', () => step(-1));
  ui.next.addEventListener('click', () => step(1));
  ui.close.addEventListener('click', () => ui.viewer.close());
  ui.viewer.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); step(-1); }
    if (event.key === 'ArrowRight') { event.preventDefault(); step(1); }
  });
  ui.viewer.addEventListener('close', () => {
    ui.full.removeAttribute('src');
    ui.full.dataset.id = '';
    const tile = shown && ui.grid.querySelector(`.card[data-pos="${position(shown)}"]`);
    shown = null;
    if (pushedHistory) {
      pushedHistory = false;
      history.back();
    } else {
      history.replaceState(null, '', hashFor(''));
    }
    if (tile) tile.focus();
  });
  // click the full-size image to see it at 100 %, keeping the clicked point in view
  ui.full.addEventListener('click', (event) => {
    if (!ui.full.classList.contains('ready')) return;
    if (ui.stage.classList.toggle('zoomed')) {
      const box = ui.stage.getBoundingClientRect();
      const fx = (event.clientX - box.left) / box.width;
      const fy = (event.clientY - box.top) / box.height;
      ui.stage.scrollTo(fx * ui.stage.scrollWidth - box.width / 2, fy * ui.stage.scrollHeight - box.height / 2);
    }
  });

  let touchX = null;
  ui.stage.addEventListener('touchstart', (event) => {
    touchX = event.touches.length === 1 ? event.touches[0].clientX : null;
  }, { passive: true });
  ui.stage.addEventListener('touchend', (event) => {
    if (touchX === null || ui.stage.classList.contains('zoomed')) return;
    const dx = event.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
    touchX = null;
  });
})();
