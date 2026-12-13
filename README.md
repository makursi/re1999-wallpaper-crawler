# 重返未来：1999 壁纸下载器

从[官网](https://re.bluepoch.com)的 Gallery 列表一次读出全部壁纸地址，再把图片下载到本地。程序不打开浏览器，不需要登录，也不保存会话。

## 前置条件

需要 [Node.js](https://nodejs.org/) 22.22.1 或更高版本，以及 pnpm。第一次使用前，在仓库里安装一次依赖：

```sh
pnpm install
```

## 配置

仓库根的 `.env` 里写一行，指向官网：

```sh
BASE_ORIGIN=https://re.bluepoch.com
```

程序启动时读取它。缺这一行，程序在开始抓取前就报错退出。

## 抓取

```sh
pnpm core:run
```

程序请求官网的 Gallery 列表，把图片下载到 `data/images/`。全量 1000 多张、约 2 GB，视网速需要 10 到 40 分钟。中途停下也没关系：下次运行会跳过已下载的文件，只补没下完的。

## 检查最近一次运行

```sh
pnpm check-run
```

它读取 `data/logs/` 里最新的一份运行日志，打印这次运行的结论：

- `clean`：没有缺陷，退出码 0。
- `explained`：只有常规的已知差异，例如本地多出官网已下架的文件，退出码 0。
- `defect`：其他情况，退出码 1。

日志里没有 `run_report` 是日志本身的问题，不能证明抓取失败。

## 数据位置

程序的数据都在仓库根的 `data/` 里，第一次运行时自动创建：

| 位置 | 内容 |
|------|------|
| `data/images/` | 下载的壁纸 |
| `data/logs/` | 每次运行的日志，文件名是 `run-<runId>.jsonl` |
| `data/layout.json` | 数据目录的版本标记，程序自己维护 |
| `data/user.env` | 可选的本地配置覆盖，一般用不到 |

程序不在 `data/` 之外写任何东西。

## 版权

壁纸的版权归官方（Bluepoch）所有。本项目不存储、也不分发壁纸文件：仓库里没有壁纸原图，程序只把官网提供的图片保存到运行它的这台电脑上。代码用 MIT 许可证，见 [LICENSE](https://github.com/makursi/re1999-wallpaper-crawler/blob/main/LICENSE)。

## 反馈与问题

遇到问题，到 [Issues](https://github.com/makursi/re1999-wallpaper-crawler/issues) 提问或报告。附上 `data/logs/` 里最新一次运行的日志。

## 源码

开发命令、目录结构和全部约定见仓库根的 [AGENTS.md](https://github.com/makursi/re1999-wallpaper-crawler/blob/main/AGENTS.md)。这份 README 只讲怎么运行。
