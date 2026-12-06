# 路径卡 PathCard · 静态版

这个目录是 GitHub Pages 的发布根目录。`index.html` 是一个自包含的单文件应用（约 35 KB），证据库已在构建时固化进页面，**没有任何运行时接口依赖**。

## 为什么是静态版

知乎开放平台的 Access Secret 不能进入公开仓库（参赛项目全网公开）。静态版把检索结果在构建期固化，既保住了密钥，也保住了护城河——三级路径的每一级仍然带真人原话、作者、日期和可点开的原帖链接。

代价是没有运行时实时检索。完整的实时版本在仓库根目录的 `server/`，需要配置 `ZHIHU_ACCESS_SECRET` 后 `npm start` 运行。

## 数据来源

| 内容 | 来源 | 校验 |
|---|---|---|
| 三级路径与逐字原话 | 知无不言跨境电商社区原帖 | curl HTTP 200 |
| 第①②级同类佐证 | 知乎开放平台 `zhihu_search` 实时检索 | 接口返回 Code 0 |
| 第③级同类佐证 | 知乎开放平台 `global_search` 实时检索 | 接口返回 Code 0，原文 curl 403（知乎反爬） |
| 痛点原声 | 知无不言社区原帖 | curl HTTP 200 |

构建时间 2026-12-06。所有引用均标注原作者、日期与原文链接，不做改写。

## 启用 GitHub Pages

仓库 Settings → Pages → Source 选 `Deploy from a branch`，Branch 选 `main`，目录选 `/docs`，保存。几分钟后即可通过
`https://<用户名>.github.io/<仓库名>/` 访问。
