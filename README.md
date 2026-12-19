# 重返未来：1999 壁纸下载器

[![CI](https://github.com/makursi/re1999-wallpaper-crawler/actions/workflows/ci.yml/badge.svg)](https://github.com/makursi/re1999-wallpaper-crawler/actions/workflows/ci.yml)

从[官网](https://re.bluepoch.com)的 Gallery 列表一次读出全部壁纸地址，再把图片下载到本地。程序不打开浏览器，不需要登录，也不保存会话。

## 状态

维护中。程序从仓库直接运行，没有要安装的发布包。

## 准备工作

需要 [Node.js](https://nodejs.org/) 22.22.1 或更高版本，以及 pnpm 12（具体版本由 `package.json` 的 `packageManager` 字段固定）。

程序的支持平台是 Windows；Linux 仅用于 CI 测试，其他 POSIX 平台不在支持范围内。

在仓库根安装一次依赖：

```sh
pnpm install
```

在仓库根新建 `.env`，写一行：

```sh
BASE_ORIGIN=https://re.bluepoch.com
```

`.env` 不在版本控制里，所以要自己创建。缺这一行，程序在开始抓取前就报错退出。

## 运行

```sh
pnpm wallpaper run
```

程序请求官网的 Gallery 列表，把图片下载到 `data/images/`。第一次运行要把整份清单下载下来，之后每次只补新增的。只有 `pnpm wallpaper` 一个命令，`run` 开始抓取，`check` 检查最近一次运行。

一次运行结束时的终端摘要，数字取决于当天的官方清单：

```text
========================================
           DOWNLOAD SUMMARY
========================================
  Wallpapers in list : 1092
  Wallpapers found   : 1092
  Successfully saved : 40
  Skipped (existing) : 1052
  Failed             : 0
  Total size on disk  : 2227.3 MB
========================================
```

中途停下再运行也没关系：`data/images/` 里已有的完整文件会跳过，0 字节的文件会重新下载修复。CDN 文件名带内容哈希，同名即同内容。

下载回来的字节先检查格式和结尾，确认是完整图片才保存：服务器用 200 返回错误页或半截图片时，这次不保存，记为一次失败，下次运行重试。

同一数据目录同时只能运行一个 Run。第二个 `pnpm wallpaper run` 会在写入任何文件前拒绝启动，打印被占用的数据目录并退出非零。等前一个 Run 结束，或关闭启动它的终端窗口后再运行；Run 被终止时占用由操作系统释放，下一次启动照常。占用不在磁盘上留下文件。不同数据目录的 Run 可以同时运行，`pnpm wallpaper check` 在 Run 进行中也能用。

## 检查最近一次运行

```sh
pnpm wallpaper check
```

它读取 `data/logs/` 里最新的一份运行日志，打印这次运行的结论：

- `clean`：没有缺陷，退出码 0。本地多出的文件如果都是官网已下架的退役壁纸，也算 clean。
- `explained`：只有常规的已知差异，例如本地出现了未知文件——它是完整文件，程序记录过的任何 Gallery 清单都从未命名过，也没有被断言为官方文件（命令会逐个点名），退出码 0。
- `defect`：其他情况，包括官网清单列出的壁纸在本地缺失，退出码 1。

要逐个检查本地壁纸，请在下载结束后运行以下命令。

~~~sh
pnpm wallpaper check --deep
~~~

深度检查保留上述运行结论，另行输出文件检查结果。新下载的图片旁会保存点开头的摘要文件，例如 .a.jpg.sha256。移动或备份时请一起保留。检查会读取图片头尾并比对 SHA-256。摘要一致计入 verified，没有摘要且结构检查通过的旧图列入 unverified，不会自动补写摘要。结构异常、摘要不符、只剩摘要或读取失败会列入 failed，退出码为 1。检查不会修改或删除图片。

日志里没有 `run_report`，说明这份日志本身缺了一块，不能证明抓取失败。

## 配置

同名环境变量优先于 `data/user.env`，`data/user.env` 优先于 `.env`。下面几项写在 `.env` 或 `data/user.env` 里：

| 键 | 含义 | 默认值 |
|---|---|---|
| `BASE_ORIGIN` | 站点源 | 无（必填） |
| `IMAGES_DIR` | 壁纸目录，相对数据目录 | `images` |
| `LOG_DIR` | 运行日志目录，相对数据目录 | `logs` |
| `BATCH_SIZE` | 同时下载的数量，1 到 20 | `4` |

`USER_AGENT` 改写下载请求的 User-Agent，默认是一个 Chrome 的 UA。`LOG_LEVEL` 抬高日志级别：默认 `debug`，全部写进运行日志，终端只显示 `info` 及以上。

## 数据位置

程序的数据都在仓库根的 `data/` 里，第一次运行时自动创建：

| 位置 | 内容 |
|---|---|
| `data/images/` | 下载的壁纸 |
| `data/images/.gallery-state.json` | 上次运行见过的条目 id，用来算新增 |
| `data/logs/` | 每次运行一份日志，文件名是 `run-<runId>.jsonl` |
| `data/layout.json` | 数据目录的布局版本标记，程序自己维护 |
| `data/user.env` | 可选的本地配置覆盖，一般用不到 |

程序不在 `data/` 之外写任何东西，也不删除 `data/` 里的东西。

## 结构

一次运行走四步，每步一个模块：

1. 读官方清单（`src/core/source/re1999/gallery-client.ts`）：一次请求拿到全部条目和总数。
2. 生成待下载的地址集合（`src/core/discovery/discovery.ts`）：去重后的壁纸地址。
3. 下载（`src/core/download/download.ts`）：按 `BATCH_SIZE` 并发，完整的文件跳过，0 字节的文件重新下载；瞬时失败（403、5xx、网络错误、超时）立即重试一次，其中 403 会升级为完整浏览器头。
4. 出结论（`src/core/report/report.ts`、`src/core/report/run-log.ts`）：把结论写进这次运行的日志，`pnpm wallpaper check` 从同一份日志读回来。

这四步由 `src/application/services/run.service.ts` 串起来，命令入口在 `src/interfaces/cli/`。

每个模块的归属和对应的测试在 [docs/agents/architecture.md](docs/agents/architecture.md)。

## 文档

- [AGENTS.md](AGENTS.md)：开发命令、目录约定，以及每一轮迭代的规矩。
- [CONTEXT.md](CONTEXT.md)：领域词表，Discovery 与 Download 两个子域。
- [docs/adr/README.md](docs/adr/README.md)：决策记录索引，一条一行。
- [HISTORY.md](HISTORY.md)：每次迭代的触发、决策、验证数字和教训。

## 反馈与问题

遇到问题，到 [Issues](https://github.com/makursi/re1999-wallpaper-crawler/issues) 提问或报告，并附上 `data/logs/` 里最新的一份运行日志。

## 贡献

`main` 只通过合并的 PR 变更：先开分支，再改文件。提交信息用英文的 conventional 风格。合并前要让 CI 的四项检查通过：格式化、lint、类型检查、测试。流程细节在 [AGENTS.md](AGENTS.md)。

## 许可证

代码用 MIT 许可证，见 [LICENSE](LICENSE)。

壁纸的版权归官方（Bluepoch）所有。本项目不存储、也不分发壁纸文件：仓库里没有壁纸原图，程序只把官网提供的图片保存到运行它的这台电脑上。
