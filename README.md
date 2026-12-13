<p align="center">
  <img src="images/logo/gitpulse-banner.png" alt="GitPulse" width="720" />
</p>

<p align="center"><strong>多仓库 · 全图形化 · 本地优先的跨平台 Git 桌面客户端</strong></p>

<p align="center">
  <a href="README.en.md">English</a> · <strong>简体中文</strong>
</p>

---

## 为什么选择 GitPulse

GitPulse 使用 **Wails v3.1.0 + Go 1.26 + React 18 + TypeScript** 构建，把日常与高阶 Git 命令完整转化为直观、防误操作的图形界面。无论是同时管理几十个仓库、追踪复杂的提交拓扑，还是处理冲突、找回误删的提交，都可以在同一个窗口内完成。

- **多仓库工作台**：所有项目集中管理，实时展示分支、变更数与远程领先/落后状态。
- **可视化优先**：提交拓扑树、文件目录树、逐块 Diff、冲突解决全部图形化。
- **完全透明**：底部命令审计台展示每一次点击背后真实执行的 `git` 命令、耗时与输出。
- **本地优先**：不依赖任何云端服务，Git 操作全部在本机完成。

<p align="center">
  <img src="images/gui-zh.png" alt="GitPulse 中文界面" width="900" />
</p>
<p align="center"><sub>中文界面 · 多仓库全图形化工作台</sub></p>

<details>
<summary>查看英文界面截图</summary>

<p align="center">
  <img src="images/gui-en.png" alt="GitPulse English UI" width="900" />
</p>

</details>

---

## ✨ 功能特性

### 🗂 多仓库工作台与极速切换

- **四种仓库接入方式**：添加本地已有仓库（自动定位仓库根目录）、批量扫描工作空间一次性导入内部全部 Git 仓库、克隆远程仓库（支持分支 / 浅克隆 / 递归子模块）、新建并初始化仓库（内置多语言 `.gitignore` 模板与首笔提交）。
- **系统级拖拽导入**：直接把单个项目或整个工作空间目录从资源管理器 / Finder 拖入窗口即可导入。
- **多标签与实时状态卡片**：分组筛选、星标置顶、多仓库标签页切换；实时展示当前分支、未提交变更数（`±N`）、远程领先 / 落后水位（`↑Ahead ↓Behind`）与冲突报警，并支持 **全部抓取（Fetch All）**。

### 🌳 双重 Git 树形可视化

- **彩色多轨道提交拓扑图**：基于 `git log --topo-order`，Go 后端内置泳道路由算法，前端用 SVG 贝塞尔曲线渲染分叉、汇合、Merge 空心节点，以及 `HEAD` / 本地分支 / 远程分支 / `Tag` 胶囊标签；支持按分支、关键词、作者、单文件（ `--follow` ）过滤。
- **提交节点右键菜单**：从任意提交一键新建分支、打标签、检出版本、`Cherry-pick`、`Revert`、合并、变基，以及 **三模式风险可视化 `Reset`**（Soft / Mixed / Hard，强力重置带防误删确认）。
- **文件树 / 平铺列表双视图**：工作区变更（已暂存 / 未暂存）、按 `feature/*` 自动折叠分组的分支树、仓库全量文件浏览器（`git ls-tree`）均支持层级展示；可按文件夹一键暂存、取消暂存或放弃整个目录的修改。

### 🧩 全量 Git 命令图形化

- **精细暂存**：统一单栏（Unified）与左右双栏（Split）Diff 一键切换、忽略空白字符（`-w`），每个 `@@` 代码块右上角均可单独「暂存此块 / 取消暂存此块 / 丢弃此块」，支持行级操作。
- **规范化提交撰写器**：内置 `feat:` / `fix:` / `refactor:` / `docs:` / `perf:` / `style:` / `chore:` 前缀胶囊，支持 `--amend`、`--signoff`、`--no-verify`、`--allow-empty` 与 **提交并立即推送**，`Ctrl/Cmd + Enter` 快捷提交。
- **智能远程同步**：`Fetch (--all --prune)`；`Pull` 可切换普通合并或线性变基（`--rebase`，默认开启 `--autostash` 保护本地修改）；`Push` 为新分支自动绑定上游，命令面板提供安全的 `--force-with-lease` 强推。
- **冲突解决与异常中间态引导**：自动识别 `MERGING` / `REBASING` / `CHERRY_PICKING` / `REVERTING` / `BISECTING` 状态，顶部横幅提供「继续 / 跳过 / 安全中止」；冲突文件支持一键采用当前分支（Ours）、采用传入分支（Theirs）或标记已解决。
- **储藏与标签**：带备注与未跟踪文件的 `git stash`、实时预览储藏 Diff、`Pop` / `Apply` / 从储藏转新分支；轻量 / 附注标签创建与一键推送远程。
- **中英文界面与明暗主题**：界面语言一键切换（`中文 / EN`），主题支持亮色与暗色并本地记忆。

### 🛠 高级工具箱

