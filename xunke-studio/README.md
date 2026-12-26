# 寻客 · 本地线索工作台

用于本机运行的中文外贸客户研究工具。输入国家、区域和商品类目，可通过随附的 Chrome 插件采集 Google Maps 公开商户页面，或通过 Google Places API 搜索客户，自动进行官网联系方式补全、社媒公开粉丝数读取、邮箱检查与 AI 线索分析，最后导出多工作表 Excel。也支持导入已有 CSV 客户表继续补全与分析。

## 安装和启动

### 环境要求

- **Node.js 22 或更高版本**（推荐 [Node.js 24 LTS](https://nodejs.org/zh-cn/download)，安装时保留自带的 `npm`）。
- 如需使用 **Chrome 插件采集 Google Maps**，本机需安装 Chrome 浏览器（120 及以上版本）。

### 方式一：Windows 一键启动桌面端（推荐）

桌面端使用 Electron 窗口运行，自带 **Chrome 插件连接服务**，支持与 Chrome 采集插件一键配对与回传数据。

1. [下载仓库 ZIP](https://github.com/lance121/AI-for-Anything/archive/refs/heads/main.zip) 并全部解压，打开 `xunke-studio` 文件夹。也可以用 Git 克隆后进入 `xunke-studio` 目录。
2. 双击 **`启动寻客.cmd`**。首次运行会自动联网执行 `npm ci` 安装依赖（包含 Electron），完成后自动打开“寻客”桌面窗口。
3. 使用期间请保持命令行窗口开启，关闭“寻客”窗口即可退出本地服务。下次直接双击 `启动寻客.cmd` 即可快速启动。

### 方式二：命令行启动（Windows / macOS / Linux）

在 `xunke-studio` 目录打开终端执行：

```bash
npm ci
npm run desktop
```

> Windows PowerShell 如提示禁止运行脚本，请改用 `npm.cmd ci` 和 `npm.cmd run desktop`。首次执行 `npm ci` 完成后，后续只需运行 `npm run desktop`。

### 方式三：轻量浏览器模式（可选，无需 Electron）

如果只需要使用 **演示体验、CSV 导入、导入插件 JSON 或 Google Places API 搜索**，可以直接在浏览器中运行本地服务（默认地址 [http://127.0.0.1:3210](http://127.0.0.1:3210)）：

- **Windows**：双击 `start.cmd`（停止时在 PowerShell 中运行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -Stop`）。
- **命令行**：
  ```bash
  npm ci
  npm start
  ```

> 浏览器模式的数据保存在源码目录的 `data/store.json`，与桌面端数据目录分开；Chrome 插件实时配对连接需使用桌面端（`npm run desktop`）。

### 方式四：自行打包 Windows 安装程序（可选）

如需生成可分发给其他 Windows x64 电脑的双击安装程序（无需目标电脑安装 Node.js）：

```bash
npm ci
npm run build:win
```

构建完成后安装包位于 `dist/Xunke-Setup-1.0.3-x64.exe`。未签名的安装包在 Windows 上可能出现未知发布者提示，请确认文件来源后运行。

---

## 快速上手：先体验演示

首次打开“寻客”时，无需填写任何 API Key，点击左侧栏或首页的 **「体验演示数据」**（或「先体验演示」）即可完整体验流程：

- 演示客户、邮箱、评论、AI 评分与痛点均为虚构数据；
- 不会请求外部网络服务，也不会产生任何 API 费用。

---

## Chrome 插件采集（推荐，无需 Google API Key）

项目自带本地 Chrome 扩展（位于 `chrome-extension/` 目录），首次使用需在 Chrome 中手动加载：

1. 启动“寻客”桌面端，在顶部菜单选择 **帮助 → 安装 Chrome 采集插件**，系统会打开 `chrome-extension` 文件夹。
2. 在 Chrome 地址栏输入 `chrome://extensions`，打开右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择整个 `chrome-extension` 目录（目录内应直接包含 `manifest.json`）。
4. 将“寻客采集助手”固定到 Chrome 工具栏。保持“寻客”桌面程序运行，点击插件中的 **「连接 / 配对」**，再回到桌面弹窗点击 **「允许配对」**（无需输入配对码）。
5. 在插件中填写国家、区域、商品类目、ICP（理想客户画像）和后续处理步骤，点击 **「① 新标签页搜索」**。
6. 等 Google Maps 结果列表加载后，在地图标签页重新打开插件，点击 **「② 采集当前地图页」**。保留地图标签页，关闭插件弹窗不会中断采集。
7. 采集完成后点击 **「发送到桌面」**，即可在“寻客”中查看客户列表，并自动继续执行官网补全、邮箱检查与 AI 分析。

**插件连接与数据说明：**

- 默认连接本机 `3211–3220` 端口，可在桌面端 **帮助 → Chrome 插件连接信息** 查看实际端口，或点击 **重试 Chrome 插件连接**。
- 插件缓存只保留当前一批任务；若发送失败，缓存仍会保留，可重试或点击 **「下载 JSON 备份」**，再在桌面端使用 **「导入插件 JSON」**。
- 插件仅读取你在 Chrome 中打开的公开页面。若出现登录、同意页面、验证码或访问限制，请自行处理，软件不会自动绕过。

---

## 可选：Google Places API 搜索

如果希望直接通过官方接口检索客户，可在 Google Cloud 启用 **Places API (New)** 并配置结算，在「服务设置」中保存 Google API Key。

每次搜索填写以下信息（单次任务可设 1–60 家，自动去重）：

| 字段 | 示例 |
| --- | --- |
| 国家 | `United Kingdom` |
| 区域 / 城市 | `London` |
| 商品类目 / 关键词 | `home decor stores` |
| 理想客户画像 ICP | 独立家居零售商，关注可持续材料，有稳定补货需求 |

采集资料包括客户名称、地址、官网、公开电话、Google Maps 链接、评分、评论数量、接口抽样评论和地点照片引用。普通电话不会自动标记为 WhatsApp。

---

## 大模型配置与 AI 分析

打开 **「服务设置」**，填写兼容 **OpenAI Chat Completions** 或 **DeepSeek Anthropic Messages API** 的配置，保存后可点击 **「测试已保存的模型配置」**。

| 配置项 | 说明 |
| --- | --- |
| 接口 URL | OpenAI 兼容服务可填 `https://your-provider.example/v1`（也接受完整 `/chat/completions`）。DeepSeek Chat Completions 填 `https://api.deepseek.com`；DeepSeek Anthropic 兼容接口填 `https://api.deepseek.com/anthropic` |
| API Key | 服务商签发的密钥（本机免密服务如 Ollama / LM Studio 可留空） |
| 模型名称 | 填写接口实际支持的模型标识（如 `deepseek-chat`、`gpt-4o-mini` 等） |
| 照片分析 | 默认开启，需要支持图像输入的模型；每家客户最多临时读取 2 张 Google 地点照片估算门店规模，可在设置中关闭 |

> 协议根据 URL 路径自动判断：路径以 `/anthropic` 或 `/anthropic/v1/messages` 结尾时使用 Messages API，其余使用 OpenAI Chat Completions。详见 [DeepSeek 官方文档](https://api-docs.deepseek.com/zh-cn/)。

AI 分析输出包含：0–100 分线索评分、ICP 匹配度、评分依据、评论痛点及原文引用（自动校验引用匹配度）、门店规模估算、置信度与下一步跟进建议。修改 ICP 或模型配置后，可对已有任务点击 **「重新分析」**。

---

## 网络代理（可选）

在「服务设置」找到 **「网络代理地址（可选）」**，填写本机可访问的 HTTP/HTTPS 代理（例如 Clash 混合端口可填 `http://127.0.0.1:7890`），点击保存。留空并保存可恢复直连。

- 仅作用于桌面端对外发起的 HTTP/HTTPS 请求（Google Places、商家官网、社媒、照片、邮箱补全/验证与云端模型），不影响 Chrome 浏览器代理设置；DNS/MX 查询使用本机网络。
- 请勿在代理地址中填写用户名、密码或 API Key。

---

## 联系方式补全与邮箱验证

可在任务中按需勾选 **官网采集、瀑布式补全、邮箱检查、AI 分析**。

### 1. 官网与公开社媒采集

官网采集会检查 `robots.txt`，仅访问公开页面，不绕过登录、验证码或访问限制。找到 Instagram、Facebook、LinkedIn、TikTok、YouTube、X 等社媒链接后，会尝试读取公开页面的粉丝或订阅数（每家客户最多尝试 6 个链接，缩写人数标为近似值）。

### 2. 瀑布式补全（最多配置 3 个服务，按顺序调用）

| 服务 | 所需配置 | 支持字段 |
| --- | --- | --- |
| Hunter | Hunter API Key | 按官网域名查询企业邮箱 |
| Tomba | API Key + API Secret | 按官网域名查询企业邮箱 |
| 自定义 JSON 服务 | HTTP/HTTPS URL + 可选 Bearer Key | 邮箱、社媒粉丝数、公开 WhatsApp 链接 |

自定义补全接口使用 `POST JSON`，认证头为 `Authorization: Bearer <Key>`：

```json
// 请求示例
{
  "name": "Example Store",
  "website": "https://company.example",
  "address": "London, United Kingdom",
  "country": "United Kingdom",
  "existingEmails": []
}

// 响应示例（未知粉丝数用 null）
{
  "emails": ["sales@company.example"],
  "socials": [{"url": "https://instagram.com/company", "followers": 1200}],
  "whatsapp": ["https://wa.me/441234567890"]
}
```

### 3. 邮箱验证

默认执行 **格式校验 + DNS MX 记录检查**（不执行 SMTP 探测）。如需深度验证，可在「服务设置」中选择 **Hunter、Tomba 或自定义验证接口**（`POST {"email":"..."}` 返回 `{"status":"valid|invalid|catch_all|unknown"}`）。

---

## 可选：CSV 导入

已有客户表可点击 **「下载 CSV 模板」** 并通过 **「导入 CSV」** 进入同样的官网补全、邮箱验证与 AI 分析流程（UTF-8 编码，≤ 2 MB，每次最多 60 条记录，无需 Google API Key）。

模板列如下（仅 `name` 必填，也自动识别常见中文表头）：

```text
name,address,website,phone,mapsurl,email,whatsapp,social,followers,review
```

`email`、`whatsapp`、`social` 多值用英文分号 `;` 分隔，`followers` 按社媒顺序对应。

---

## Excel 导出与本地数据

任务完成或运行中均可点击 **「Excel」** 导出 `.xlsx` 文件，包含 5 张工作表：

1. **客户线索**：基础资料、联系方式、社媒与粉丝数、AI 评分、ICP 匹配与规模估算。
2. **评论与痛点**：原始评论、AI 提炼痛点、原文引用及证据匹配状态。
3. **补全与验证**：瀑布补全日志与邮箱检查结果。
4. **照片与归属**：地点照片引用与作者归属（不嵌入图片文件）。
5. **使用说明**：市场、ICP 与数据边界说明。

**本地数据保存位置：**

- **桌面端**：`%APPDATA%\Local Lead Studio\data\store.json`（Windows）。可在菜单「帮助 → 打开数据目录」直接定位。
- **浏览器模式**：`xunke-studio/data/store.json`。
- API Key、Secret 和插件配对令牌目前以明文保存在本地数据文件中，请妥善保护该目录，切勿上传或提交到代码仓库。

---

## 常见问题

| 遇到的情况 | 处理办法 |
| --- | --- |
| 启动提示 Node.js 版本不足或找不到命令 | 安装 [Node.js 24 LTS](https://nodejs.org/zh-cn/download) 并勾选 npm，重开终端后再启动。 |
| PowerShell 提示禁止运行脚本 | 将 `npm` 替换为 `npm.cmd`（如 `npm.cmd ci`、`npm.cmd run desktop`），或直接双击 `启动寻客.cmd`。 |
| Chrome 插件无法连接桌面端 | 确认“寻客”桌面端（而非仅浏览器模式）正在运行；在桌面端菜单点击「帮助 → 重试 Chrome 插件连接」后在插件中重新配对。 |
| 浏览器能上网，但寻客请求云端模型或 Google 失败 | 先在「服务设置」中留空代理测试直连；若需走代理，填写代理客户端的实际 HTTP/混合端口（如 `http://127.0.0.1:7890`）并保存后重试。 |
| 开启照片分析后报错或规模显示“无法判断” | 确认所选模型支持图像输入；若使用纯文本模型，在「服务设置」中关闭“照片分析”即可。 |

---

## 开发测试与许可

```bash
npm run check
npm test
node scripts/smoke-extension.mjs
```

技术栈：Electron（桌面窗口）+ Express（本机服务）+ Cheerio（公开页面解析）+ fflate（OOXML 导出）+ Manifest V3 Chrome 扩展。

本项目代码按 [MIT 许可证](./LICENSE) 发布。数据来源及第三方 API 分别适用各自条款与计费规则（如 [Google Places API 政策](https://developers.google.com/maps/documentation/places/web-service/policies)、[Hunter API](https://hunter.io/api-documentation/v2)、[Tomba API](https://docs.tomba.io/)），请合理合法使用公开商业资料。
