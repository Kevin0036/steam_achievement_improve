<div align="center">

<p><b>简体中文</b> · <a href="README.en.md">English</a></p>

<h1>成就收藏册</h1>

<p><strong>把每一款完美通关的游戏，收进一本可以翻阅的收藏册。</strong></p>

<p>Steam Millennium 插件 · 原版 Steam 和其他主题下都能用</p>

<p>
  <a href="https://github.com/Kevin0036/steam_achievement_improve/releases/latest"><img src="https://img.shields.io/github/v/release/Kevin0036/steam_achievement_improve?label=%E6%9C%80%E6%96%B0%E7%89%88%E6%9C%AC&color=c9a55c" alt="最新版本"></a>
  <a href="https://github.com/Kevin0036/steam_achievement_improve/releases"><img src="https://img.shields.io/github/downloads/Kevin0036/steam_achievement_improve/total?label=%E4%B8%8B%E8%BD%BD%E9%87%8F&color=4c88f2" alt="下载量"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Kevin0036/steam_achievement_improve?label=%E8%AE%B8%E5%8F%AF%E8%AF%81" alt="许可证"></a>
</p>

<p>
  <a href="#安装"><b>安装</b></a> · <a href="#功能">功能</a> · <a href="#设置">设置</a> · <a href="#说明">说明</a> · <a href="#打赏">打赏</a>
</p>

</div>

![打满一款游戏，得到一张卡，收进 Steam 库里的册子](docs/images/show-hero.webp)

## 安装