| 工具 | 能力 |
| --- | --- |
| 防丢代码时光机 | `git reflog`：误删分支或误执行 `reset --hard` 后一键恢复为新分支或重置找回 |
| 逐行作者溯源 | `git blame`：查看每行代码的修改者、日期与提交，并跳转到对应 Diff |
| 并行工作树 | `git worktree` 管理多个工作目录 |
| 子模块 | `git submodule` 添加、更新与同步 |
| 二分排错 | `git bisect` 图形化向导：Start → Good / Bad / Skip → Reset |
| 仓库维护 | Remote 管理、本地 / 全局 `git config`、`.gitignore` 在线编辑、`git archive` 导出纯净源码 ZIP、`git gc` 瘦身 |
| 命令面板与审计台 | `Ctrl/Cmd + K` 全局命令面板 + 底部可折叠 Git 命令实时审计控制台 |

---

## 🛠 技术栈

| 层次 | 技术 |
| --- | --- |
| 桌面框架 | Wails v3.1.0（`github.com/wailsapp/wails/v3`），内嵌 WebView2 / WebKit |
| 后端 | Go 1.26，Gin 风格服务注册、原生系统对话框与文件拖拽 |
| 前端 | React 18 + TypeScript 5 + Vite 6 |
| 样式与图标 | CSS 变量驱动的亮 / 暗主题、`lucide-react` 图标 |
| 前后端桥接 | `@wailsio/runtime` 3.1.0，类型安全的服务绑定 |
| 构建编排 | Taskfile（Wails v3 Task） |

---

## 📋 环境要求

1. **Go** `1.26` 或更高版本
2. **Node.js** `18+`（推荐 20 / 22 / 26 LTS，含 `npm`）
3. **Git** 已安装并加入 `PATH`
4. **Wails v3 CLI**：

   ```bash
   go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0
   ```

   确保 `$GOPATH/bin` 在系统 `PATH` 中（macOS / Linux 通常为 `~/go/bin`，Windows 为 `%USERPROFILE%\go\bin`），可用 `wails3 doctor` 自检。

5. **各平台原生依赖**：
   - **Windows 10/11**：自带 WebView2 Runtime；使用 `CGO_ENABLED=0` 纯 Go 编译，无需 MinGW / GCC。
   - **macOS**：Xcode Command Line Tools（`xcode-select --install`）。
   - **Linux**：`gcc`、`pkg-config`、`gtk4`、`webkitgtk-6.0` 开发库，例如 Ubuntu 24.04+：

     ```bash
     sudo apt install build-essential pkg-config libgtk-4-dev libwebkitgtk-6.0-dev
     ```

---

## 🚀 快速开始

```bash
# 1. 克隆项目
git clone https://github.com/<your-account>/GitPulse.git
cd GitPulse

# 2. 拉取依赖
go mod tidy
cd frontend && npm install && cd ..

# 3. 开发模式（自动刷新绑定代码并启动 Vite HMR + 原生窗口）
wails3 dev

# 4. 构建生产版本（单文件原生可执行程序，产物在 bin/）
wails3 build
```

构建产物：

- **Windows**：`bin/GitPulse.exe`
- **macOS**：`bin/GitPulse`，运行 `wails3 package` 可生成 `bin/GitPulse.app`
- **Linux**：`bin/GitPulse`

也可使用 Taskfile：`task build`、`task package`、`task bindings`（重新生成前后端绑定）。

---

## 📁 项目结构

```text
GitPulse/
├── main.go                      # Wails 应用入口、原生菜单、拖拽监听与静态资源嵌入
├── gitservice.go                # 多仓库注册表持久化 (~/.gitpulse/repositories.json) 与系统集成
├── git_models.go                # 前后端强类型数据模型
├── git_runner.go                # 跨平台安全 Git 命令执行器与实时事件审计流
├── git_graph.go                 # 提交树解析与多轨道拓扑泳道布局算法
├── git_operations.go            # 工作区、Diff/Hunk、代码块暂存、冲突处理、合并变基
├── git_advanced.go              # Stash / Tag / Remote / Blame / Reflog / Worktree / Submodule / Bisect / Config / Archive
├── platform_windows.go          # Windows 子进程隐藏控制台窗口
├── platform_unix.go             # macOS / Linux 子进程适配
├── build/                       # 构建配置、各平台图标与应用元数据
├── images/                      # 界面截图与应用 LOGO（SVG / PNG）
│   └── logo/                    # 图标、横幅与文字标识源文件
├── frontend/
│   ├── public/                  # favicon 与界面内 LOGO 静态资源
│   ├── bindings/gitpulse/       # Wails 服务绑定（dev/build 时自动刷新）
│   └── src/
│       ├── App.tsx              # 主视图、快捷键与事件总线
│       ├── services/api.ts      # 类型安全 API 封装
│       ├── utils/tree.ts        # 文件 / 分支路径树构建
│       └── components/          # 仓库侧栏、拓扑图、Diff、文件树、工具箱与各类弹窗
├── Taskfile.yml                 # 根构建任务编排
└── README.en.md                 # English documentation
```

---

## 🔐 隐私与数据

- 仓库注册表仅保存在本机 `~/.gitpulse/repositories.json`，不上传任何代码或凭据到第三方服务。
- 所有 Git 操作均在本机执行；通过底部命令审计台可逐条核对真实执行的命令、耗时与输出。
- 远程凭据沿用系统 Git 的凭据管理方式（credential helper / SSH key）。

---

## 🤝 贡献与反馈

欢迎提交 Issue 反馈 Bug、建议功能，也欢迎 Pull Request。提交前请确保 `wails3 build` 与 `gitservice_test.go` 中的测试通过。

## 📄 许可证

暂未指定开源许可证。发布到 GitHub 前，请根据实际需求添加 `LICENSE` 文件。
