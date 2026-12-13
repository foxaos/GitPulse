<p align="center">
  <img src="images/logo/gitpulse-banner.png" alt="GitPulse" width="720" />
</p>

<p align="center"><strong>Multi-repository · Fully visual · Local-first Git desktop client for every platform</strong></p>

<p align="center">
  <strong>English</strong> · <a href="README.md">简体中文</a>
</p>

---

## Why GitPulse

GitPulse is built with **Wails v3.1.0 + Go 1.26 + React 18 + TypeScript**. It turns everyday and advanced Git commands into an intuitive GUI designed to prevent costly mistakes. Manage dozens of repositories, inspect complex commit topology, resolve conflicts, and recover lost commits — all in a single window.

- **Multi-repo workbench**: all projects in one place, with live branch, change-count, and ahead/behind status.
- **Visual first**: commit topology graph, file trees, hunk-level diffs, and conflict resolution — all graphical.
- **Fully transparent**: the built-in command audit console shows the exact `git` command, duration, and output behind every click.
- **Local-first**: no cloud dependency; every Git operation runs on your machine.

<p align="center">
  <img src="images/gui-en.png" alt="GitPulse English UI" width="900" />
</p>
<p align="center"><sub>English interface · Multi-repository visual workbench</sub></p>

<details>
<summary>Show Chinese UI screenshot</summary>

<p align="center">
  <img src="images/gui-zh.png" alt="GitPulse Chinese UI" width="900" />
</p>

</details>

---

## ✨ Features

### 🗂 Multi-repository workbench

- **Four ways to add repositories**: open an existing local repository (auto-detects the repo root), batch-scan a workspace to import every Git repository inside it, clone a remote repository (branch / shallow clone / recursive submodules), or create and initialize a new repository with multilingual `.gitignore` templates and an initial commit.
- **OS-level drag & drop**: drop a project — or an entire workspace folder — from Explorer / Finder straight into the window to import it.
- **Tabs and live status cards**: group filters, starred repos pinned to the top, multi-repo tabs, and live cards showing the current branch, uncommitted changes (`±N`), remote ahead/behind counters (`↑Ahead ↓Behind`), and conflict alerts, plus one-click **Fetch All**.

### 🌳 Dual tree visualization

- **Colorful multi-track commit graph**: powered by `git log --topo-order`, with a Go-side swimlane routing algorithm and SVG Bézier curves in the UI. Renders forks, merges, hollow merge nodes, and `HEAD` / local branch / remote branch / `Tag` pills. Filter by branch, keyword, author, or single file (`--follow`).
- **Right-click actions on any commit**: create a branch, add a tag, check out a revision, `Cherry-pick`, `Revert`, merge, or rebase. Includes a **three-mode risk-aware `Reset`** (Soft / Mixed / Hard, with a safety confirmation for hard resets).
- **File tree / flat list dual view**: workspace changes (staged / unstaged), branch trees auto-grouped by `feature/*` paths, and the full repository browser (`git ls-tree`) all support hierarchical display. Stage, unstage, or discard a whole folder in one click.

### 🧩 Graphical Git workflows

- **Fine-grained staging**: switch between a unified and a side-by-side (split) diff, ignore whitespace (`-w`), and stage / unstage / discard each `@@` hunk independently, with line-level operations available.
- **Conventional commit composer**: one-click `feat:` / `fix:` / `refactor:` / `docs:` / `perf:` / `style:` / `chore:` prefixes, with `--amend`, `--signoff`, `--no-verify`, `--allow-empty`, **commit & push**, and `Ctrl/Cmd + Enter` quick commit.
- **Smart remote sync**: `Fetch (--all --prune)`; `Pull` with merge or linear rebase (`--rebase`, `--autostash` on by default to protect local edits); `Push` auto-sets upstream for new branches, with safe `--force-with-lease` available from the command palette.
- **Conflict handling and mid-operation banners**: automatically detects `MERGING` / `REBASING` / `CHERRY_PICKING` / `REVERTING` / `BISECTING`, offering Continue / Skip / safe Abort from a top banner. Conflicted files can be resolved by taking Ours, taking Theirs, or marking as resolved.
- **Stash and tags**: `git stash` with messages and untracked files, live stash diff preview, `Pop` / `Apply`, and create a branch from a stash; lightweight and annotated tags with one-click push.
- **Bilingual UI and themes**: switch between Chinese and English with one click, and choose between light and dark themes — both remembered locally.

### 🛠 Advanced toolbox

| Tool | What it does |
| --- | --- |
| Reflog time machine | `git reflog`: restore a deleted branch or recover commits after an accidental `reset --hard` |
| Line-level blame | `git blame`: see who changed each line and when, then jump to the corresponding diff |
| Worktrees | `git worktree` management for multiple working directories |
| Submodules | Add, update, and sync `git submodule` entries |
| Bisect wizard | Graphical `git bisect`: Start → Good / Bad / Skip → Reset |
| Repository maintenance | Remote management, local/global `git config`, live `.gitignore` editing, clean source ZIP via `git archive`, and repo slimming with `git gc` |
| Command palette & audit console | `Ctrl/Cmd + K` global command palette plus a collapsible bottom console showing live Git command activity |