到 [Releases](https://github.com/Kevin0036/steam_achievement_improve/releases/latest) 下载最新版本，按你的情况选一个：

| | 适合 | 下载 |
| --- | --- | --- |
| **懒人包** | 没装过 Millennium，想一步到位 | `AchievementCollection-Lazy-版本号-Windows.zip` |
| **插件版** | 已经在用 Millennium | `AchievementCollection-Plugin-版本号-Windows.zip` |

**懒人包**：解压后双击 `Install.bat`，脚本会自动找到 Steam，装好 Millennium 和插件。已经装过 Millennium 也能用它更新插件，不会动你的其他主题和插件。

**插件版**：

1. 安装并启用 [Millennium](https://github.com/SteamClientHomebrew/Millennium)。
2. 解压后，把 `AchievementCollection` 整个文件夹放进 `<Steam 安装目录>/millennium/plugins/`。
3. 重启 Steam，在 Millennium 的插件列表里启用「成就收藏册」。
4. 再重启一次 Steam，库顶部菜单里就会出现「★ 成就卡包」。

**更新**：每次进入卡包都会检查新版本，有新版时卡册右上角会一直显示提醒。点「自动更新」后重启 Steam 即可，设置和卡册缓存都会保留。

## 功能

### 成就卡包

在 Steam 库中新增一页「成就卡包」，把所有全成就游戏装订成一本可以左右翻阅的收藏册。卡片记录游戏封面、完成日期、成就数、稀有成就和游玩时长。

- **封面**：打开先看到封面，点一下或滚动滚轮翻开，会自动回到上次离开的那一页。
- **翻页**：滚动滚轮，或者点击左右两页的任意位置。
- **快速翻阅**：点击或下拉书签，直接翻到册子另一端，回来时记得上次的位置。
- **版式**：一页一张大卡，或者一页四张小卡。
- **装订**：「顺序入册」按完成时间从旧到新排，新打完的接在最后；「最新优先」把新卡排在前面。

第一次打开时，新手引导会带你把册子从封面玩到封底：一只指针在书上演示，照着做就盖一枚章。之后想再看，在设置里点「查看引导」。

![一页四张](docs/images/cardpack-4up.webp)

### 封面与封底

![册子的封面和封底](docs/images/show-covers.webp)

封面有两种，在设置里切换：

- **海报墙**：用你的全成就游戏封面拼成一面墙。
- **烫金纹章**：四款册子各有一套自己的纹章。

翻过最后一页就是封底，上面记着收藏卡、金杯、银杯和游玩时长的合计，还有第一张和最近一张卡。

### 透明卡袋与检视

![透明卡袋和抽出来的卡片](docs/images/show-inspect.webp)

卡片插在一层透明膜里，侧边留着取卡口。在卡片上按住左键往外拖，就能把它抽出来：左右拖动转着看，按 F 翻面，按 Esc 放回去。

### 成就集合

Steam 现在会把本体和 DLC 的成就分成不同的「成就集合」，卡包也按集合来判定：

- **本体集合全成就**：收进册子，卡片中央是蓝色徽章。之后出了新的 DLC 集合，也不会把它挤出册子。
- **本体和全部 DLC 集合都全成就**：徽章换成左蓝右紫，金杯、银杯算上 DLC 成就，杯数上方记下全部集合达成的那天。已经在册子里的卡会在你下次进入卡包时翻新一次。

卡片上的完成日期始终是本体打满的那天，所以翻新后卡片的位置不变。

<img src="docs/images/card-all-sets.webp" width="300" alt="蓝紫徽章的成就卡片">

### 册子风格

四本册子，纸张、书皮、书签和边框各不相同。在设置里切换，立即生效。

<table>
  <tr>
    <td width="50%"><img src="docs/images/album-grid.webp" alt="方格黑卡"></td>
    <td width="50%"><img src="docs/images/album-dots.webp" alt="墨点手账"></td>
  </tr>
  <tr>
    <td align="center"><b>方格黑卡</b><br>黑卡纸配极淡的方格和印刷边框</td>
    <td align="center"><b>墨点手账</b><br>暖黑纸配点阵，手绘墨线和纸胶带</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/album-astral.webp" alt="月相星图"></td>
    <td width="50%"><img src="docs/images/album-velvet.webp" alt="绿绒牌桌"></td>
  </tr>
  <tr>
    <td align="center"><b>月相星图</b><br>深蓝星图，刻度环、一排月相和紫色书签</td>
    <td align="center"><b>绿绒牌桌</b><br>绿色台呢配木质桌边，四角压着筹码</td>
  </tr>
</table>

### 年份特殊页

收藏册按完成年份分组，每一年的开头有四页。

**年份页与年度最爱**摊开在同一个跨页上：左边是这一年的数据和三枚徽章邮票，右边是你最喜欢的三款游戏。邮票和票根都可以自己挑。

![年份页与年度最爱](docs/images/year-pages.webp)

**月份足迹**和**本年目录**分别在这个跨页的前后：足迹让你看到这一年是怎么走过来的，点一个月就能展开看当月的每一款；目录点一行就能翻到那张卡。

<table>
  <tr>
    <td width="50%"><img src="docs/images/year-months.webp" alt="月份足迹"></td>
    <td width="50%"><img src="docs/images/year-index.webp" alt="本年目录"></td>
  </tr>
  <tr>
    <td align="center"><b>月份足迹</b><br>每个月打满了哪些游戏，点一个月展开看全部；还有最高产的月份、最久和稀有成就最多的一款</td>
    <td align="center"><b>本年目录</b><br>这一年的全部游戏，点一行直接翻到那一页；一年打得多时在页内分张翻看</td>
  </tr>
</table>

书口还有一列年份标签，点一下直接跳到那一年。

<details>
<summary>更多细节</summary>

- 翻到年份页时红章盖下，三个邮戳随后一枚接一枚补上；系统开启「减少动态效果」时直接显示，不播动画。
- 每款游戏可选普通 1–5 级或闪亮徽章，也可以直接用封面代替，没有徽章图案的游戏会标注出来。
- 第 1 名的票根上会盖一枚「FAVORITE OF THE YEAR · No.1」红章。
- 没有完成日期的游戏归入最前面的「更早」一组，不生成年份页。

</details>

### 新卡入册

新完成一款游戏后，第一次进入卡包会看到它住进预留的卡槽。演出按这款游戏玩了多久分成三档：

- **15 小时以内**：演出最快，闪电和火焰轮流播放。
- **15–50 小时**（以及读不到时长的游戏）：卡片从书页中央浮现、翻面，再从侧边插进卡袋。
- **50 小时以上**：书页暗下来，卡片被慢慢托起、端详一会儿，再稳稳放下。

每一档都有配套的声音，不想要的话在设置里关掉「入册音效」。中途离开或关闭 Steam 也不会漏掉，下次进入时会重新播放。

<table>
  <tr>
    <td width="50%"><img src="docs/images/intro-lightning.webp" alt="快速通关：闪电"></td>
    <td width="50%"><img src="docs/images/intro-fire.webp" alt="快速通关：火焰"></td>
  </tr>
  <tr>
    <td align="center"><b>闪电</b><br>15 小时以内，一道电劈下来，电流沿着边框走</td>
    <td align="center"><b>火焰</b><br>15 小时以内，火从卡槽底往上烧，卡片从火里露出来</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/intro-standard.webp" alt="标准"></td>
    <td width="50%"><img src="docs/images/intro-heavy.webp" alt="厚重"></td>
  </tr>
  <tr>
    <td align="center"><b>标准</b><br>15–50 小时，浮现、翻面、侧着插进去</td>
    <td align="center"><b>厚重</b><br>50 小时以上，托起端详，再稳稳放下</td>
  </tr>
</table>

### 借阅室

把你的册子寄给朋友看。寄出后会得到一个 9 位借阅码，朋友在客户端的借阅室，或者打开 <https://kevin0036.github.io/> 输入借阅码，就能翻阅一份只读副本，电脑和手机都可以。

![借阅室](docs/images/borrow-room.webp)

### 完满主义者展柜

重新设计 Steam 社区个人资料里的完满主义者展柜：封面统一裁切，成就数改成信息条，加上金色徽章和悬停效果。锁区或下架的游戏也会尽量找回封面。

<img src="docs/images/showcase.gif" width="640" alt="完满主义者展柜">

### 游戏库与成就界面美化

把卡册的视觉语言延伸到 Steam 客户端与社区的常用成就视图，Steam 启动后即生效：

- **游戏库完成度卡片**：按「完成成就百分比」排序时，底部换上光学进度条、氛围底光与百分比数字；本体 100% 为蓝金双辉，本体与全部 DLC 集合 100% 升级为极光星仪样式。

![游戏库完成度卡片](docs/images/library-horizon.webp)

- **游戏页、成就详情与最近游玩**：统一重绘成就进度条（支持本体蓝 / DLC 紫分段，100% 与悬停时带流光星尘）、未全成就的暗银星形空徽章，以及更干净的成就卡片与精简总览栏。

![游戏页与成就详情美化](docs/images/game-ach-polish.webp)

- **底部栏像素桌宠**。小橙蟹、小紫猫和小白龙住在游戏库「管理下载」上方。点击逗它们玩，长按抚摸，右键投喂，拖到伙伴头上还可以叠起来。切到商店或资料页时自动休眠，也可以在设置里关闭。

![底部栏像素桌宠](docs/images/pixel-pets.webp)

### Steam 年度回顾

在 Steam 客户端打开 2026 年度回顾，「已完成的成就集合」会显示收藏册的本体和 DLC 徽章。点击「一键截图并复制」会展开剩余集合，按回顾顺序把封面、徽章、名称和日期排成一张 PNG 长图。剪贴板不可用时会尝试下载图片。

![年度回顾长图](docs/images/steam-replay.webp)

### 印刷素材导出

![封面、封底和烫金层](docs/images/show-print.webp)

把册子的封面和封底、成就卡片（正面、背面和烫金层）、年度最爱票根和徽章邮票导出成 300 DPI、带 3 mm 出血的印刷文件，可以直接送印。在卡册右上角「设置」→「印刷素材」里使用。

封面和封底跟着你当前的册子风格和封面样式走，裁切后是 165 × 210 mm。用烫金纹章时，会另外给一张透明底的烫金层。

成就卡片不必全部导出：点「成就卡片」旁的「选择」，可以按年份或搜索游戏名勾选，文件编号仍沿用册子里的编号。

勾选「无边框背面」可将完整封面铺满 820 × 1120 像素的卡背，含出血区域。封面会适配画布比例，正面和烫金层保持原样。默认沿用彩色边框。

## 设置

在卡册页右上角的「设置」，或 Millennium 侧栏的「成就收藏册」面板里调整：

| 选项 | 默认 | 说明 |
| --- | --- | --- |
| 单页卡片数量 | 1 | 一页一张或一页四张。 |
| 装订方式 | 顺序入册 | 顺序入册或最新优先。 |
| 册子风格 | 方格黑卡 | 方格黑卡、墨点手账、月相星图、绿绒牌桌。 |
| 封面样式 | 海报墙 | 海报墙或烫金纹章。 |
| 扉页统计 | 开启 | 扉页和封底上的收藏卡、金杯、银杯等合计。 |
| 年份特殊页 | 开启 | 按完成年份分组，每年开头插入四页。 |
| 书口年份索引 | 开启 | 书口露出年份标签，点一下跳到那一年。需要开启年份特殊页。 |
| 入册音效 | 开启 | 新卡入册时，跟着动画走的轻声音效。 |
| 徽章立体内线 | 开启 | 徽章星形内沿的细斜面线，关闭后彩色直接贴边。 |
| 读取完成日期 | 开启 | 关闭后不补全每张卡的完成日期，打开卡包更快。 |
| 底部栏像素桌宠 | 开启 | 在游戏库底部「管理下载」上方显示三只可互动的像素桌宠。 |
| 手动填写 | — | 可以在卡包里手动补日期和时长，也能一键清除。 |

## 说明

- 需要 Steam 客户端和 Millennium。插件不修改 Steam 自带的界面，也不包含主题外观，字体和配色跟随你当前使用的主题。
- 卡包读取 Steam 客户端已有的成就和库数据。第一次使用时，会把当前的全成就游戏作为基准，不播放旧卡的入册动画。
- 新装的 Steam 还没有成就进度缓存时，卡包会请 Steam 建立一次，可能要等几秒。
- 游戏新增成就后再次打满，会重新作为新收录入册。用了成就集合的游戏，新出的 DLC 集合不影响本体那张卡。
- 展柜封面和徽章依赖 Steam 上可用的资源，取不到时显示占位图或「无徽章」标记。
- **网络访问**：检查更新访问 GitHub，封面和徽章来自 Steam 官方 CDN，字体来自 Google Fonts，借阅室连接分享服务器。
- **隐私**：只有你主动寄出册子时才会上传快照。快照包含昵称、头像、好友代码（朋友可以用它加你）和册子内容，不包含登录信息。你可以随时收回，收回后借阅码立即失效。

## 打赏

制作不易，如果能请我喝一杯瑞幸我会很感动~

[爱发电 · 连接创作者与粉丝的会员制平台](https://afdian.com/a/Kevin0036)

## 致谢

成就收藏册的主题版基于 [SpaceTheme](https://github.com/SpaceTheme/Steam)（MIT）开发，卡册的视觉与交互也延续了它的风格。感谢 SpaceTheme 的作者与所有贡献者。

借阅室的背景音乐是 Venvn、HANA 的 *Rain with Cappuccino (Lofi Remix)*，经作者同意使用。音乐不包含在这个仓库里，也不在本项目的 MIT 许可范围内。

想参与开发的话，构建和预览方法见 [dev/README.md](dev/README.md)。

MIT License · Copyright (c) 2023-2026 SpaceTheme
