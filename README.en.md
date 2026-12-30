<div align="center">

<p><a href="README.md">简体中文</a> · <b>English</b></p>

<h1>Achievement Collection</h1>

<p><strong>Every game you have 100%-completed, bound into an album you can flip through.</strong></p>

<p>A Steam Millennium plugin · works with the stock Steam client and with other themes</p>

<p>
  <a href="https://github.com/Kevin0036/steam_achievement_improve/releases/latest"><img src="https://img.shields.io/github/v/release/Kevin0036/steam_achievement_improve?label=latest&color=c9a55c" alt="Latest release"></a>
  <a href="https://github.com/Kevin0036/steam_achievement_improve/releases"><img src="https://img.shields.io/github/downloads/Kevin0036/steam_achievement_improve/total?label=downloads&color=4c88f2" alt="Downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Kevin0036/steam_achievement_improve?label=license" alt="License"></a>
</p>

<p>
  <a href="#installation"><b>Installation</b></a> · <a href="#features">Features</a> · <a href="#settings">Settings</a> · <a href="#notes">Notes</a> · <a href="#support">Support</a>
</p>

</div>

> **About language:** the plugin interface is currently in Simplified Chinese only. English support for the plugin itself is planned. The screenshots below show the Chinese interface.

![Finish a game, get its card, and it joins the album in your Steam library](docs/images/show-hero.en.webp)

## Installation

