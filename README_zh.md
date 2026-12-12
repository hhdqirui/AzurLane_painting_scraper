# 碧蓝航线立绘爬虫
用 Python 写的爬虫，从 [碧蓝航线 Wiki](https://azurlane.koumakan.jp) 下载舰娘立绘。

爬虫会下载**每个舰娘每个皮肤的所有立绘版本**：默认、没有背景（Without BG）、和谐（Censored）、和谐且没有背景（Censored Without BG），以及皮肤立绘里的其他版本。

加上 `--include` 参数，还可以下载图库页面以外的美术资源：剧情 CG、加载画面、漫画、皮肤背景等等。`--include bwiki` 还会下载 [BWIKI](https://wiki.biligame.com/blhx/影画相关) 收录的剧情地图、CG、登录界面和特殊背景。详见[美术资源合集](#美术资源合集)。

## 原理
爬虫不使用浏览器，而是直接调用 Wiki 的 MediaWiki API：
1. 几次查询获取 Wiki 上所有舰娘的图库页面。
2. 一次批量查询检查哪些舰娘的图库页面自上次运行后有改动，只重新读取有改动的 `<舰娘>/Gallery` 页面。
3. 从 Wiki 的图片服务器并行下载原图。

`--include bwiki` 则只读取 BWIKI 上的一个页面。BWIKI 会屏蔽请求太多（几十次以上）的网络，所以每次运行只发一次请求：页面本身就带有所有图片说明和每张原图的链接。第一次运行，以及页面修改后的第一次运行，会再多发一次请求，查询页面上没有显示出来的个别图片。

扫描全部 901 个舰娘大约需要 80 秒；如果没有改动，重新运行只需几秒。之后的下载时间只取决于新图片的数量。

## 只下载新图片
输出文件夹里已存在的图片会被跳过，所以重新运行爬虫只会下载新皮肤。爬虫会在输出文件夹里生成 `manifest.json`，记录已下载的文件和图库缓存，即使 Wiki 以后修改了皮肤名称，已下载的图片仍然能被识别。

每张图片会先写入 `.part` 文件，下载完成后才重命名。可以随时按 Ctrl+C 停止爬虫，重新运行就会从中断的地方继续。

## 文件名
- 皮肤的主立绘：`<舰娘>_<皮肤>.png`，例如 `Akagi_Wedding.png`
- 其他版本：`<舰娘>_<皮肤>_<版本>.png`，例如 `Akagi_Precipice of Sweetness_Without BG.png`

皮肤名称中的标点符号会被去掉。

每个美术资源合集会保存在各自的文件夹里，文件名沿用 Wiki 上的名称（本身已经足够清楚），例如 `comics/Manga 1.png`。剧情图片还会按剧情分成子文件夹，例如 `story/A Rose on the High Tower/Memory A Rose on the High Tower CG 1.png`。

BWIKI 的图片保存在 `bwiki/<栏目>/` 里，例如 `bwiki/loading screens/Bg 00.png`。剧情图片按剧情分文件夹，文件夹名取自页面上的图片说明，例如 `bwiki/story/主线剧情/Bg story 1.png`；少数没有说明的图片直接放在 `bwiki/story/`。图片说明本身（画师署名、描述及其链接）保存在 `bwiki/captions.json`，以图片在 `bwiki/` 里的路径为键。`bwiki/manifest.json` 记录 BWIKI 的下载情况，所以只新增 BWIKI 图片时 `images/manifest.json` 不会改变。

## 美术资源合集
`--include` 可以下载立绘以外的美术资源。Wiki 用分类（Category）整理这些文件，而分类列表里直接带有原图的地址，所以列出所有合集只需要一分钟左右。只有 `bwiki` 例外：它来自中文 BWIKI 的一个页面（见 [BWIKI 图片](#bwiki-图片)）。

| 名称 | 内容 | 文件数 | 大小 |
| --- | --- | ---: | ---: |
| `story` | 剧情 CG 和剧情背景，按剧情分文件夹（共 86 个剧情） | 550 | 794 MB |
| `loading` | 活动加载画面和各阵营的更新画面 | 598 | 694 MB |
| `comics` | 官方漫画 | 401 | 684 MB |
| `juustagram` | 游戏内的 Juustagram 帖子 | 410 | 273 MB |
| `backgrounds` | 皮肤立绘背后的背景图层 | 252 | 147 MB |
| `sirens` | 塞壬的立绘、Q版和头像 | 114 | 83 MB |
| `artwork` | 画廊插画、生活区插画和其他单张插画 | 63 | 57 MB |
| `banners` | 活动横幅 | 285 | 47 MB |
| `icons` | 舰娘头像、船坞头像和 Q 版头像 | 7401 | 253 MB |
| `collectibles` | 纪念册贴纸、勋章、头像框和剧情缩略图 | 853 | 68 MB |
| `bwiki` | 来自中文 BWIKI 的剧情地图和 CG、登录界面和特殊背景 | 1657 | 2.3 GB |

另外有两个快捷名称：`art` 表示英文 Wiki 上插画类的合集，即 `story`、`loading`、`backgrounds`、`sirens` 和 `artwork`（1577 个文件，约 1.8 GB）；`all` 表示全部合集（12584 个文件，约 5.4 GB）。漫画不包含在 `art` 里，需要的话请单独指定。`bwiki` 也不包含在 `art` 里：它和 `story`、`loading`、`backgrounds` 有重叠，只是文件名不同，尺寸也常常不同，需要的话请单独指定。

```
python scraper.py --list-collections             # 显示上面这张表
python scraper.py --include story comics         # 立绘加上这两个合集
python scraper.py --include art                  # 立绘加上全部美术资源
python scraper.py --no-paintings --include art   # 只下载美术资源
python scraper.py --no-paintings --include bwiki # 只下载 BWIKI 的图片
```

### BWIKI 图片
`bwiki` 下载 BWIKI 页面 [影画相关](https://wiki.biligame.com/blhx/影画相关) 里的所有图库，并且总是下载原图。页面上的每个栏目对应一个文件夹：

| 页面栏目 | 文件夹 | 文件数 |
| --- | --- | ---: |
| 剧情地图/关卡背景/CG | `bwiki/story/<剧情>/` | 797 |
| 登录界面/过场图（包括当前登录图） | `bwiki/loading screens/` | 642 |
| 特殊背景 | `bwiki/special backgrounds/` | 178 |
| 早期碧蓝壁纸 | `bwiki/early wallpapers/` | 13 |
| 国服/国际服/日服登录加载图 | `bwiki/update screens/` | 27 |

BWIKI 会暂时屏蔽请求太多的网络。如果爬虫提示 BWIKI 正在限制你的网络，等大约 10 分钟再运行。如果图片下载失败，可以加上 `--workers 2` 重新运行。

## 图片保存在哪里
图片太多太大，放不进 GitHub，所以爬虫默认把图片保存到移动硬盘上的 `E:\github_project\azurlane\images`。用 `--out DIR` 可以保存到别的地方。在 WSL 里也可以写 `E:\...` 这样的 Windows 路径，会自动变成 `/mnt/e/...`。

如果硬盘没有插上，爬虫会报错退出。在 WSL 里还需要先挂载硬盘，否则图片会被保存到 WSL 内部：
```
sudo mkdir -p /mnt/e && sudo mount -t drvfs E: /mnt/e
```

[`images`](https://github.com/hhdqirui/AzurLane_painting_scraper/tree/images) 分支上还有一份旧的图片快照（截至 2026 年 10 月，大约 9.4 GB，不包括 `bwiki`），但不再更新。其中的 `images/` 文件夹包括 `manifest.json`，把它复制到输出文件夹再运行爬虫，就只会下载新的图片。

## 怎么跑
```
pip install -r requirements.txt
python scraper.py
```

参数：

| 参数 | 说明 |
| --- | --- |
| `--ships NAME ...` | 只爬取这些舰娘，例如 `--ships Akagi "Émile Bertin"` |
| `--dry-run` | 只列出将要下载的图片，不下载 |
| `--workers N` | 同时下载的图片数量（默认 4）。不要设太高：请求太多时 Wiki 会暂时屏蔽你的网络 |
| `--out DIR` | 保存图片的文件夹（默认是 `E:\github_project\azurlane\images`） |
| `--include NAME ...` | 同时下载美术资源合集，例如 `--include story comics` 或 `--include art` |
| `--no-paintings` | 不下载立绘，只下载 `--include` 指定的合集 |
| `--list-collections` | 显示 `--include` 支持哪些合集，然后退出 |
| `--force` | 重新读取所有图库，并重新下载已存在的图片 |

如果有下载失败（例如网络错误），会在最后列出，重新运行爬虫即可重试。如果连续很多请求失败，爬虫会自动停止：这通常是 Wiki 暂时限制了你的网络，等一段时间（可能要几个小时）再运行。

## 技术栈
- Python
- requests
- lxml

## 欢迎使用与提交PR

[English](https://github.com/hhdqirui/AzurLane_painting_scraper)
