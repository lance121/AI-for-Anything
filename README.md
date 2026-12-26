# AI for Anything

分享好用的本地 AI 小工具。所有工具均在自己电脑上运行，基础功能安装即可使用，AI 能力按需接入自己的模型账号。

[下载源码 ZIP](https://github.com/lance121/AI-for-Anything/archive/refs/heads/main.zip) · [申论研习室教程](./shenlun-studio/README.md) · [上岸练习室教程](./shangan-practice/README.md) · [寻客使用教程](./xunke-studio/README.md)

| 想做什么 | 打开哪个文件夹 | 核心能力 / 内置内容 | 运行方式 |
| --- | --- | --- | --- |
| 申论写作、素材检索、AI 批改 | [shenlun-studio](./shenlun-studio/) | 110 篇范文全文、3 份示例资料 | [http://127.0.0.1:4782/](http://127.0.0.1:4782/) |
| 行测刷题、错题重练、学情分析 | [shangan-practice](./shangan-practice/) | 5 个模块、10,073 道可练题 | [http://127.0.0.1:4185/](http://127.0.0.1:4185/) |
| 外贸寻客、Google Maps 采集、AI 线索分析 | [xunke-studio](./xunke-studio/) | Chrome 采集插件、官网/社媒补全、AI 评分、Excel 导出 | 桌面端 / [http://127.0.0.1:3210/](http://127.0.0.1:3210/) |

## 第一次安装

### Windows 双击启动

1. 从 [Node.js 官网](https://nodejs.org/zh-cn/download) 安装 **Node.js 24 LTS**，安装时保留 npm。已经安装 Node.js 22+ 可跳过。
2. 点击上方「下载源码 ZIP」，或在 GitHub 点击 **Code → Download ZIP**。右键压缩包选「全部解压」，例如解压到 `D:\AI-Tools`。仓库内行测题库有两万多张小图，请等解压完成。
3. 打开要用的文件夹，双击对应启动脚本（首次运行会联网安装依赖）：
   - **申论研习室**：双击 `启动申论研习室.cmd`，打开 [http://127.0.0.1:4782/](http://127.0.0.1:4782/)
   - **上岸练习室**：双击 `启动上岸练习室.cmd`，打开 [http://127.0.0.1:4185/](http://127.0.0.1:4185/)
   - **寻客（本地线索工作台）**：双击 `启动寻客.cmd` 启动桌面端（或双击 `start.cmd` 以浏览器模式运行）
4. 使用期间保持命令行窗口开启。用完按 `Ctrl+C`（或关闭寻客桌面窗口）停止，下次双击同一脚本即可。

### macOS、Linux 或命令行

安装 [Node.js 24](https://nodejs.org/zh-cn/download)，重新打开终端，运行 `node -v` 和 `npm -v` 检查版本。下载 ZIP 并解压，或用 Git 获取源码：

```bash
git clone https://github.com/lance121/AI-for-Anything.git
cd AI-for-Anything
```

**启动申论研习室**

```bash
cd shenlun-studio
npm ci
npm start
```

**启动上岸练习室**

```bash
cd shangan-practice
npm ci
npm start
```

**启动寻客（本地线索工作台）**

```bash
cd xunke-studio
npm ci
npm run desktop
# 若仅需浏览器模式（无需 Electron）：npm start
```

`npm ci` 在首次安装和依赖更新后执行。以后进入对应目录直接启动即可。Windows PowerShell 如提示禁止运行脚本，可改用 `npm.cmd ci`、`npm.cmd start` 和 `npm.cmd run desktop`。

## 申论研习室

![申论写作工作台、检索到的范文片段、四维批改示例](./shenlun-studio/docs/preview.png)

试着在「素材应用」里输入“如何让基层治理更有温度？”，展开检索结果，回看对应原文。写好一段后，结合自己的知识库提交批改，查看具体改写建议和参考作答。[申论安装与使用教程](./shenlun-studio/README.md)

## 上岸练习室

![行测每日目标、答题解析和预置学情报告](./shangan-practice/docs/preview.png)

从「刷题」选模块，做一组 10 题快速练习。答错的题自动进错题本，复盘时可以筛选错因，或在「AI 报告」里直接开启 15 题专项练习。截图展示的是演示数据，个人模式从零开始。[行测安装与使用教程](./shangan-practice/README.md)

## 寻客 · 本地线索工作台

面向外贸与海外市场开发的本机客户研究工具。输入国家、区域和商品类目，通过随附的 Chrome 插件直接采集 Google Maps 公开商户（无需 Google API Key），或通过 Google Places API / CSV 导入客户，自动完成官网联系方式与社媒公开粉丝数采集、瀑布式邮箱补全与 MX 验证、AI 线索评分与评论痛点提炼，并一键导出 5 工作表 Excel。首次打开可点击「体验演示数据」免配置试用。[寻客安装与使用教程](./xunke-studio/README.md)

## AI 与数据

各工具均支持在设置里填写自己的 API Key、基础 URL 和模型名（支持 DeepSeek、OpenAI 兼容服务及 Ollama 等本地模型）。默认接入参考 [DeepSeek 接入说明](https://api-docs.deepseek.com/zh-cn/)。云模型调用可能产生费用，各工具分别保存自己的配置。

- **申论研习室**：资料、模型设置和报告在 `shenlun-studio/data/` 中，草稿在浏览器中。
- **上岸练习室**：练习记录与配置在浏览器本地存储中。
- **寻客**：桌面端数据保存在 `%APPDATA%\Local Lead Studio\data\store.json`，浏览器模式保存在 `xunke-studio/data/store.json`。

更新项目前请按各自教程备份本地数据。反馈问题时请遮住 API Key 和个人资料。

## 许可与资料来源

项目代码按 [MIT 许可证](./LICENSE) 发布。申论范文保留中公教育原文链接，行测题库、配图及解析随项目提供。第三方资料与外部 API 服务的权利及条款归相应权利人所有，代码许可仅适用于项目代码。
