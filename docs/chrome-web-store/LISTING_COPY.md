# PageNav Chrome Web Store Listing Copy

## Basic Info

- Extension name: `PageNav`
- Category: `Productivity`
- Language: `Chinese (Simplified)`
- Single purpose statement:
  `PageNav adds a lightweight floating outline to content-heavy web pages so users can preview page structure and jump between sections quickly.`

## Short Description

为长内容网页自动生成右侧悬浮目录，帮助你快速预览页面结构并一键跳转到对应章节。

## Detailed Description

`PageNav` 会在长文章、文档、教程和帮助中心页面的右侧自动显示一个轻量目录入口。将鼠标移到右侧线条触发器上，即可展开悬浮目录面板，快速查看页面结构并点击跳转到对应章节。

适合这些场景：

- 阅读没有侧边目录的长文章
- 浏览文档、教程和知识库页面
- 快速定位当前阅读位置
- 在长内容页面中减少上下滚动查找成本

主要功能：

- 自动扫描页面标题结构并生成目录
- 右侧悬浮触发器，不打断阅读
- Hover 或点击展开目录面板
- 点击目录项后跳转到对应章节
- 当前章节高亮
- 支持主题切换
- 支持站点级启用/禁用

说明：

- `PageNav` 主要面向长内容页面
- 它不会承诺对所有网站都生成完美目录
- 页面分析在本地浏览器中完成，不依赖外部服务器

## Privacy Disclosure Copy

`PageNav` reads the current page structure locally in order to generate an on-page outline for navigation. Page content and browsing data are processed locally on the user's device and are not sold or transmitted to external servers.`

## Permissions Rationale

- `storage`
  Used to save local settings such as theme, trigger mode, and per-site enable/disable state.
- `tabs`
  Used to identify the active tab so the popup can show the current site and heading count.
- `host_permissions: <all_urls>`
  Required so PageNav can analyze the structure of the current page and show the floating outline on supported sites.
