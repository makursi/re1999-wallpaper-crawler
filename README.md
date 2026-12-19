# 重返未来：1999 壁纸下载器

[![CI](https://github.com/makursi/re1999-wallpaper-crawler/actions/workflows/ci.yml/badge.svg)](https://github.com/makursi/re1999-wallpaper-crawler/actions/workflows/ci.yml)

从[《重返未来：1999》官网](https://re.bluepoch.com)的 Gallery 清单下载壁纸，在本地保留一份持续更新的归档。官网下架图片后，已保存的副本仍留在磁盘上。整个过程无需登录、浏览器或会话凭据。

| 想做什么 | 在仓库根目录运行 |
| --- | --- |
| 首次下载、补新图或中断后继续 | `pnpm wallpaper run` |
| 查看最近一次下载的结论 | `pnpm wallpaper check` |
| 检查本地图片是否损坏或发生变化 | `pnpm wallpaper check --deep` |

[首次运行](#首次运行) · [读懂下载结果](#读懂下载结果) · [检查归档](#检查归档) · [备份与迁移](#备份与迁移) · [配置](#配置) · [常见问题](#常见问题)

## 首次运行

支持 Windows。Linux 用于 CI 测试。准备 [Node.js](https://nodejs.org/) 22.22.1 或更高版本，以及 [pnpm](https://pnpm.io/) 12。仓库在 [package.json](package.json) 中指定 pnpm 12.3.4。

1. 下载并解压[仓库源码](https://github.com/makursi/re1999-wallpaper-crawler/archive/refs/heads/main.zip)，或使用已有的本地仓库。在包含 `package.json` 的目录打开 PowerShell。
2. 安装依赖。

   ```powershell
   pnpm install
   ```

3. 在同一目录新建纯文本文件 `.env`，写入下面这一行并保存。Windows 上注意文件名不要变成 `.env.txt`。

   ```dotenv
   BASE_ORIGIN=https://re.bluepoch.com
   ```

4. 开始下载。首次运行会创建数据目录，图片和日志分开保存。

   ```powershell
   pnpm wallpaper run
   ```

5. 等终端打印下载摘要后，检查这次运行。

   ```powershell
   pnpm wallpaper check
   ```

## 读懂下载结果

每次运行先请求一次官网清单。程序核对条目数与官网声明的总数，过滤站点资源、去重，再按配置的并发上限下载。任一任务结束后，空出的名额立即用于下一张图。

下面是一次增量下载的摘要节选，数字仅作示例。

```text
  Wallpapers found   : 1092
  Successfully saved : 40
  Skipped (existing) : 1052
  Failed             : 0
  Total size on disk  : 2227.3 MB
```

这次处理了 1,092 张图，其中 1,052 张已有同名非空文件，实际写入 40 张。**写入数包含补回的缺失文件和修复的空文件**，因此不一定等于官网新增数。磁盘总量还包含本地保留的下架壁纸。

- **已有文件**：普通下载按文件名和大小决定是否跳过，不会逐张重算摘要。0 字节文件会重新下载。
- **正在下载**：程序分块写入临时文件，同时计算 SHA-256。JPEG、PNG、GIF 要通过头尾标记检查，WebP 要通过文件头和 RIFF 长度检查，之后才会发布正式文件。
- **请求失败**：遇到 403、5xx、网络错误或超时会立即重试一次。403 重试时会补充浏览器请求头。图片校验或写盘失败不会在本次运行中重试。

## 检查归档

### 最近一次运行是否完成

普通检查读取最新的运行日志，对照 Gallery 状态和报告声称新增的文件。先看 `Verdict`，再根据 `Run log` 和 `Run id` 定位对应记录。

| 结论 | 退出码 | 如何处理 |
| --- | --- | --- |
| `clean` | 0 | 报告、状态和所检查的文件一致。保留下架壁纸不会单独触发异常。 |
| `explained` | 0 | 存在能解释的差异。若输出列出未知文件，核对它们的来源。 |
| `defect` | 1 | 检查缺图、请求失败或日志与状态不一致等提示。缺少可用报告也会得到这个结论。 |

本地比官网多图时，重点看输出中的三项。

| 字段 | 含义 |
| --- | --- |
| `retired` | 历史清单或手动确认记录中有这个名字，当前清单已不再列出，本地仍有副本。 |
| `unknown` | 本地有文件，但当前清单、历史记录和手动确认记录都无法说明来源。 |
| `retired missing` | 过去有记录，当前清单和本地都没有。再次运行无法从当前清单补回这些图。 |

### 本地文件是否发生变化

等下载结束后再做深度检查，避免读取正在更新的归档。它会逐个读取本地图片，包括已下架的壁纸。耗时随文件总量增加。

```powershell
pnpm wallpaper check --deep
```

例如，某张图片在下载后被重新压缩，文件名和格式都没变。最近一次运行仍可能是 `clean`，但这次检查会发现文件内容已改变。以下是示例输出节选。

```text
Verdict : clean
Deep check: {"verified":38,"unverified":["old.jpg"],"failed":[{"name":"a.jpg","reason":"SHA-256 mismatch"}]}
```

- `verified` 是结构检查通过且与下载时保存的摘要一致的图片数量。
- `unverified` 列出结构检查通过、但缺少摘要的文件。旧图可能属于这一类。程序不会把当前内容自动登记为可信原件。
- `failed` 列出文件名和原因，包括结构异常、摘要不符、仅剩摘要或读取失败。

**只要普通检查为 `defect`，或 `failed` 非空，命令就以 1 退出。** 仅有 `unverified` 不会使检查失败。在 PowerShell 中，紧接着运行 `$LASTEXITCODE` 可查看退出码。

深度检查不会改写图片或补写摘要。头尾检查不能证明每个像素都能解码。SHA-256 比较的是本地保存的下载版本，无法独立证明文件来源。

## 备份与迁移

默认图片目录为 `data/images/`，每次运行的日志保存在 `data/logs/`。程序维护 `data/layout.json` 中的布局版本，迁移时请保留这个文件。

```text
data/
├── images/
│   ├── a.jpg                  下载的壁纸，文件名仅作示例
│   ├── .a.jpg.sha256          同名图片的 SHA-256 摘要
│   └── .gallery-state.json    历次清单的 ID、文件名和手动确认记录
├── logs/
│   └── run-<runId>.jsonl      每次运行一份日志
├── layout.json                程序维护的数据目录布局版本
└── user.env                   可选的本地配置
```

1. 等下载结束后，复制整个 `data/` 目录，包括以点开头的文件。若图片或日志另存到了该目录外，也要单独复制。
2. 在新仓库根目录恢复数据目录，重新准备 `.env`，核对自定义路径。
3. 运行深度检查，对照迁移前的结果。仅复制图片会丢失摘要和归档历史，部分下架图片可能被归为未知文件。

## 配置

同名设置按**进程环境变量 → 数据目录中的 `user.env` → 仓库根目录的 `.env`** 依次取值，前者优先。

| 配置项 | 默认值 | 用途 |
| --- | --- | --- |
| `BASE_ORIGIN` | 必填 | 官网源地址，见首次运行第 3 步 |
| `BATCH_SIZE` | `4` | 同时下载的上限，取 1 到 20 的整数 |
| `IMAGES_DIR` | `images` | 图片和 Gallery 状态目录，相对路径从数据目录算起 |
| `LOG_DIR` | `logs` | 运行日志目录，相对路径从数据目录算起 |
| `USER_AGENT` | 内置 Chrome UA | 下载请求使用的 User-Agent |
| `LOG_LEVEL` | `debug` | 默认日志保留调试信息，终端显示 `info` 及以上级别 |

如果网络不稳定，可以在 `data/user.env` 中加入下面一行，降低并发数。

```dotenv
BATCH_SIZE=2
```

若要将整份归档放到其他磁盘，在 PowerShell 中先设置进程环境变量，再在同一个窗口运行下载或检查命令。以下示例把数据根目录设为 D 盘上的目录。

```powershell
$env:RE1999_DATA_ROOT = 'D:\RE1999-Archive'
```

该设置决定从哪里读取 `user.env`，因此应在启动前设置。新开的 PowerShell 窗口需要重新设置。更改路径前请先按[备份与迁移](#备份与迁移)复制已有归档。

## 常见问题

### 下载中断后需要清空目录吗？

保留现有文件，直接重新运行下载命令。已经保存的图片会跳过，未完成的图片从头下载。若提示数据目录被占用，先等上一次下载结束。同一数据目录一次只允许一个下载进程，进程退出后系统会释放占用。

### 摘要不匹配，重新下载却一直跳过怎么办？

1. 确认是否主动编辑过图片，并保存需要保留的版本。
2. 将异常图片和对应的摘要文件一起移到归档目录外，先不要删除。
3. 如果官网仍列出这张图，重新运行下载命令，再做深度检查。
4. 如果图片已经下架，优先从备份恢复原图和摘要。不要丢弃仅存的副本。

### 日志里没有 `run_report`，是不是所有图片都下载失败了？

缺少报告只说明无法从日志确认完整结果。查看 `Gallery state` 是否指向同一次运行。若状态已更新而报告缺失，先保留日志，再重新运行下载和检查命令。

### 官网清单不可用，或者下载摘要里出现 `Failed` 怎么办？

先确认官网可访问、`BASE_ORIGIN` 正确，且目标磁盘空间充足。清单条目数与声明总数不符时，程序会拒绝这份清单。单张图片失败时，可从终端的 `Failed URLs` 和日志中的 `[FAIL]` 查找具体地址及原因。

## 反馈与项目文档

在 [Issues](https://github.com/makursi/re1999-wallpaper-crawler/issues) 报告问题时，请附上执行的命令、`Run id`、检查结论和相关日志片段。提交前请隐去本机路径等私人信息。

- [架构与测试](docs/agents/architecture.md) · [模块职责](CONTEXT-MAP.md) · [术语表](CONTEXT.md)
- [设计决策](docs/adr/README.md) · [维护经验与历史记录](docs/lessons.md) · [贡献与验证流程](AGENTS.md)

## 许可证

代码用 MIT 许可证，见 [LICENSE](LICENSE)。

壁纸的版权归官方（Bluepoch）所有。本项目不存储、也不分发壁纸文件：仓库里没有壁纸原图，程序只把官网提供的图片保存到运行它的这台电脑上。