Download the latest version from [Releases](https://github.com/Kevin0036/steam_achievement_improve/releases/latest) and pick the package that fits you:

| | For | Download |
| --- | --- | --- |
| **All-in-one package** | You have never installed Millennium and want everything set up in one go | `AchievementCollection-Lazy-<version>-Windows.zip` |
| **Plugin package** | You already use Millennium | `AchievementCollection-Plugin-<version>-Windows.zip` |

**All-in-one package**: unzip it and double-click `Install.bat`. The script finds Steam and installs Millennium and the plugin. If Millennium is already installed, the same script only updates the plugin and leaves your other themes and plugins alone.

**Plugin package**:

1. Install and enable [Millennium](https://github.com/SteamClientHomebrew/Millennium).
2. Unzip the package and put the whole `AchievementCollection` folder into `<Steam install folder>/millennium/plugins/`.
3. Restart Steam and enable 「成就收藏册」 (Achievement Collection) in Millennium's plugin list.
4. Restart Steam once more. 「★ 成就卡包」 (Achievement Card Pack) now appears in the top menu of your library.

**Updating**: the plugin checks for a new version every time you open the card pack, and shows a reminder in the top-right corner of the album while one is available. Click 「自动更新」 (Update automatically), then restart Steam. Your settings and album cache are kept.

## Features

### Achievement card pack

Adds a 「成就卡包」 page to your Steam library that binds every 100%-completed game into an album you can flip left and right. Each card shows the game's cover, completion date, achievement count, rare achievements and playtime.

- **Cover**: the album opens on its cover. Click it or scroll to open, and it flips back to the page you left.
- **Turning pages**: scroll the mouse wheel, or click anywhere on the left or right page.
- **Quick flip**: click or drag the bookmark to jump to the other end of the album. When you come back, it remembers where you were.
- **Layout**: one large card per page, or four small cards per page.
- **Playtime**: cards show your total playtime by default. You can switch to 「全成就时长」 (time to 100%), which is how long you had played when you unlocked the last achievement. Older cards are estimated automatically, and a figure that cannot be pinned down is written with "≤".
- **Binding**: 「顺序入册」 (In order) sorts cards from oldest to newest completion, so each new game goes at the end. 「最新优先」 (Newest first) puts new cards at the front.

The first time you open it, a hands-on guide takes you from the front cover to the back: a pointer shows each move on the album, and you earn a stamp for doing it yourself. To see it again later, click 「查看引导」 (View guide) in the settings.

![Four cards per page](docs/images/cardpack-4up.webp)

### Front and back covers

![Front and back covers](docs/images/show-covers.en.webp)

There are two cover styles, switchable in the settings:

- **Poster wall** (海报墙): a wall built from the covers of your completed games.
- **Gilded crest** (烫金纹章): each of the four albums has its own crest.

Turn past the last page to reach the back cover. It lists your total cards, gold and silver trophies and playtime, along with your first and latest cards.

### Clear sleeves and card inspection

![Clear sleeves and a card pulled out](docs/images/show-inspect.en.webp)

Cards sit behind a clear film with a thumb notch on the side. Press and hold the left mouse button on a card and drag it out: drag to turn it, press F to flip it, and press Esc to put it back. Click 「重新入册」 (Replay entrance) to watch the card's entrance animation again.

### Achievement sets

Steam now splits a game's base-game and DLC achievements into separate achievement sets, and the card pack judges completion set by set:

- **Base-game set complete**: the game goes into the album with a blue badge in the middle of its card. A DLC set released later will not push it out of the album.
- **Base game and every DLC set complete**: the badge turns blue on the left and purple on the right. The gold and silver trophy counts include the DLC achievements, and the day you completed every set is written above them. A card that is already in the album gets upgraded the next time you open the card pack.

The completion date on a card is always the day you completed the base game, so an upgraded card keeps its place in the album.

<img src="docs/images/card-all-sets.webp" width="300" alt="An achievement card with the blue-and-purple badge">

### Album styles

Four albums, each with its own paper, cover, bookmark and frames. Switch between them in the settings; the change applies immediately.

<table>
  <tr>
    <td width="50%"><img src="docs/images/album-grid.webp" alt="Black grid card"></td>
    <td width="50%"><img src="docs/images/album-dots.webp" alt="Dotted journal"></td>
  </tr>
  <tr>
    <td align="center"><b>Black grid card</b> (方格黑卡)<br>Black card stock with a faint grid and printed frames</td>
    <td align="center"><b>Dotted journal</b> (墨点手账)<br>Warm black paper with a dot grid, hand-drawn ink lines and washi tape</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/album-astral.webp" alt="Lunar star chart"></td>
    <td width="50%"><img src="docs/images/album-velvet.webp" alt="Green felt table"></td>
  </tr>
  <tr>
    <td align="center"><b>Lunar star chart</b> (月相星图)<br>A deep-blue star chart with scale rings, a row of moon phases and a purple bookmark</td>
    <td align="center"><b>Green felt table</b> (绿绒牌桌)<br>Green baize with a wooden rail and poker chips at the corners</td>
  </tr>
</table>

### Year pages

The album is grouped by the year you completed each game, and every year opens with four pages.

**The year page and Favorites of the year** share one spread: on the left are the year's stats and three badge stamps, on the right are your three favorite games. You choose the stamps and ticket stubs yourself.

![Year page and Favorites of the year](docs/images/year-pages.webp)

**Monthly footprints** and **the year's index** sit before and after that spread. The footprints show how your year went, and you can click a month to see every game from it. Click a row in the index to jump to that card.

<table>
  <tr>
    <td width="50%"><img src="docs/images/year-months.webp" alt="Monthly footprints"></td>
    <td width="50%"><img src="docs/images/year-index.webp" alt="The year's index"></td>
  </tr>
  <tr>
    <td align="center"><b>Monthly footprints</b><br>Which games you completed each month; click a month to see them all. Also your most productive month, your longest game and the game with the most rare achievements</td>
    <td align="center"><b>The year's index</b><br>Every game of the year; click a row to jump to its page. In a busy year the index is split into sheets you flip within the page</td>
  </tr>
</table>

A column of year tabs also runs along the fore-edge of the album; click one to jump to that year.

<details>
<summary>More details</summary>

- When you reach a year page, a red seal stamps down and three postmarks follow one after another. If your system has "reduce motion" turned on, they appear without animation.
- For each game you can pick a regular badge (levels 1–5), a foil badge, or the game's cover. Games without a badge are marked as such.
- The No. 1 ticket stub gets a red 「FAVORITE OF THE YEAR · No.1」 seal.
- Games without a completion date go into an 「更早」 (Earlier) group at the very front, which has no year pages.

</details>

### New cards

After you complete a game, the next time you open the card pack you see its card move into a reserved slot. The animation depends on how long you played:

- **Under 15 hours**: the quickest entrance. Lightning and fire take turns.
- **15–50 hours** (and games whose playtime cannot be read): the card rises from the middle of the page, flips over and slides into its sleeve from the side.
- **Over 50 hours**: the page dims, the card is slowly lifted, held up for a moment and then set down.

Each tier has its own soft sound; turn off 「入册音效」 (Card sound) in the settings if you prefer silence. If you leave halfway or close Steam, nothing is missed: the animation plays again the next time you open the card pack.

<table>
  <tr>
    <td width="50%"><img src="docs/images/intro-lightning.webp" alt="Quick completion: lightning"></td>
    <td width="50%"><img src="docs/images/intro-fire.webp" alt="Quick completion: fire"></td>
  </tr>
  <tr>
    <td align="center"><b>Lightning</b><br>Under 15 hours; one strike, then a current runs along the frame</td>
    <td align="center"><b>Fire</b><br>Under 15 hours; fire burns up from the bottom of the slot and reveals the card</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/intro-standard.webp" alt="Standard"></td>
    <td width="50%"><img src="docs/images/intro-heavy.webp" alt="Heavy"></td>
  </tr>
  <tr>
    <td align="center"><b>Standard</b><br>15–50 hours; rise, flip, slide in from the side</td>
    <td align="center"><b>Heavy</b><br>Over 50 hours; lifted, admired, then set down</td>
  </tr>
</table>

### Reading room

Lend your album to friends. When you send it out you get a 9-digit lending code. Your friend enters it in the reading room inside the client, or at <https://kevin0036.github.io/>, and can flip through a read-only copy on a computer or a phone.

![Reading room](docs/images/borrow-room.webp)

### Completionist showcase

Redesigns the completionist showcase on your Steam Community profile: covers are cropped consistently, the achievement count becomes an info bar, and each game gets a gold badge and a hover effect. Covers of region-locked or delisted games are recovered where possible.

<img src="docs/images/showcase.gif" width="640" alt="Completionist showcase">

### Library & achievement UI polish

Extends the album's visual style to everyday achievement views across the Steam client and profile, active as soon as Steam starts:

- **Library completion cards**: when sorting your library by % of achievements complete, each card gets a clean optical progress bar, ambient bottom glow and percentage readout — gold-blue glow for 100% base game, and aurora styling with a star crest when all DLC sets are complete.

![Library completion cards](docs/images/library-horizon.webp)

- **Game page, achievement details & recent activity**: unified luminous progress bars (with blue base / purple DLC segments and subtle stardust shimmer on hover or 100%), redesigned dark-silver empty badges for incomplete games, cleaner achievement rows and a compact single-line summary bar.

![Game page and achievement details polish](docs/images/game-ach-polish.webp)

- **Bottom-bar pixel pets**. An orange crab, a purple cat and a white dragon live above the Library download bar. Click to play, press and hold to pet, right-click to feed or drag one onto a friend to stack them. They sleep on Store and Profile pages. You can turn them off in Settings.

![Bottom-bar pixel pets](docs/images/pixel-pets.webp)

### Visiting friends and the weekly letter

- **Friends drop by**: when a friend starts a game, a small animal that stands for them runs into the Library bottom bar with that game's cover on its head. There are six kinds, colored after your friend's avatar. Your three pets go over to high-five, pass a ball or share a snack, and dropping a pet next to a guest starts a game right away. Click a guest to chat with that friend; right-click to send it home.
- **Friends' new cards**: if friends completed games in the last 7 days, a letter arrives next to your pets, at most once a week. Open it to see their new cards.

Both can be turned off in the settings. Friend data is read on your computer only and is never uploaded.

### Steam Replay

In the Steam client, open Steam Replay 2026 to see the album's base game and DLC badges. Click 「一键截图并复制」 to expand the completed sets and copy a single PNG with their covers, badges, names and dates. If clipboard access fails, the plugin attempts to download the image.

![Steam Replay image](docs/images/steam-replay.webp)

### Print-ready export

![Covers and foil layer](docs/images/show-print.en.webp)

Exports the front and back covers, achievement cards (front, back and foil layer), Favorites ticket stubs and badge stamps as 300 DPI print files with 3 mm bleed, ready to send to a printer. Find it under 「设置」 (Settings) → 「印刷素材」 (Print assets) in the top-right corner of the album.

The covers follow your current album and cover style, and measure 165 × 210 mm after trimming. The gilded crest also comes with a separate transparent foil layer.

You don't have to export every card: click 「选择」 (Select) next to 「成就卡片」 (Achievement cards) to pick cards by year or by searching for a game name. File numbers still follow the numbering in the album.

Check 「无边框背面」 (Borderless back) to fit the full cover to the 820 × 1120 px back, including the bleed. The front and foil layer stay unchanged. The standard border remains the default.

## Settings

Adjust these under 「设置」 in the top-right corner of the album, or in the 「成就收藏册」 panel of the Millennium sidebar:

| Option | Default | Description |
| --- | --- | --- |
| 单页卡片数量 (Cards per page) | 1 | One or four cards per page. |
| 装订方式 (Binding) | 顺序入册 (In order) | In order, or newest first. |
| 册子风格 (Album style) | 方格黑卡 (Black grid card) | Black grid card, dotted journal, lunar star chart or green felt table. |
| 封面样式 (Cover style) | 海报墙 (Poster wall) | Poster wall or gilded crest. |
| 扉页统计 (Title page stats) | On | Totals such as cards and trophies on the title page and back cover. |
| 年份特殊页 (Year pages) | On | Group cards by completion year and add four pages at the start of each year. |
| 书口年份索引 (Year tabs) | On | Year tabs on the fore-edge; click one to jump to that year. Requires year pages. |
| 卡面时长 (Playtime on cards) | 总时长 (Total) | Total playtime or time to 100%. Switch it under 「设置」 on the album page. |
| 入册音效 (Card sound) | On | Soft sounds that follow the new-card animation. |
| 徽章立体内线 (Badge inner bevel) | On | Subtle bevel line inside the star badge; turn off for a flatter fill. |
| 读取完成日期 (Read completion dates) | On | When off, completion dates are not filled in for each card, and the card pack opens faster. |
| 底部栏像素桌宠 (Bottom-bar pixel pets) | On | Three interactive pixel pets on the Library download bar. |
| 好友宠物串门 (Friends drop by) | On | A friend's animal visits the bottom bar when they start a game. Requires the pixel pets. |
| 好友新卡快报 (Friends' new cards) | On | A letter when friends completed games in the last 7 days, at most once a week. Requires the pixel pets. |
| 手动填写 (Manual entry) | — | Fill in dates and playtime by hand in the card pack, and clear them with one click. |

## Notes

- Requires the Steam client and Millennium. The plugin does not change Steam's own interface and contains no theme; fonts and colors follow whatever theme you use.
- The card pack reads achievement and library data the Steam client already has. On first use, the games you have already completed become the baseline, and no new-card animation plays for them.
- If a fresh Steam install has no achievement progress cache yet, the card pack asks Steam to build one, which can take a few seconds.
- If a game adds new achievements and you complete it again, it goes into the album as a new card. For games that use achievement sets, a new DLC set does not affect the base-game card.
- Showcase covers and badges depend on resources available on Steam; when they cannot be loaded, a placeholder or a "no badge" mark is shown.
- **Network access**: update checks go to GitHub, covers and badges come from Steam's official CDN, fonts come from Google Fonts, and the reading room connects to the share server.
- **Friends**: visits and the weekly letter use the friend activity and achievements your Steam client can see. Anything a friend keeps private stays hidden.
- **Privacy**: friend data stays on your computer. A snapshot is uploaded only when you choose to send out your album. It contains your nickname, avatar, friend code (so friends can add you) and the album contents, but no login information. You can take it back at any time, and the lending code stops working immediately.

## Support

Making this takes a lot of work. If you'd like to buy me a coffee, I'd really appreciate it~

[Afdian · a membership platform connecting creators and fans](https://afdian.com/a/Kevin0036)

## Acknowledgements

The theme version of Achievement Collection was built on [SpaceTheme](https://github.com/SpaceTheme/Steam) (MIT), and the album's look and interactions carry on its style. Thanks to the SpaceTheme authors and all contributors.

The reading room's background music is *Rain with Cappuccino (Lofi Remix)* by Venvn and HANA, used with the creators' permission. The music is not included in this repository and is not covered by this project's MIT license.

If you'd like to contribute, see [dev/README.md](dev/README.md) (in Chinese) for how to build and preview.

MIT License · Copyright (c) 2023-2026 SpaceTheme
