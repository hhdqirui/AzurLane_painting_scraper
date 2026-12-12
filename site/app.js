'use strict';
// Azur Lane Gallery: searches data/index.json (written by build_site.py) and shows the
// thumbnails from this site; full-size images come through jsDelivr from the images branch.
//
// Index entries: id, p (path under images/), c (category), n (ship or title), k (skin),
// v (variant; absent for a skin's main painting), z (the skin's Chinese name), a (the
// skin's filter keys), g (story or folder), x (caption), l (caption links), f (wiki file
// name), w, h (pixels), s (bytes), u: 0 (not uploaded).
// index.ships: {ship: {z: Chinese name, a: filter keys}}. index.filters: rows of options
// with English and Chinese labels; keys are "<row>.<option>". Within a row any selected
// option matches, and every row with a selection has to match.
(() => {
  const CHUNK = 180;
  const $ = (id) => document.getElementById(id);
  const ui = {
    q: $('q'), names: $('names'), variants: $('variants'), chips: $('chips'), status: $('status'),
    statusClear: $('status-clear'), grid: $('grid'), more: $('more'), lang: $('lang'),
    foot1: $('foot-1'), foot2: $('foot-2'),
    filterToggle: $('filter-toggle'), filterBadge: $('filter-badge'), filterPanel: $('filters'),
    filterRows: $('filter-rows'), filterClear: $('filter-clear'),
    viewer: $('viewer'), stage: $('v-stage'), thumb: $('v-thumb'), full: $('v-full'), loading: $('v-loading'),
    prev: $('v-prev'), next: $('v-next'), close: $('v-close'), count: $('v-count'), title: $('v-title'),
    sub: $('v-sub'), variantsBox: $('v-variants'), meta: $('v-meta'), caption: $('v-caption'),
    open: $('v-open'), source: $('v-source'),
  };

  const fmt = (n) => n.toLocaleString('en');

  // ---------- language ----------
  const TEXT = {
    en: {
      langName: 'English',
      switchTo: 'Switch to English',
      title: 'Azur Lane Gallery',
      search: 'Search ships, skins, stories…',
      searchLabel: 'Search the gallery',
      filters: 'Filters',
      filterNote: 'Filters apply to ship paintings. In a row, any selected option matches.',
      clearFilters: 'Clear filters',
      variants: 'Show variants',
      variantsTitle: 'Also show the Without BG, Censored and other versions of each skin',
      collections: 'Collections',
      loading: 'Loading the gallery…',
      loadError: (m) => `Could not load the gallery index (${m}). Try reloading the page.`,
      all: 'All',
      summary: (n, q) => `${fmt(n)} ${n === 1 ? 'image' : 'images'}${q ? ` matching “${q}”` : ''}`,
      filtersOn: (n) => `${n} ${n === 1 ? 'filter' : 'filters'} on`,
      variantsHidden: 'painting variants hidden',
      noMatch: (q) => `No images match “${q}”.`,
      noFilterMatch: 'No images match the selected filters.',
      empty: 'No images in this collection.',
      foot1: 'Azur Lane and its artwork © Manjuu, Yongshi and Yostar. This is a non-commercial fan gallery, ' +
        'not affiliated with them. Images were collected from the <a href="https://azurlane.koumakan.jp">Azur ' +
        'Lane Wiki</a> and the <a href="https://wiki.biligame.com/blhx/影画相关">BWIKI</a>.',
      foot2: (repo) => 'Full-size images are served by <a href="https://www.jsdelivr.com">jsDelivr</a> from the ' +
        `<a href="https://github.com/${repo}">scraper's repository</a>.`,
      updated: (d) => `Updated ${d}.`,
      prev: 'Previous image',
      next: 'Next image',
      close: 'Close',
      variantsGroup: 'Variants',
      open: 'Open full size',
      source: 'View on the wiki',
      hint: '← → to browse · click the image to zoom · Esc to close',
      notUploaded: 'The full-size image is not uploaded yet.',
      loadingFull: (s) => `Loading full size · ${s}`,
      fullError: 'Could not load the full-size image. Try “Open full size”.',
      collection: 'Collection',
      folder: 'Folder',
      faction: 'Faction',
      type: 'Type',
      rarity: 'Rarity',
      otherName: 'Chinese name',
      size: 'Size',
      file: 'File',
      defaultVariant: 'Default',
    },
    zh: {
      langName: '中文',
      switchTo: '切换到中文',
      title: '碧蓝航线图库',
      search: '搜索舰船、皮肤、剧情…',
      searchLabel: '搜索图库',
      filters: '筛选',
      filterNote: '筛选只作用于舰船立绘。同一行中选中的条件满足任意一个即可。',
      clearFilters: '清除筛选',
      variants: '显示差分',
      variantsTitle: '同时显示每个皮肤的无背景、和谐版等版本',
      collections: '分类',
      loading: '正在加载图库…',
      loadError: (m) => `无法加载图库索引（${m}），请刷新页面重试。`,
      all: '全部',
      summary: (n, q) => `${q ? `“${q}”的搜索结果：` : ''}${fmt(n)} 张图片`,
      filtersOn: (n) => `已选 ${n} 个筛选条件`,
      variantsHidden: '已隐藏立绘差分',
      noMatch: (q) => `没有与“${q}”匹配的图片。`,
      noFilterMatch: '没有符合筛选条件的图片。',
      empty: '此分类中没有图片。',
      foot1: '《碧蓝航线》及其美术作品版权归蛮啾（Manjuu）、勇仕（Yongshi）和悠星（Yostar）所有。本站是非商业性质的' +
        '粉丝图库，与上述公司无关。图片收集自 <a href="https://azurlane.koumakan.jp">Azur Lane Wiki</a> 和 ' +
        '<a href="https://wiki.biligame.com/blhx/影画相关">BWIKI</a>。',
      foot2: (repo) => '原图由 <a href="https://www.jsdelivr.com">jsDelivr</a> 从' +
        `<a href="https://github.com/${repo}">爬虫的代码仓库</a>提供。`,
      updated: (d) => `更新于 ${d}。`,
      prev: '上一张',
      next: '下一张',
      close: '关闭',
      variantsGroup: '差分',
      open: '查看原图',
      source: '在 Wiki 上查看',
      hint: '← → 切换 · 点击图片放大 · Esc 关闭',
      notUploaded: '原图尚未上传。',
      loadingFull: (s) => `正在加载原图 · ${s}`,
      fullError: '无法加载原图，请尝试“查看原图”。',
      collection: '分类',
      folder: '文件夹',
      faction: '阵营',
      type: '类型',
      rarity: '稀有度',
      otherName: '英文名',
      size: '尺寸',
      file: '文件',
      defaultVariant: '默认',
    },
  };
  const LANGS = Object.keys(TEXT);
  // the painting variants the wiki names most often; others keep their English name
  const VARIANT_ZH = [[/\s*\(?Without ?BG\)?/gi, ' 无背景'], [/Censored/g, '和谐版'], [/Form 2/g, '形态二'],
    [/Old Version/g, '旧版'], [/EN Version/g, 'EN版'], [/WithoutRig/g, '无舰装']];
  const zhVariant = (v) => VARIANT_ZH.reduce((s, [re, to]) => s.replace(re, to), v).replace(/\s+/g, ' ').trim();

  function remember(value) {
    try { localStorage.setItem('lang', value); } catch (error) { /* private mode */ }
  }

  function pickLang() {
    const asked = new URLSearchParams(location.search).get('lang');
    if (LANGS.includes(asked)) {
      remember(asked);
      return asked;
    }
    try {
      const saved = localStorage.getItem('lang');
      if (LANGS.includes(saved)) return saved;
    } catch (error) { /* private mode */ }
    return (navigator.languages || [navigator.language]).some((l) => /^zh\b/i.test(l || '')) ? 'zh' : 'en';
  }

  let lang = pickLang();
  const t = (key, ...args) => {
    const value = TEXT[lang][key];
    return typeof value === 'function' ? value(...args) : value;
  };

  // ---------- data ----------
  let data = null;
  let items = [];
  let ships = {};
  const byId = new Map();
  let cats = new Map();          // category id -> {id, en, zh}
  const options = new Map();     // filter key -> {id, en, zh, row, x}
  const filterRows = new Map();  // row id -> {id, en, zh, options}
  const optionButtons = new Map();
  const rowLabels = new Map();
  const groups = new Map();      // "ship|skin" -> indexes of its paintings
  const leaders = new Map();     // "ship|skin" -> index of the painting shown when variants are hidden
  const state = { q: '', c: '', v: false, f: new Set() };
  let last = { list: [], counts: new Map(), total: 0, facets: new Map() };
  let results = [];
  let rendered = 0;
  let shown = null;              // item in the viewer
  let loadState = '';            // of the full-size image: missing, loading, error or ready
  let pushedHistory = false;

  const norm = (s) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const bare = (s) => s.replace(/[^\p{L}\p{N}\s]+/gu, '');
  const thumbUrl = (it) => `t/${it.id.slice(0, 2)}/${it.id}.webp`;
  const fullUrl = (it) => `https://cdn.jsdelivr.net/gh/${data.repo}@${data.commit}/images/` +
    it.p.split('/').map(encodeURIComponent).join('/');
  const size = (bytes) => bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;
  const rowOf = (key) => key.slice(0, key.indexOf('.'));
  const shipOf = (it) => (it.c === 'paintings' && ships[it.n]) || null;
  const catLabel = (id) => (cats.has(id) ? cats.get(id)[lang] || cats.get(id).en : id);
  const nameOf = (it) => (lang === 'zh' && shipOf(it) && shipOf(it).z) || it.n;
  const skinOf = (it) => (lang === 'zh' && it.z) || it.k;
  const variantOf = (v) => (lang === 'zh' ? zhVariant(v) : v);
  const subtitle = (it) => it.c === 'paintings'
    ? [skinOf(it), it.v && variantOf(it.v)].filter(Boolean).join(' · ')
    : [catLabel(it.c), it.g].filter(Boolean).join(' · ');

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

  // ---------- state in the URL: #q=akagi&c=paintings&v=1&f=r.ssr,t.cv&i=<id> ----------
  function readHash() {
    const params = new URLSearchParams(location.hash.slice(1));
    state.q = params.get('q') || '';
    state.c = cats.has(params.get('c')) ? params.get('c') : '';
    state.v = params.get('v') === '1';
    state.f = new Set((params.get('f') || '').split(',').filter((key) => options.has(key)));
    return params.get('i') || '';
  }

  function hashFor(id) {
    const params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.c) params.set('c', state.c);
    if (state.v) params.set('v', '1');
    if (state.f.size) params.set('f', [...options.keys()].filter((key) => state.f.has(key)).join(','));
    if (id) params.set('i', id);
    const text = params.toString().replace(/%2C/g, ',');
    return text ? '#' + text : location.pathname + location.search;
  }

  const stateKey = () => [state.q, state.c, state.v, [...state.f].sort().join(',')].join('|');

  // ---------- page text ----------
  function translatePage() {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    document.title = t('title');
    for (const node of document.querySelectorAll('[data-t]')) node.textContent = t(node.dataset.t);
    for (const node of document.querySelectorAll('[data-t-attr]')) {
      for (const pair of node.dataset.tAttr.split(',')) {
        const [attr, key] = pair.split(':');
        node.setAttribute(attr, t(key));
      }
    }
    const other = LANGS.find((l) => l !== lang);
    ui.lang.textContent = TEXT[other].langName;
    ui.lang.lang = other === 'zh' ? 'zh-CN' : 'en';
    ui.lang.title = TEXT[other].switchTo;
    ui.lang.dataset.next = other;
  }

  function renderFooter() {
    ui.foot1.innerHTML = t('foot1');
    // the repository and date come from the index; check them before they go into HTML
    const repo = /^[\w.-]+\/[\w.-]+$/.test(data.repo) ? data.repo : 'hhdqirui/AzurLane_painting_scraper';
    ui.foot2.innerHTML = t('foot2', repo);
    ui.foot2.append(' ', t('updated', String(data.generated)));
  }

  function renderNames() {
    const seen = new Map();
    for (const it of items) if (it.c === 'paintings' && !seen.has(it.n)) seen.set(it.n, (shipOf(it) || {}).z || '');
    const zh = lang === 'zh';
    const list = [...seen].map(([en, cn]) => (zh && cn ? [cn, en] : [en, '']));
    const collator = new Intl.Collator(zh ? 'zh' : 'en');
    list.sort((a, b) => collator.compare(a[0], b[0]));
    ui.names.replaceChildren(...list.map(([value, label]) => el('option', label ? { value, label } : { value })));
  }

  function setLang(next) {
    lang = next;
    remember(next);
    const url = new URL(location.href);
    if (url.searchParams.has('lang')) {      // keep a ?lang= link from undoing the choice on reload
      url.searchParams.set('lang', next);
      history.replaceState(history.state, '', url);
    }
    translatePage();
    if (!data) {
      ui.status.textContent = loadError ? t('loadError', loadError) : t('loading');
      return;
    }
    renderFooter();
    renderNames();
    labelFilters();
    renderChips();
    renderStatus();
    for (const link of ui.grid.children) fillCard(link, results[Number(link.dataset.pos)]);
    if (ui.viewer.open && shown) showInfo(shown);
  }

  ui.lang.addEventListener('click', () => setLang(ui.lang.dataset.next));
  translatePage();
  ui.status.textContent = t('loading');

  // ---------- loading ----------
  let loadError = '';
  fetch(document.body.dataset.index)
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    })
    .then(start)
    .catch((error) => {
      loadError = error.message;
      ui.status.textContent = t('loadError', loadError);
    });

  function start(index) {
    data = index;
    items = index.items;
    ships = index.ships || {};
    cats = new Map(index.categories.map((c) => [c.id, c]));
    for (const row of index.filters || []) {
      filterRows.set(row.id, row);
      for (const option of row.options) options.set(option.id, Object.assign({ row: row.id }, option));
    }
    items.forEach((it, i) => {
      byId.set(it.id, it);
      const ship = shipOf(it);
      it.keys = new Set([...(ship ? ship.a : []), ...(it.a || [])]);
      const cat = cats.get(it.c) || {};
      const words = [it.n, ship && ship.z, it.k, it.z, it.v, it.v && zhVariant(it.v), it.g, it.x, it.f, cat.en, cat.zh];
      it.hay = norm(words.filter(Boolean).join(' '));
      it.hay += ' ' + bare(it.hay);
      if (it.c === 'paintings') {
        it.grp = `${it.n}|${it.k || ''}`;
        if (!groups.has(it.grp)) groups.set(it.grp, []);
        groups.get(it.grp).push(i);
        if (!it.v && !leaders.has(it.grp)) leaders.set(it.grp, i);
      }
    });
    for (const [key, members] of groups) if (!leaders.has(key)) leaders.set(key, members[0]);
    buildFilters();

    const id = readHash();
    syncControls();
    renderFooter();
    renderNames();
    labelFilters();
    apply();
    if (byId.has(id)) openViewer(byId.get(id), false);
  }

  // ---------- searching and filtering ----------
  function score(it, query) {
    const names = [norm(it.n)];
    const ship = shipOf(it);
    if (ship && ship.z) names.push(norm(ship.z));
    if (names.includes(query)) return 0;
    if (names.some((n) => n.startsWith(query)) || [it.k, it.z].some((s) => s && norm(s) === query)) return 1;
    if (names.some((n) => n.includes(query))) return 2;
    return 3;
  }

  function compute() {
    const query = norm(state.q).trim();
    const terms = query.split(/\s+/).filter(Boolean);
    const matches = (it) => terms.every((term) => it.hay.includes(term));
    const active = new Map();      // row -> selected keys
    for (const key of state.f) {
      if (!active.has(rowOf(key))) active.set(rowOf(key), []);
      active.get(rowOf(key)).push(key);
    }
    // '' if the item passes every row, the row's id if it fails only that row, null otherwise
    const failing = (it) => {
      let miss = '';
      for (const [row, keys] of active) {
        if (keys.some((key) => it.keys.has(key))) continue;
        if (miss) return null;
        miss = row;
      }
      return miss;
    };
    const counts = new Map();
    const facets = new Map();      // filter key -> cards it would show with the other rows as they are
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
      const miss = active.size ? failing(pick) : '';
      if (miss === null) continue;
      const inCategory = !state.c || pick.c === state.c;
      if (inCategory) {
        for (const key of pick.keys) if (!miss || rowOf(key) === miss) facets.set(key, (facets.get(key) || 0) + 1);
      }
      if (miss) continue;
      total++;
      counts.set(pick.c, (counts.get(pick.c) || 0) + 1);
      if (inCategory) list.push(pick);
    }
    if (terms.length) {
      const ranked = list.map((it, i) => [score(it, query), i, it]);
      ranked.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      return { list: ranked.map((r) => r[2]), counts, total, facets };
    }
    return { list, counts, total, facets };
  }

  function apply() {
    last = compute();
    results = last.list;
    renderChips();
    renderStatus();
    renderFilters();
    ui.grid.replaceChildren();
    rendered = 0;
    renderMore();
  }

  function renderStatus() {
    const n = last.list.length;
    if (!n) {
      ui.status.textContent = state.q ? t('noMatch', state.q) : state.f.size ? t('noFilterMatch') : t('empty');
    } else {
      const hidden = !state.v && (!state.c || state.c === 'paintings');
      ui.status.textContent = [t('summary', n, state.q), state.f.size ? t('filtersOn', state.f.size) : '',
        hidden ? t('variantsHidden') : ''].filter(Boolean).join(' · ');
    }
    ui.statusClear.hidden = !state.f.size;
  }

  function renderChips() {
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
    ui.chips.replaceChildren(chip('', t('all'), last.total),
      ...data.categories.map((c) => chip(c.id, catLabel(c.id), last.counts.get(c.id) || 0)));
  }

  // ---------- filter panel ----------
  function buildFilters() {
    for (const row of filterRows.values()) {
      const label = el('span', { className: 'f-label', id: `f-${row.id}` });
      const box = el('div', { className: 'f-opts' });
      box.setAttribute('role', 'group');
      box.setAttribute('aria-labelledby', label.id);
      let collab = false;
      for (const option of row.options) {
        if (option.x && !collab) {
          collab = true;
          box.append(el('span', { className: 'f-sep' }));
        }
        const button = el('button', { type: 'button', className: 'chip f-opt' + (option.x ? ' collab' : '') },
          el('span'), el('span', { className: 'n' }));
        button.addEventListener('click', () => toggleFilter(option.id));
        optionButtons.set(option.id, button);
        box.append(button);
      }
      rowLabels.set(row.id, label);
      ui.filterRows.append(el('div', { className: 'f-row' }, label, box));
    }
    ui.filterToggle.hidden = !filterRows.size;
  }

  function labelFilters() {
    for (const [id, label] of rowLabels) label.textContent = filterRows.get(id)[lang];
    for (const [key, button] of optionButtons) button.firstChild.textContent = options.get(key)[lang];
  }

  function renderFilters() {
    for (const [key, button] of optionButtons) {
      const n = last.facets.get(key) || 0;
      const on = state.f.has(key);
      button.setAttribute('aria-pressed', String(on));
      button.classList.toggle('empty', !n && !on);
      button.lastChild.textContent = fmt(n);
    }
    ui.filterBadge.textContent = state.f.size;
    ui.filterBadge.hidden = !state.f.size;
    ui.filterClear.disabled = !state.f.size;
  }

  function toggleFilter(key) {
    if (state.f.has(key)) state.f.delete(key);
    else state.f.add(key);
    // the filters only select paintings, so another collection would show nothing
    if (state.f.size && state.c && state.c !== 'paintings') state.c = '';
    update();
    window.scrollTo({ top: 0 });
  }

  function clearFilters() {
    state.f.clear();
    update();
  }

  function setPanel(open) {
    ui.filterPanel.hidden = !open;
    ui.filterToggle.setAttribute('aria-expanded', String(open));
  }

  ui.filterToggle.addEventListener('click', () => setPanel(ui.filterPanel.hidden));
  ui.filterClear.addEventListener('click', clearFilters);
  ui.statusClear.addEventListener('click', clearFilters);
  ui.filterPanel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      setPanel(false);
      ui.filterToggle.focus();
    }
  });

  // ---------- grid ----------
  function card(it, position) {
    const link = el('a', { className: 'card', href: hashFor(it.id) });
    link.dataset.pos = position;
    link.style.setProperty('--ar', (it.w / it.h || 1).toFixed(4));
    link.append(el('img', { src: thumbUrl(it), loading: 'lazy', decoding: 'async', width: it.w, height: it.h }),
      el('span', { className: 'cap' }));
    fillCard(link, it);
    return link;
  }

  function fillCard(link, it) {
    link.firstChild.alt = [nameOf(it), subtitle(it)].filter(Boolean).join(' — ');
    link.lastChild.replaceChildren(el('b', { textContent: nameOf(it) }), subtitle(it));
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
    const before = stateKey();
    const id = readHash();
    syncControls();
    if (stateKey() !== before) apply();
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

  function setLoad(value) {
    loadState = value;
    ui.loading.textContent = value === 'missing' ? t('notUploaded')
      : value === 'loading' ? t('loadingFull', size(shown.s))
        : value === 'error' ? t('fullError') : '';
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

    if (it.u === 0) {
      setLoad('missing');
      ui.open.hidden = true;
    } else {
      const url = fullUrl(it);
      setLoad('loading');
      ui.full.dataset.id = it.id;
      ui.full.onload = () => {
        if (ui.full.dataset.id !== it.id) return;
        ui.full.classList.add('ready');
        setLoad('ready');
      };
      ui.full.onerror = () => { if (ui.full.dataset.id === it.id) setLoad('error'); };
      ui.full.src = url;
      ui.open.href = url;
      ui.open.hidden = false;
    }
    const source = sourceUrl(it);
    ui.source.hidden = !source;
    if (source) ui.source.href = source;
    showInfo(it);
  }

  // the text of the info panel, again when the language changes
  function showInfo(it) {
    setLoad(loadState);
    ui.full.alt = [nameOf(it), subtitle(it)].filter(Boolean).join(' — ');
    const at = position(it);
    ui.count.textContent = at >= 0 ? `${fmt(at + 1)} / ${fmt(results.length)}` : '';
    ui.prev.disabled = at <= 0;
    ui.next.disabled = at < 0 || at >= results.length - 1;

    ui.title.textContent = nameOf(it);
    ui.sub.textContent = subtitle(it);

    ui.variantsBox.replaceChildren();
    if (it.grp && groups.get(it.grp).length > 1) {
      for (const i of groups.get(it.grp)) {
        const other = items[i];
        const button = el('button', { type: 'button', className: 'chip',
                                      textContent: other.v ? variantOf(other.v) : t('defaultVariant') });
        button.setAttribute('aria-pressed', String(other === it));
        button.addEventListener('click', () => show(other));
        ui.variantsBox.append(button);
      }
    }

    const ship = shipOf(it);
    const labelsIn = (row) => [...it.keys]
      .filter((key) => rowOf(key) === row && key !== 't.vanguard' && key !== 't.main' && options.has(key))
      .map((key) => options.get(key)[lang]).join(' / ');
    const otherName = lang === 'zh'
      ? [it.n, it.k].filter(Boolean).join(' · ')
      : ship && ship.z ? [ship.z, it.z].filter(Boolean).join(' · ') : '';
    const rows = [
      [t('collection'), catLabel(it.c)],
      it.c === 'paintings' ? null : [t('folder'), it.g],
      ship ? [t('faction'), labelsIn('f')] : null,
      ship ? [t('type'), labelsIn('t')] : null,
      ship ? [t('rarity'), labelsIn('r')] : null,
      it.c === 'paintings' && otherName !== nameOf(it) ? [t('otherName'), otherName] : null,
      [t('size'), it.w ? `${fmt(it.w)} × ${fmt(it.h)} px · ${size(it.s)}` : size(it.s)],
      [t('file'), it.p.split('/').pop()],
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
