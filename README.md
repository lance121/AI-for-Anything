# AI for Anything · 备考练习室

两个在自己电脑上运行的中文备考工具。申论用自己的资料练写作，行测从错题和正确率找到下一组要练的题。安装后就能开始练习，AI 功能按需接入自己的模型账号。

[下载源码 ZIP](https://github.com/lance121/AI-for-Anything/archive/refs/heads/main.zip) · [申论研习室教程](./shenlun-studio/README.md) · [上岸练习室教程](./shangan-practice/README.md)

| 想练什么 | 打开哪个文件夹 | 内置内容 | 本机地址 |
| --- | --- | --- | --- |
| 申论写作、素材检索、AI 批改 | [shenlun-studio](./shenlun-studio/) | 110 篇范文全文、3 份示例资料 | [打开申论研习室](http://127.0.0.1:4782/) |
| 行测刷题、错题重练、学情分析 | [shangan-practice](./shangan-practice/) | 5 个模块、10,073 道可练题 | [打开上岸练习室](http://127.0.0.1:4185/) |

## 第一次安装

### Windows 双击启动

1. 从 [Node.js 官网](https://nodejs.org/zh-cn/download) 安装 **Node.js 24 LTS**，安装时保留 npm。已经安装相应版本可跳过。
2. 点击上方「下载源码 ZIP」，或在 GitHub 点击 **Code → Download ZIP**。右键压缩包选「全部解压」，例如解压到 `D:\Study`。题库有两万多张小图，请等解压完成。
3. 打开要用的文件夹，双击 **启动申论研习室.cmd** 或 **启动上岸练习室.cmd**。首次运行会联网安装依赖。
4. 等窗口显示本机地址，在浏览器里打开上表对应的链接。练习期间保持窗口开启。用完按 `Ctrl+C` 停止，下次双击同一脚本即可。

### macOS、Linux 或命令行

安装 [Node.js 24](https://nodejs.org/zh-cn/download)，重新打开终端，运行 `node -v` 和 `npm -v` 检查版本。下载 ZIP 并解压后，在含有两个项目文件夹的目录打开终端。也可以用 Git 获取源码：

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

从仓库根目录另开一个终端，执行以下命令。两个项目可同时使用。

```bash
cd shangan-practice
npm ci
npm start
```

`npm ci` 在首次安装和依赖更新后执行。以后进入对应目录运行 `npm start` 即可。Windows PowerShell 如提示禁止运行脚本，可改用 `npm.cmd ci` 和 `npm.cmd start`。

## 申论研习室

![申论写作工作台、检索到的范文片段、四维批改示例](./shenlun-studio/docs/preview.png)

试着在「素材应用」里输入“如何让基层治理更有温度？”，展开检索结果，回看对应原文。写好一段后，结合自己的知识库提交批改，查看具体改写建议和参考作答。[申论安装与使用教程](./shenlun-studio/README.md)

## 上岸练习室

![行测每日目标、答题解析和预置学情报告](./shangan-practice/docs/preview.png)

从「刷题」选模块，做一组 10 题快速练习。答错的题自动进错题本，复盘时可以筛选错因，或在「AI 报告」里直接开启 15 题专项练习。截图展示的是演示数据，个人模式从零开始。[行测安装与使用教程](./shangan-practice/README.md)

## AI 与数据

两款工具都可以在设置里填写自己的 API Key、基础 URI 和模型名。默认配置见 [DeepSeek 接入说明](https://api-docs.deepseek.com/zh-cn/)。云模型调用可能产生费用。申论提交时会发送作答、材料和参与批改的片段，行测生成报告时发送汇总统计。两套工具分别保存设置。

申论资料、模型设置和报告在 `shenlun-studio/data/` 中，草稿在浏览器中。行测记录与配置在浏览器中。更新项目前请按各自的教程保留学习数据。反馈问题时请遮住密钥和个人资料。

## 许可与资料来源

项目代码按 [MIT 许可证](./LICENSE) 发布。申论范文保留中公教育原文链接，行测题库、配图及解析随项目提供。第三方资料的权利归相应权利人，代码许可仅适用于项目代码。