---

## 🛠 Tech stack

| Layer | Technology |
| --- | --- |
| Desktop shell | Wails v3.1.0 (`github.com/wailsapp/wails/v3`), WebView2 / WebKit |
| Backend | Go 1.26, service-based API registration, native dialogs and file drop |
| Frontend | React 18 + TypeScript 5 + Vite 6 |
| Styling & icons | CSS-variable-driven light/dark themes, `lucide-react` |
| Bridge | `@wailsio/runtime` 3.1.0 with typed service bindings |
| Build orchestration | Taskfile (Wails v3 Tasks) |

---

## 📋 Prerequisites

1. **Go** `1.26` or newer
2. **Node.js** `18+` (20 / 22 / 26 LTS recommended, with `npm`)
3. **Git** installed and available on `PATH`
4. **Wails v3 CLI**:

   ```bash
   go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0
   ```

   Make sure `$GOPATH/bin` is on your `PATH` (usually `~/go/bin` on macOS/Linux, `%USERPROFILE%\go\bin` on Windows). Run `wails3 doctor` to check your setup.

5. **Platform dependencies**:
   - **Windows 10/11**: WebView2 Runtime is preinstalled; builds use `CGO_ENABLED=0`, so MinGW / GCC are not required.
   - **macOS**: Xcode Command Line Tools (`xcode-select --install`).
   - **Linux**: `gcc`, `pkg-config`, `gtk4`, and `webkitgtk-6.0` development libraries. For Ubuntu 24.04+:

     ```bash
     sudo apt install build-essential pkg-config libgtk-4-dev libwebkitgtk-6.0-dev
     ```

---

## 🚀 Getting started

```bash
# 1. Clone the repository
git clone https://github.com/<your-account>/GitPulse.git
cd GitPulse

# 2. Install dependencies
go mod tidy
cd frontend && npm install && cd ..

# 3. Development mode (refreshes bindings, starts Vite HMR and the native window)
wails3 dev

# 4. Build a production binary (single executable in bin/)
wails3 build
```

Build outputs:

- **Windows**: `bin/GitPulse.exe`
- **macOS**: `bin/GitPulse`; run `wails3 package` to produce `bin/GitPulse.app`
- **Linux**: `bin/GitPulse`

Taskfile shortcuts: `task build`, `task package`, and `task bindings` to regenerate frontend bindings.

---

## 📁 Project structure

```text
GitPulse/
├── main.go                      # Wails entry point, native menus, file drop, embedded assets
├── gitservice.go                # Repo registry persistence (~/.gitpulse/repositories.json) and system integration
├── git_models.go                # Shared typed data models
├── git_runner.go                # Cross-platform safe Git command runner and live audit events
├── git_graph.go                 # Commit parsing and multi-track swimlane layout
├── git_operations.go            # Working tree, diff/hunk parsing, hunk staging, conflicts, merge/rebase
├── git_advanced.go              # Stash / Tag / Remote / Blame / Reflog / Worktree / Submodule / Bisect / Config / Archive
├── platform_windows.go          # Hides child process console windows on Windows
├── platform_unix.go             # macOS / Linux process adaptation
├── build/                       # Build configuration, platform icons, app metadata
├── images/                      # UI screenshots and application logo (SVG / PNG)
│   └── logo/                    # Icon, banner, and wordmark source files
├── frontend/
│   ├── public/                  # Favicon and in-app logo assets
│   ├── bindings/gitpulse/       # Wails service bindings (refreshed automatically)
│   └── src/
│       ├── App.tsx              # Main view, shortcuts, event bus
│       ├── services/api.ts      # Typed API wrapper
│       ├── utils/tree.ts        # File and branch path tree builder
│       └── components/          # Repo sidebar, graph, diff, file tree, toolbox, modals
├── Taskfile.yml                 # Root build task orchestration
└── README.en.md                 # English documentation
```

---

## 🔐 Privacy and data

- The repository registry is stored locally at `~/.gitpulse/repositories.json`. No code or credentials are uploaded to any third-party service.
- All Git operations run on your machine. The bottom audit console lets you inspect the exact commands, their duration, and their output.
- Remote credentials follow your system Git setup (credential helper / SSH keys).

---

## 🤝 Contributing

Bug reports, feature requests, and pull requests are all welcome. Before submitting a PR, please make sure `wails3 build` and the tests in `gitservice_test.go` pass.

## 📄 License

No open-source license has been specified yet. Please add a `LICENSE` file that fits your needs before publishing to GitHub.
