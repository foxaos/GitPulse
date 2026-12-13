package main

import (
	"bytes"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
)

var hunkHeaderRegex = regexp.MustCompile(`^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$`)

func validateRepoPath(repoPath string) error {
	if strings.TrimSpace(repoPath) == "" {
		return errors.New("未指定仓库路径")
	}
	info, err := os.Stat(repoPath)
	if err != nil {
		return fmt.Errorf("仓库目录不存在或无法访问: %w", err)
	}
	if !info.IsDir() {
		return errors.New("指定的路径不是有效的文件夹")
	}
	return nil
}

func (s *GitService) hasHeadCommit(repoPath string) bool {
	_, err := s.runner.RunSilent(repoPath, "rev-parse", "--verify", "HEAD")
	return err == nil
}

func (s *GitService) resolveGitDir(repoPath string) string {
	out, err := s.runner.RunSilent(repoPath, "rev-parse", "--git-dir")
	if err != nil {
		return filepath.Join(repoPath, ".git")
	}
	gd := strings.TrimSpace(out)
	if filepath.IsAbs(gd) {
		return gd
	}
	return filepath.Join(repoPath, gd)
}

func (s *GitService) detectRepoState(repoPath string) (string, string) {
	gitDir := s.resolveGitDir(repoPath)
	exists := func(rel string) bool {
		_, err := os.Stat(filepath.Join(gitDir, rel))
		return err == nil
	}

	switch {
	case exists("rebase-merge"):
		step, _ := os.ReadFile(filepath.Join(gitDir, "rebase-merge", "msgnum"))
		end, _ := os.ReadFile(filepath.Join(gitDir, "rebase-merge", "end"))
		detail := "正在执行交互式/标准变基 (Rebase)"
		if len(step) > 0 && len(end) > 0 {
			detail = fmt.Sprintf("变基进度 %s / %s，解决冲突后可继续或中止", strings.TrimSpace(string(step)), strings.TrimSpace(string(end)))
		}
		return "REBASING", detail
	case exists("rebase-apply"):
		return "REBASING", "正在应用变基补丁 (Rebase Apply)，解决冲突后可继续或中止"
	case exists("MERGE_HEAD"):
		return "MERGING", "正在合并分支 (Merge)，请解决冲突并提交，或中止合并"
	case exists("CHERRY_PICK_HEAD"):
		return "CHERRY_PICKING", "正在遴选提交 (Cherry-pick)，解决冲突后可继续或中止"
	case exists("REVERT_HEAD"):
		return "REVERTING", "正在回滚提交 (Revert)，解决冲突后可继续或中止"
	case exists("BISECT_LOG"):
		return "BISECTING", "正在进行二分查找排错 (Bisect)，请标记当前提交为好(Good)或坏(Bad)"
	default:
		return "NORMAL", ""
	}
}

// GetRepoStatus 获取指定仓库完整的实时分支、同步水位与文件变更分类列表
func (s *GitService) GetRepoStatus(repoPath string) (*RepoStatus, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}

	out, err := s.runner.RunSilent(repoPath, "status", "--porcelain=v2", "--branch", "-uall", "-z")
	if err != nil {
		return nil, fmt.Errorf("读取仓库状态失败: %w", err)
	}

	status := &RepoStatus{
		RepoPath:       repoPath,
		RepoName:       filepath.Base(repoPath),
		Staged:         make([]FileChange, 0),
		Unstaged:       make([]FileChange, 0),
		Untracked:      make([]FileChange, 0),
		Conflicted:     make([]FileChange, 0),
		HasInitialHead: s.hasHeadCommit(repoPath),
	}

	status.State, status.StateDetail = s.detectRepoState(repoPath)

	tokens := strings.Split(out, "\x00")
	for i := 0; i < len(tokens); i++ {
		line := tokens[i]
		if line == "" {
			continue
		}

		if strings.HasPrefix(line, "# ") {
			switch {
			case strings.HasPrefix(line, "# branch.oid "):
				oid := strings.TrimSpace(strings.TrimPrefix(line, "# branch.oid "))
				if oid != "(initial)" {
					status.HeadHash = oid
				}
			case strings.HasPrefix(line, "# branch.head "):
				head := strings.TrimSpace(strings.TrimPrefix(line, "# branch.head "))
				if head == "(detached)" {
					status.Detached = true
					if len(status.HeadHash) >= 7 {
						status.CurrentBranch = "DETACHED-" + status.HeadHash[:7]
					} else {
						status.CurrentBranch = "DETACHED"
					}
				} else {
					status.CurrentBranch = head
				}
			case strings.HasPrefix(line, "# branch.upstream "):
				status.Upstream = strings.TrimSpace(strings.TrimPrefix(line, "# branch.upstream "))
			case strings.HasPrefix(line, "# branch.ab "):
				ab := strings.Fields(strings.TrimPrefix(line, "# branch.ab "))
				for _, item := range ab {
					if strings.HasPrefix(item, "+") {
						status.Ahead, _ = strconv.Atoi(strings.TrimPrefix(item, "+"))
					} else if strings.HasPrefix(item, "-") {
						status.Behind, _ = strconv.Atoi(strings.TrimPrefix(item, "-"))
					}
				}
			}
			continue
		}

		switch line[0] {
		case '?':
			if len(line) > 2 {
				rawP := line[2:]
				isDir := strings.HasSuffix(rawP, "/") || isRelPathDir(repoPath, rawP)
				cleanP := strings.TrimSuffix(rawP, "/")
				stTxt := "未跟踪新文件"
				if isDir {
					stTxt = "未跟踪目录"
				}
				status.Untracked = append(status.Untracked, FileChange{
					Path:       cleanP,
					IndexCode:  "?",
					WorkCode:   "?",
					StageArea:  "untracked",
					StatusText: stTxt,
					IsDir:      isDir,
				})
			}
		case 'u':
			fields := strings.SplitN(line, " ", 11)
			if len(fields) >= 11 {
				xy := fields[1]
				rawP := fields[10]
				isDir := strings.HasPrefix(fields[2], "S") || fields[3] == "160000" || fields[4] == "160000" || fields[5] == "160000" || strings.HasSuffix(rawP, "/") || isRelPathDir(repoPath, rawP)
				cleanP := strings.TrimSuffix(rawP, "/")
				status.Conflicted = append(status.Conflicted, FileChange{
					Path:       cleanP,
					IndexCode:  string(xy[0]),
					WorkCode:   string(xy[1]),
					StageArea:  "conflicted",
					StatusText: describeConflictXY(xy),
					IsDir:      isDir,
				})
			}
		case '1':
			fields := strings.SplitN(line, " ", 9)
			if len(fields) >= 9 {
				xy := fields[1]
				rawP := fields[8]
				isDir := strings.HasPrefix(fields[2], "S") || fields[3] == "160000" || fields[4] == "160000" || fields[5] == "160000" || strings.HasSuffix(rawP, "/") || isRelPathDir(repoPath, rawP)
				cleanP := strings.TrimSuffix(rawP, "/")
				x, y := string(xy[0]), string(xy[1])
				if x != "." {
					stTxt := describeStatusChar(x)
					if isDir {
						stTxt += " (目录)"
					}
					status.Staged = append(status.Staged, FileChange{
						Path:       cleanP,
						IndexCode:  x,
						WorkCode:   y,
						StageArea:  "staged",
						StatusText: stTxt,
						IsDir:      isDir,
					})
				}
				if y != "." {
					stTxt := describeStatusChar(y)
					if isDir {
						stTxt += " (目录)"
					}
					status.Unstaged = append(status.Unstaged, FileChange{
						Path:       cleanP,
						IndexCode:  x,
						WorkCode:   y,
						StageArea:  "unstaged",
						StatusText: stTxt,
						IsDir:      isDir,
					})
				}
			}
		case '2':
			fields := strings.SplitN(line, " ", 10)
			if len(fields) >= 10 {
				xy := fields[1]
				p := fields[9]
				origPath := ""
				if i+1 < len(tokens) {
					i++
					origPath = tokens[i]
				}
				x, y := string(xy[0]), string(xy[1])
				if x != "." {
					status.Staged = append(status.Staged, FileChange{
						Path:       p,
						OldPath:    origPath,
						IndexCode:  x,
						WorkCode:   y,
						StageArea:  "staged",
						StatusText: describeStatusChar(x),
					})
				}
				if y != "." {
					status.Unstaged = append(status.Unstaged, FileChange{
						Path:       p,
						OldPath:    origPath,
						IndexCode:  x,
						WorkCode:   y,
						StageArea:  "unstaged",
						StatusText: describeStatusChar(y),
					})
				}
			}
		}
	}

	if stashOut, sErr := s.runner.RunSilent(repoPath, "stash", "list"); sErr == nil {
		trimmed := strings.TrimSpace(stashOut)
		if trimmed != "" {
			status.StashCount = len(strings.Split(trimmed, "\n"))
		}
	}

	return status, nil
}

func describeStatusChar(code string) string {
	switch code {
	case "M":
		return "已修改"
	case "A":
		return "新增"
	case "D":
		return "已删除"
	case "R":
		return "重命名"
	case "C":
		return "已复制"
	case "T":
		return "类型变更"
	default:
		return "变更"
	}
}

func describeConflictXY(xy string) string {
	switch xy {
	case "UU":
		return "双方同时修改冲突"
	case "AA":
		return "双方同时新增冲突"
	case "UD":
		return "我方修改 / 对方删除"
	case "DU":
		return "我方删除 / 对方修改"
	case "AU":
		return "我方新增 / 对方修改"
	case "UA":
		return "对方新增 / 我方修改"
	default:
		return "合并冲突 (" + xy + ")"
	}
}

func isRelPathDir(repoPath string, relPath string) bool {
	clean := strings.TrimSuffix(strings.TrimSpace(relPath), "/")
	if clean == "" {
		return false
	}
	info, err := os.Stat(filepath.Join(repoPath, filepath.FromSlash(clean)))
	return err == nil && info.IsDir()
}

func normalizeRelPaths(paths []string) []string {
	res := make([]string, 0, len(paths))
	seen := make(map[string]bool, len(paths))
	for _, p := range paths {
		clean := strings.TrimSuffix(strings.TrimSpace(p), "/")
		if clean != "" && !seen[clean] {
			seen[clean] = true
			res = append(res, clean)
		}
	}
	return res
}

// chunkPathsForCLI 将大批量路径拆分为安全的子批次，防止在 Windows 下超过 CreateProcess 32KB 命令行长度上限
func chunkPathsForCLI(paths []string) [][]string {
	const maxItems = 80
	const maxChars = 7500
	if len(paths) == 0 {
		return nil
	}
	var chunks [][]string
	var cur []string
	curChars := 0
	for _, p := range paths {
		pLen := len(p) + 3
		if len(cur) > 0 && (len(cur) >= maxItems || curChars+pLen > maxChars) {
			chunks = append(chunks, cur)
			cur = nil
			curChars = 0
		}
		cur = append(cur, p)
		curChars += pLen
	}
	if len(cur) > 0 {
		chunks = append(chunks, cur)
	}
	return chunks
}

func (s *GitService) buildDirectoryDiff(repoPath string, relPath string, stageArea string) *FileDiffResult {
	clean := strings.TrimSuffix(strings.TrimSpace(relPath), "/")
	absPath := filepath.Join(repoPath, filepath.FromSlash(clean))
	res := &FileDiffResult{
		FilePath:    clean,
		IsDirectory: true,
		IsNew:       stageArea == "untracked",
		Hunks:       make([]DiffHunk, 0),
	}

	var lines []string
	if _, gitErr := os.Stat(filepath.Join(absPath, ".git")); gitErr == nil {
		lines = append(lines, fmt.Sprintf("目录类型: 嵌套 Git 仓库 / 子模块 (%s)", clean))
		if br, err := s.runner.RunSilent(absPath, "symbolic-ref", "--short", "HEAD"); err == nil && strings.TrimSpace(br) != "" {
			lines = append(lines, "当前子仓库分支: "+strings.TrimSpace(br))
		}
		if lg, err := s.runner.RunSilent(absPath, "log", "-1", "--oneline"); err == nil && strings.TrimSpace(lg) != "" {
			lines = append(lines, "最新子仓库提交: "+strings.TrimSpace(lg))
		}
	} else {
		lines = append(lines, fmt.Sprintf("目录路径: %s/", clean))
	}

	if entries, err := os.ReadDir(absPath); err == nil {
		count := 0
		var sample []string
		for _, e := range entries {
			if e.Name() == ".git" {
				continue
			}
			count++
			if len(sample) < 12 {
				if e.IsDir() {
					sample = append(sample, "  [目录] "+e.Name()+"/")
				} else {
					sample = append(sample, "  [文件] "+e.Name())
				}
			}
		}
		lines = append(lines, fmt.Sprintf("顶层条目数量: %d 项", count))
		if len(sample) > 0 {
			lines = append(lines, "包含内容预览:")
			lines = append(lines, sample...)
		}
	}

	if stageArea != "untracked" {
		args := []string{"diff"}
		if stageArea == "staged" {
			args = append(args, "--cached")
		}
		args = append(args, "--", clean)
		if raw, err := s.runner.RunSilent(repoPath, args...); err == nil && strings.TrimSpace(raw) != "" {
			lines = append(lines, "", "Git 索引差异:", strings.TrimSpace(raw))
		}
	}

	res.DirectorySummary = strings.Join(lines, "\n")
	return res
}

// GetFileDiff 获取工作区、暂存区或未跟踪文件/目录的结构化 Diff（含可独立操作的代码块 Hunks）
func (s *GitService) GetFileDiff(repoPath string, filePath string, stageArea string, ignoreWhitespace bool) (*FileDiffResult, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	cleanPath := strings.TrimSuffix(strings.TrimSpace(filePath), "/")
	if cleanPath == "" {
		return nil, errors.New("文件路径不能为空")
	}

	if isRelPathDir(repoPath, cleanPath) {
		return s.buildDirectoryDiff(repoPath, cleanPath, stageArea), nil
	}

	if stageArea == "conflicted" {
		return s.buildConflictedFileDiff(repoPath, cleanPath)
	}

	if stageArea == "untracked" {
		return buildUntrackedFileDiff(repoPath, cleanPath)
	}
	filePath = cleanPath

	args := []string{"diff", "--unified=3"}
	if ignoreWhitespace {
		args = append(args, "-w")
	}
	if stageArea == "staged" {
		args = append(args, "--cached")
	}
	args = append(args, "--", filePath)

	raw, err := s.runner.RunSilent(repoPath, args...)
	if err != nil {
		return nil, err
	}
	if strings.HasPrefix(raw, "diff --cc ") || strings.Contains(raw, "* Unmerged path ") {
		return s.buildConflictedFileDiff(repoPath, cleanPath)
	}
	res := parseUnifiedDiff(raw, filePath)
	return res, nil
}

func readGitIndexStageBlob(repoPath string, stage int, relPath string) ([]byte, bool) {
	spec := fmt.Sprintf(":%d:%s", stage, filepath.ToSlash(relPath))
	cmd := exec.Command("git", "-C", repoPath, "cat-file", "-p", spec)
	configureCmdPlatform(cmd)
	out, err := cmd.Output()
	if err != nil {
		return nil, false
	}
	return out, true
}

func isBinaryBytes(data []byte) bool {
	checkLen := len(data)
	if checkLen > 8192 {
		checkLen = 8192
	}
	return checkLen > 0 && bytes.IndexByte(data[:checkLen], 0) >= 0
}

// parseConflictMarkers 解析文本中的标准 Git 冲突标记块（支持 diff2 与 diff3 ||||||| 格式）
func parseConflictMarkers(rawContent string) []ConflictBlock {
	normalized := strings.ReplaceAll(rawContent, "\r\n", "\n")
	if normalized == "" {
		return []ConflictBlock{}
	}
	trimmed := strings.TrimSuffix(normalized, "\n")
	if trimmed == "" && normalized == "\n" {
		return []ConflictBlock{}
	}
	lines := strings.Split(trimmed, "\n")
	blocks := make([]ConflictBlock, 0)

	for i := 0; i < len(lines); i++ {
		line := lines[i]
		if !strings.HasPrefix(line, "<<<<<<<") {
			continue
		}
		oursLabel := strings.TrimSpace(strings.TrimPrefix(line, "<<<<<<<"))
		if oursLabel == "" {
			oursLabel = "HEAD (当前分支)"
		}

		oursLines := make([]string, 0)
		baseLines := make([]string, 0)
		theirsLines := make([]string, 0)

		phase := "ours"
		sepFound := false
		endIdx := -1
		theirsLabel := ""

		for j := i + 1; j < len(lines); j++ {
			cur := lines[j]
			if phase == "ours" && strings.HasPrefix(cur, "|||||||") {
				phase = "base"
				continue
			}
			if (phase == "ours" || phase == "base") && strings.HasPrefix(cur, "=======") {
				phase = "theirs"
				sepFound = true
				continue
			}
			if phase == "theirs" && strings.HasPrefix(cur, ">>>>>>>") {
				endIdx = j
				theirsLabel = strings.TrimSpace(strings.TrimPrefix(cur, ">>>>>>>"))
				if theirsLabel == "" {
					theirsLabel = "传入分支"
				}
				break
			}

			switch phase {
			case "ours":
				oursLines = append(oursLines, cur)
			case "base":
				baseLines = append(baseLines, cur)
			case "theirs":
				theirsLines = append(theirsLines, cur)
			}
		}

		if sepFound && endIdx > i {
			blocks = append(blocks, ConflictBlock{
				Index:       len(blocks) + 1,
				StartLine:   i + 1,
				EndLine:     endIdx + 1,
				OursLabel:   oursLabel,
				TheirsLabel: theirsLabel,
				OursLines:   oursLines,
				BaseLines:   baseLines,
				TheirsLines: theirsLines,
			})
			i = endIdx
		}
	}
	return blocks
}

func resolveAllConflictBlocksInText(rawContent string, theirsFirst bool) string {
	useCRLF := strings.Contains(rawContent, "\r\n")
	normalized := strings.ReplaceAll(rawContent, "\r\n", "\n")
	hasTrailingNL := strings.HasSuffix(normalized, "\n")
	blocks := parseConflictMarkers(normalized)
	if len(blocks) == 0 {
		return rawContent
	}

	trimmed := strings.TrimSuffix(normalized, "\n")
	lines := strings.Split(trimmed, "\n")

	var outLines []string
	cursor := 0
	for _, b := range blocks {
		startIdx := b.StartLine - 1
		if startIdx > cursor {
			outLines = append(outLines, lines[cursor:startIdx]...)
		}
		if theirsFirst {
			outLines = append(outLines, b.TheirsLines...)
			outLines = append(outLines, b.OursLines...)
		} else {
			outLines = append(outLines, b.OursLines...)
			outLines = append(outLines, b.TheirsLines...)
		}
		cursor = b.EndLine
	}
	if cursor < len(lines) {
		outLines = append(outLines, lines[cursor:]...)
	}

	eol := "\n"
	if useCRLF {
		eol = "\r\n"
	}
	if len(outLines) == 0 {
		return ""
	}
	joined := strings.Join(outLines, eol)
	if hasTrailingNL {
		joined += eol
	}
	return joined
}

func (s *GitService) buildConflictedFileDiff(repoPath string, relPath string) (*FileDiffResult, error) {
	absPath := filepath.Join(repoPath, filepath.FromSlash(relPath))
	oursRaw, hasOurs := readGitIndexStageBlob(repoPath, 2, relPath)
	theirsRaw, hasTheirs := readGitIndexStageBlob(repoPath, 3, relPath)
	workRaw, workErr := os.ReadFile(absPath)

	res := &FileDiffResult{
		FilePath:       relPath,
		IsConflicted:   true,
		HasOursStage:   hasOurs,
		HasTheirsStage: hasTheirs,
		Conflicts:      make([]ConflictBlock, 0),
		Hunks:          make([]DiffHunk, 0),
	}

	if isBinaryBytes(workRaw) || isBinaryBytes(oursRaw) || isBinaryBytes(theirsRaw) {
		res.IsBinary = true
		res.ConflictSummary = "二进制文件冲突：无法按文本行自动合并，请选择「采用我方版本」或「采用对方版本」"
		return res, nil
	}

	if hasOurs {
		res.OursContent = string(oursRaw)
	}
	if hasTheirs {
		res.TheirsContent = string(theirsRaw)
	}

	if workErr == nil {
		res.ConflictContent = string(workRaw)
		res.Conflicts = parseConflictMarkers(res.ConflictContent)
	}

	switch {
	case !hasOurs && hasTheirs:
		res.ConflictSummary = "删除/修改冲突：我方已删除此文件，而对方修改了此文件。请选择「确认删除（采用我方）」或「保留对方修改（采用对方）」。"
	case hasOurs && !hasTheirs:
		res.ConflictSummary = "修改/删除冲突：我方修改了此文件，而对方已删除此文件。请选择「保留我方修改（采用我方）」或「确认删除（采用对方）」。"
	case len(res.Conflicts) > 0:
		res.ConflictSummary = fmt.Sprintf("检测到 %d 处文本冲突点：可逐处选择采用我方、采用对方或保留双方，也可一键解决整个文件。", len(res.Conflicts))
	default:
		res.ConflictSummary = "文件中已无未处理的 <<<<<<< 冲突标记，确认内容无误后可点击「标记为已解决」加入暂存区。"
	}

	for _, b := range res.Conflicts {
		res.Additions += len(b.TheirsLines)
		res.Deletions += len(b.OursLines)
	}
	return res, nil
}

func buildUntrackedFileDiff(repoPath string, filePath string) (*FileDiffResult, error) {
	absPath := filepath.Join(repoPath, filepath.FromSlash(filePath))
	data, err := os.ReadFile(absPath)
	if err != nil {
		return nil, fmt.Errorf("读取新文件失败: %w", err)
	}

	res := &FileDiffResult{
		FilePath: filePath,
		IsNew:    true,
		Hunks:    make([]DiffHunk, 0),
	}

	checkLen := len(data)
	if checkLen > 8192 {
		checkLen = 8192
	}
	if bytes.IndexByte(data[:checkLen], 0) >= 0 {
		res.IsBinary = true
		res.RawDiff = fmt.Sprintf("二进制未跟踪文件 (%d 字节)", len(data))
		return res, nil
	}

	if len(data) > 1024*1024 {
		data = data[:1024*1024]
	}

	content := strings.ReplaceAll(string(data), "\r\n", "\n")
	hasTrailingNewline := len(content) == 0 || strings.HasSuffix(content, "\n")
	rawLines := strings.Split(strings.TrimRight(content, "\n"), "\n")
	if len(rawLines) == 1 && rawLines[0] == "" && len(data) == 0 {
		rawLines = []string{}
	}

	diffLines := make([]DiffLine, 0, len(rawLines)+1)
	var patchBuf strings.Builder
	header := fmt.Sprintf("diff --git a/%s b/%s\nnew file mode 100644\n--- /dev/null\n+++ b/%s\n", filePath, filePath, filePath)
	hunkHeader := fmt.Sprintf("%s -0,0 +1,%d %s", "@@", len(rawLines), "@@")
	patchBuf.WriteString(header)
	patchBuf.WriteString(hunkHeader + "\n")

	for idx, l := range rawLines {
		diffLines = append(diffLines, DiffLine{
			Type:    "add",
			Content: l,
			OldLine: 0,
			NewLine: idx + 1,
		})
		patchBuf.WriteString("+" + l + "\n")
	}
	if len(rawLines) > 0 && !hasTrailingNewline {
		diffLines = append(diffLines, DiffLine{
			Type:    "meta",
			Content: "\\ No newline at end of file",
		})
		patchBuf.WriteString("\\ No newline at end of file\n")
	}

	res.FileHeader = strings.TrimRight(header, "\n")
	res.RawDiff = patchBuf.String()
	res.Additions = len(rawLines)
	if len(rawLines) > 0 {
		res.Hunks = append(res.Hunks, DiffHunk{
			Index:    0,
			Header:   hunkHeader,
			OldStart: 0,
			OldLines: 0,
			NewStart: 1,
			NewLines: len(rawLines),
			Lines:    diffLines,
			RawPatch: patchBuf.String(),
			AddedCnt: len(rawLines),
		})
	}
	return res, nil
}

// parseUnifiedDiff 解析标准 Unified Diff 为前端双栏/单栏通用的结构化 Hunks（RawPatch 原样保留 CRLF/LF 行尾）
func parseUnifiedDiff(raw string, fallbackPath string) *FileDiffResult {
	res := &FileDiffResult{
		FilePath: fallbackPath,
		RawDiff:  strings.ReplaceAll(raw, "\r\n", "\n"),
		Hunks:    make([]DiffHunk, 0),
	}

	if strings.TrimSpace(raw) == "" {
		return res
	}

	rawLines := strings.Split(strings.TrimRight(raw, "\n"), "\n")
	var headerLines []string
	var currentHunk *DiffHunk
	var currentHunkRaw []string
	oldLineNo := 0
	newLineNo := 0

	flushHunk := func() {
		if currentHunk == nil {
			return
		}
		fileHdr := strings.Join(headerLines, "\n")
		hunkBody := strings.Join(currentHunkRaw, "\n")
		currentHunk.RawPatch = fileHdr + "\n" + hunkBody + "\n"
		res.Hunks = append(res.Hunks, *currentHunk)
		currentHunk = nil
		currentHunkRaw = nil
	}

	for _, rawLine := range rawLines {
		line := strings.TrimRight(rawLine, "\r")
		if strings.HasPrefix(line, "Binary files ") || strings.HasPrefix(line, "GIT binary patch") {
			res.IsBinary = true
		}

		if m := hunkHeaderRegex.FindStringSubmatch(line); m != nil {
			flushHunk()
			oStart, _ := strconv.Atoi(m[1])
			oCount := 1
			if m[2] != "" {
				oCount, _ = strconv.Atoi(m[2])
			}
			nStart, _ := strconv.Atoi(m[3])
			nCount := 1
			if m[4] != "" {
				nCount, _ = strconv.Atoi(m[4])
			}

			oldLineNo = oStart
			newLineNo = nStart
			currentHunk = &DiffHunk{
				Index:    len(res.Hunks),
				Header:   line,
				OldStart: oStart,
				OldLines: oCount,
				NewStart: nStart,
				NewLines: nCount,
				Section:  strings.TrimSpace(m[5]),
				Lines:    make([]DiffLine, 0),
			}
			currentHunkRaw = []string{line}
			continue
		}

		if currentHunk == nil {
			if strings.HasPrefix(line, "new file mode") {
				res.IsNew = true
			} else if strings.HasPrefix(line, "deleted file mode") {
				res.IsDeleted = true
			} else if strings.HasPrefix(line, "rename from ") {
				res.OldPath = strings.TrimSpace(strings.TrimPrefix(line, "rename from "))
			} else if strings.HasPrefix(line, "rename to ") {
				res.FilePath = strings.TrimSpace(strings.TrimPrefix(line, "rename to "))
			}
			headerLines = append(headerLines, line)
			continue
		}

		currentHunkRaw = append(currentHunkRaw, rawLine)
		switch {
		case strings.HasPrefix(line, "+"):
			currentHunk.Lines = append(currentHunk.Lines, DiffLine{
				Type:    "add",
				Content: line[1:],
				OldLine: 0,
				NewLine: newLineNo,
			})
			newLineNo++
			currentHunk.AddedCnt++
			res.Additions++
		case strings.HasPrefix(line, "-"):
			currentHunk.Lines = append(currentHunk.Lines, DiffLine{
				Type:    "del",
				Content: line[1:],
				OldLine: oldLineNo,
				NewLine: 0,
			})
			oldLineNo++
			currentHunk.DeletedCnt++
			res.Deletions++
		case strings.HasPrefix(line, "\\"):
			currentHunk.Lines = append(currentHunk.Lines, DiffLine{
				Type:    "meta",
				Content: line,
			})
		default:
			content := line
			if strings.HasPrefix(line, " ") {
				content = line[1:]
			}
			currentHunk.Lines = append(currentHunk.Lines, DiffLine{
				Type:    "context",
				Content: content,
				OldLine: oldLineNo,
				NewLine: newLineNo,
			})
			oldLineNo++
			newLineNo++
		}
	}

	flushHunk()
	res.FileHeader = strings.Join(headerLines, "\n")
	return res
}

// GetCommitDetail 获取某次提交的元信息与全部变更文件统计
func (s *GitService) GetCommitDetail(repoPath string, commitHash string) (*CommitDetail, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	if strings.TrimSpace(commitHash) == "" {
		return nil, errors.New("提交 Hash 不能为空")
	}

	format := strings.Join([]string{
		"%H", "%h", "%P", "%an", "%ae", "%ai", "%cn <%ce>", "%ci", "%D", "%s", "%b",
	}, logFieldSep)

	out, err := s.runner.RunSilent(repoPath, "show", "-s", "--format="+format, commitHash)
	if err != nil {
		return nil, err
	}
	fields := strings.Split(strings.TrimRight(out, "\r\n"), logFieldSep)
	if len(fields) < 10 {
		return nil, errors.New("无法解析提交详情")
	}

	var parents []string
	if p := strings.TrimSpace(fields[2]); p != "" {
		parents = strings.Fields(p)
	}
	body := ""
	if len(fields) >= 11 {
		body = strings.TrimSpace(fields[10])
	}

	detail := &CommitDetail{
		Hash:        strings.TrimSpace(fields[0]),
		ShortHash:   strings.TrimSpace(fields[1]),
		Parents:     parents,
		AuthorName:  fields[3],
		AuthorEmail: fields[4],
		AuthorDate:  fields[5],
		Committer:   fields[6],
		CommitDate:  fields[7],
		Refs:        parseDecorationRefs(fields[8]),
		Subject:     fields[9],
		Body:        body,
		Files:       make([]CommitFileStat, 0),
	}

	statusOut, _ := s.runner.RunSilent(repoPath, "diff-tree", "--root", "--no-commit-id", "--name-status", "-r", "-M", commitHash)
	numOut, _ := s.runner.RunSilent(repoPath, "diff-tree", "--root", "--no-commit-id", "--numstat", "-r", "-M", commitHash)

	files, added, deleted := parseNameStatusAndNumstat(statusOut, numOut)
	detail.Files = files
	detail.TotalAdded = added
	detail.TotalDeleted = deleted

	return detail, nil
}

func parseNameStatusAndNumstat(statusOut string, numOut string) ([]CommitFileStat, int, int) {
	numMap := make(map[string][2]int)
	for _, line := range strings.Split(strings.TrimSpace(numOut), "\n") {
		if line == "" {
			continue
		}
		parts := strings.Split(line, "\t")
		if len(parts) >= 3 {
			add, _ := strconv.Atoi(parts[0])
			del, _ := strconv.Atoi(parts[1])
			p := parts[len(parts)-1]
			numMap[p] = [2]int{add, del}
		}
	}

	files := make([]CommitFileStat, 0)
	totalAdded := 0
	totalDeleted := 0

	for _, line := range strings.Split(strings.TrimSpace(statusOut), "\n") {
		if line == "" {
			continue
		}
		parts := strings.Split(line, "\t")
		if len(parts) < 2 {
			continue
		}
		code := parts[0]
		statusChar := string(code[0])
		fileStat := CommitFileStat{Status: statusChar}
		if len(parts) >= 3 && (statusChar == "R" || statusChar == "C") {
			fileStat.OldPath = parts[1]
			fileStat.Path = parts[2]
		} else {
			fileStat.Path = parts[1]
		}
		if counts, ok := numMap[fileStat.Path]; ok {
			fileStat.Additions = counts[0]
			fileStat.Deletions = counts[1]
			totalAdded += counts[0]
			totalDeleted += counts[1]
		}
		files = append(files, fileStat)
	}
	return files, totalAdded, totalDeleted
}

// GetCommitFileDiff 获取指定历史提交中单个文件的 Diff
func (s *GitService) GetCommitFileDiff(repoPath string, commitHash string, filePath string) (*FileDiffResult, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	raw, err := s.runner.RunSilent(repoPath, "show", "--root", "--format=", "--unified=3", commitHash, "--", filePath)
	if err != nil {
		return nil, err
	}
	return parseUnifiedDiff(raw, filePath), nil
}

// StageFiles 暂存指定文件或目录（自动分批保护大批量路径）
func (s *GitService) StageFiles(repoPath string, paths []string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	clean := normalizeRelPaths(paths)
	for _, batch := range chunkPathsForCLI(clean) {
		args := append([]string{"add", "--"}, batch...)
		if _, err := s.runner.Run(repoPath, args...); err != nil {
			return err
		}
	}
	return nil
}

// StageAll 一键暂存全部变更（包括新增未跟踪文件、修改和删除）
func (s *GitService) StageAll(repoPath string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	_, err := s.runner.Run(repoPath, "add", "-A")
	return err
}

// StageTracked 仅暂存已跟踪文件的修改与删除（不包含未跟踪新文件）
func (s *GitService) StageTracked(repoPath string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	_, err := s.runner.Run(repoPath, "add", "-u")
	return err
}

// UnstageFiles 取消暂存指定文件或目录（自动兼容尚未提交过的新建空仓库）
func (s *GitService) UnstageFiles(repoPath string, paths []string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	clean := normalizeRelPaths(paths)
	if len(clean) == 0 {
		return nil
	}
	hasHead := s.hasHeadCommit(repoPath)
	for _, batch := range chunkPathsForCLI(clean) {
		if hasHead {
			args := append([]string{"restore", "--staged", "--"}, batch...)
			if _, err := s.runner.Run(repoPath, args...); err != nil {
				return err
			}
		} else {
			args := append([]string{"rm", "--cached", "-r", "--ignore-unmatch", "--"}, batch...)
			if _, err := s.runner.Run(repoPath, args...); err != nil {
				return err
			}
		}
	}
	return nil
}

// UnstageAll 一键取消所有已暂存文件
func (s *GitService) UnstageAll(repoPath string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	if s.hasHeadCommit(repoPath) {
		_, err := s.runner.Run(repoPath, "reset")
		return err
	}
	_, err := s.runner.Run(repoPath, "rm", "--cached", "-r", "--ignore-unmatch", ".")
	return err
}

// DiscardFiles 放弃工作区修改或删除指定的未跟踪新文件/未跟踪目录
func (s *GitService) DiscardFiles(repoPath string, trackedPaths []string, untrackedPaths []string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	cleanTracked := normalizeRelPaths(trackedPaths)
	cleanUntracked := normalizeRelPaths(untrackedPaths)
	for _, batch := range chunkPathsForCLI(cleanTracked) {
		args := append([]string{"checkout", "--"}, batch...)
		if _, err := s.runner.Run(repoPath, args...); err != nil {
			return err
		}
	}
	for _, rel := range cleanUntracked {
		cleanRel := filepath.Clean(filepath.FromSlash(rel))
		if strings.HasPrefix(cleanRel, "..") || filepath.IsAbs(cleanRel) {
			return fmt.Errorf("拒绝删除越界路径: %s", rel)
		}
		target := filepath.Join(repoPath, cleanRel)
		if err := os.RemoveAll(target); err != nil {
			return fmt.Errorf("清理未跟踪文件失败 (%s): %w", rel, err)
		}
	}
	return nil
}

// CleanUntracked 一键清理工作区所有未跟踪文件及目录（git clean -fd）
func (s *GitService) CleanUntracked(repoPath string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	return s.runner.Run(repoPath, "clean", "-fd")
}

// ApplyHunkPatch 执行代码块级、行块级或单行级补丁操作：stage(暂存) | unstage(取消暂存) | discard(丢弃修改)
func (s *GitService) ApplyHunkPatch(repoPath string, rawPatch string, action string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	if strings.TrimSpace(rawPatch) == "" {
		return errors.New("代码块补丁内容为空")
	}
	if !strings.HasSuffix(rawPatch, "\n") {
		rawPatch += "\n"
	}

	var checkExactArgs []string
	var exactArgs []string
	var looseArgs []string
	switch action {
	case "stage":
		checkExactArgs = []string{"apply", "--check", "--cached", "--whitespace=nowarn", "--recount", "-"}
		exactArgs = []string{"apply", "--cached", "--whitespace=nowarn", "--recount", "-"}
		looseArgs = []string{"apply", "--cached", "--ignore-space-change", "--whitespace=nowarn", "--recount", "-"}
	case "unstage":
		checkExactArgs = []string{"apply", "--check", "--cached", "--reverse", "--whitespace=nowarn", "--recount", "-"}
		exactArgs = []string{"apply", "--cached", "--reverse", "--whitespace=nowarn", "--recount", "-"}
		looseArgs = []string{"apply", "--cached", "--reverse", "--ignore-space-change", "--whitespace=nowarn", "--recount", "-"}
	case "discard":
		checkExactArgs = []string{"apply", "--check", "--reverse", "--whitespace=nowarn", "--recount", "-"}
		exactArgs = []string{"apply", "--reverse", "--whitespace=nowarn", "--recount", "-"}
		looseArgs = []string{"apply", "--reverse", "--ignore-space-change", "--whitespace=nowarn", "--recount", "-"}
	default:
		return fmt.Errorf("未知的代码块操作类型: %s", action)
	}

	if _, chkErr := s.runner.RunWithStdinSilent(repoPath, rawPatch, checkExactArgs...); chkErr == nil {
		_, err := s.runner.RunWithStdin(repoPath, rawPatch, exactArgs...)
		return err
	}
	_, err := s.runner.RunWithStdin(repoPath, rawPatch, looseArgs...)
	return err
}

// ResolveConflict 图形化冲突解决：支持 ours | theirs | both | both-theirs-first | mark | write::<content> | resolve-content::<content>
func (s *GitService) ResolveConflict(repoPath string, filePath string, strategy string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	cleanRel := strings.TrimSuffix(strings.TrimSpace(filePath), "/")
	if cleanRel == "" {
		return errors.New("冲突文件路径不能为空")
	}
	fsRel := filepath.Clean(filepath.FromSlash(cleanRel))
	if strings.HasPrefix(fsRel, "..") || filepath.IsAbs(fsRel) {
		return fmt.Errorf("非法的仓库内相对路径: %s", filePath)
	}
	absTarget := filepath.Join(repoPath, fsRel)

	if strings.HasPrefix(strategy, "write::") {
		newContent := strings.TrimPrefix(strategy, "write::")
		if err := os.MkdirAll(filepath.Dir(absTarget), 0755); err != nil {
			return err
		}
		return os.WriteFile(absTarget, []byte(newContent), 0644)
	}

	if strings.HasPrefix(strategy, "resolve-content::") {
		newContent := strings.TrimPrefix(strategy, "resolve-content::")
		if err := os.MkdirAll(filepath.Dir(absTarget), 0755); err != nil {
			return err
		}
		if err := os.WriteFile(absTarget, []byte(newContent), 0644); err != nil {
			return err
		}
		_, err := s.runner.Run(repoPath, "add", "--", cleanRel)
		return err
	}

	switch strategy {
	case "ours":
		if _, hasOurs := readGitIndexStageBlob(repoPath, 2, cleanRel); !hasOurs {
			// 我方在合并前已删除该文件（DU 冲突）：采用我方即确认从索引与工作区移除
			_, err := s.runner.Run(repoPath, "rm", "-f", "--", cleanRel)
			return err
		}
		if _, err := s.runner.Run(repoPath, "checkout", "--ours", "--", cleanRel); err != nil {
			return err
		}
		_, err := s.runner.Run(repoPath, "add", "--", cleanRel)
		return err

	case "theirs":
		if _, hasTheirs := readGitIndexStageBlob(repoPath, 3, cleanRel); !hasTheirs {
			// 对方在合并前已删除该文件（UD 冲突）：采用对方即确认从索引与工作区移除
			_, err := s.runner.Run(repoPath, "rm", "-f", "--", cleanRel)
			return err
		}
		if _, err := s.runner.Run(repoPath, "checkout", "--theirs", "--", cleanRel); err != nil {
			return err
		}
		_, err := s.runner.Run(repoPath, "add", "--", cleanRel)
		return err

	case "both", "both-theirs-first":
		raw, err := os.ReadFile(absTarget)
		if err != nil {
			return fmt.Errorf("无法读取工作区冲突文件以合并双方内容: %w", err)
		}
		resolved := resolveAllConflictBlocksInText(string(raw), strategy == "both-theirs-first")
		if err := os.WriteFile(absTarget, []byte(resolved), 0644); err != nil {
			return err
		}
		_, err = s.runner.Run(repoPath, "add", "--", cleanRel)
		return err

	case "mark":
		if _, statErr := os.Stat(absTarget); os.IsNotExist(statErr) {
			_, err := s.runner.Run(repoPath, "rm", "-f", "--ignore-unmatch", "--", cleanRel)
			return err
		}
		_, err := s.runner.Run(repoPath, "add", "--", cleanRel)
		return err

	default:
		return fmt.Errorf("未知的冲突解决策略: %s", strategy)
	}
}

// GetLastCommitMessage 获取最近一次提交的完整消息（供 Amend 修订模式自动回填）
func (s *GitService) GetLastCommitMessage(repoPath string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	if !s.hasHeadCommit(repoPath) {
		return "", nil
	}
	out, err := s.runner.RunSilent(repoPath, "log", "-1", "--format=%B")
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(out), nil
}

// Commit 执行 Git 提交（支持 Amend、AllowEmpty、NoVerify、Signoff 以及提交后自动推送）
func (s *GitService) Commit(repoPath string, opts CommitOptions) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	msg := strings.TrimSpace(opts.Message)
	if msg == "" {
		return "", errors.New("提交暂存前必须填写备注内容（Commit Message）")
	}

	args := []string{"commit", "-m", msg}
	if opts.Amend {
		args = append(args, "--amend")
	}
	if opts.AllowEmpty {
		args = append(args, "--allow-empty")
	}
	if opts.NoVerify {
		args = append(args, "--no-verify")
	}
	if opts.Signoff {
		args = append(args, "--signoff")
	}

	out, err := s.runner.Run(repoPath, args...)
	if err != nil {
		return out, err
	}

	if opts.PushAfter {
		pushOut, pushErr := s.Push(repoPath, PushOptions{
			SetUpstream: true,
			PushTags:    true,
		})
		if pushErr != nil {
			return out + "\n[提交已完成，但自动推送失败]: " + pushErr.Error(), pushErr
		}
		return out + "\n" + pushOut, nil
	}
	return out, nil
}

// Fetch 抓取远程更新（当绑定了多个远程平台源时逐源独立注入各自认证令牌抓取，防止单进程 --all 跨平台凭证冲突）
func (s *GitService) Fetch(repoPath string, remote string, prune bool) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	trimmed := strings.TrimSpace(remote)
	if trimmed == "" || trimmed == "--all" {
		remotes, err := s.ListRemotes(repoPath)
		if err == nil && len(remotes) > 1 {
			var outs []string
			var errs []string
			for _, r := range remotes {
				args := []string{"fetch", r.Name}
				if prune {
					args = append(args, "--prune")
				}
				args = append(args, "--tags")
				out, fErr := s.runner.RunNetwork(repoPath, args...)
				if strings.TrimSpace(out) != "" {
					outs = append(outs, fmt.Sprintf("[%s] %s", r.Name, strings.TrimSpace(out)))
				}
				if fErr != nil {
					errs = append(errs, fmt.Sprintf("[%s] %s", r.Name, formatFriendlyGitSyncError("fetch", fErr).Error()))
				}
			}
			if len(errs) > 0 {
				return strings.Join(outs, "\n"), errors.New(strings.Join(errs, "\n"))
			}
			return strings.Join(outs, "\n"), nil
		}
	}

	args := []string{"fetch"}
	if trimmed == "" || trimmed == "--all" {
		args = append(args, "--all")
	} else {
		args = append(args, trimmed)
	}
	if prune {
		args = append(args, "--prune")
	}
	args = append(args, "--tags")
	return s.runner.RunNetwork(repoPath, args...)
}

// FetchBranch 单独获取某个指定分支对应的远程引用更新（对应分支右键菜单「获取分支」）
func (s *GitService) FetchBranch(repoPath string, branchName string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	name := strings.TrimSpace(branchName)
	if name == "" {
		return s.Fetch(repoPath, "--all", true)
	}

	// 如果是形如 origin/main 的远程分支
	if _, err := s.runner.RunSilent(repoPath, "show-ref", "--verify", "refs/remotes/"+name); err == nil {
		if slash := strings.Index(name, "/"); slash > 0 {
			remote := name[:slash]
			rBranch := name[slash+1:]
			return s.runner.RunNetwork(repoPath, "fetch", remote, rBranch)
		}
	}

	// 本地分支优先查询其绑定的上游远程源与远程分支名
	remote, remoteBranch := s.resolveBranchTracking(repoPath, name)
	if remote == "" {
		remotes, _ := s.ListRemotes(repoPath)
		if len(remotes) == 0 {
			return "", errors.New("当前仓库尚未配置任何远程源，请先在远程源配置中添加")
		}
		remote = remotes[0].Name
	}
	if remoteBranch == "" {
		remoteBranch = name
	}
	return s.runner.RunNetwork(repoPath, "fetch", remote, remoteBranch)
}

func (s *GitService) resolveBranchTracking(repoPath string, localBranch string) (string, string) {
	remOut, rErr := s.runner.RunSilent(repoPath, "config", "--get", "branch."+localBranch+".remote")
	mergeOut, mErr := s.runner.RunSilent(repoPath, "config", "--get", "branch."+localBranch+".merge")
	remote := ""
	remoteBranch := ""
	if rErr == nil {
		remote = strings.TrimSpace(remOut)
	}
	if mErr == nil {
		m := strings.TrimSpace(mergeOut)
		remoteBranch = strings.TrimPrefix(m, "refs/heads/")
	}
	return remote, remoteBranch
}

func (s *GitService) pickDefaultRemote(repoPath string) (string, error) {
	remotes, err := s.ListRemotes(repoPath)
	if err != nil || len(remotes) == 0 {
		return "", errors.New("当前仓库尚未配置任何远程源，请先点击顶部工具栏「远程源」添加远程仓库地址")
	}
	for _, r := range remotes {
		if r.Name == "origin" {
			return "origin", nil
		}
	}
	return remotes[0].Name, nil
}

func (s *GitService) hasLocalTags(repoPath string) bool {
	out, err := s.runner.RunSilent(repoPath, "for-each-ref", "--count=1", "--format=%(refname:short)", "refs/tags")
	return err == nil && strings.TrimSpace(out) != ""
}

func (s *GitService) resolvePreferredRemote(repoPath string, preferred string) (string, error) {
	rem := strings.TrimSpace(preferred)
	if strings.HasPrefix(rem, "http://") || strings.HasPrefix(rem, "https://") ||
		strings.HasPrefix(rem, "ssh://") || strings.HasPrefix(rem, "git@") {
		return rem, nil
	}
	remotes, err := s.ListRemotes(repoPath)
	if err != nil || len(remotes) == 0 {
		return "", errors.New("当前仓库尚未配置任何远程源，请先点击顶部工具栏「远程源」添加远程仓库地址")
	}
	if rem != "" {
		for _, r := range remotes {
			if r.Name == rem {
				return rem, nil
			}
		}
		// 若前端默认回退传入了 "origin"，但仓库仅配置了其他自定义远程源（如 gitee / github），自动平滑适配
		if rem != "origin" {
			return "", fmt.Errorf("未找到名为 %q 的远程源，请检查远程源配置", rem)
		}
	}
	if brOut, bErr := s.runner.RunSilent(repoPath, "symbolic-ref", "--short", "HEAD"); bErr == nil {
		if curBr := strings.TrimSpace(brOut); curBr != "" {
			trackedRem, _ := s.resolveBranchTracking(repoPath, curBr)
			if trackedRem != "" {
				for _, r := range remotes {
					if r.Name == trackedRem {
						return trackedRem, nil
					}
				}
			}
		}
	}
	for _, r := range remotes {
		if r.Name == "origin" {
			return "origin", nil
		}
	}
	return remotes[0].Name, nil
}

func (s *GitService) remoteRefExists(repoPath string, remote string, branch string) bool {
	if remote == "" || branch == "" {
		return false
	}
	_, err := s.runner.RunSilent(repoPath, "show-ref", "--verify", "refs/remotes/"+remote+"/"+branch)
	return err == nil
}

func (s *GitService) listRemoteBranchNames(repoPath string, remote string) []string {
	out, err := s.runner.RunSilent(repoPath, "for-each-ref", "--format=%(refname:short)", "refs/remotes/"+remote)
	if err != nil {
		return nil
	}
	prefix := remote + "/"
	var names []string
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		short := strings.TrimSpace(line)
		if short == "" || short == prefix+"HEAD" {
			continue
		}
		if strings.HasPrefix(short, prefix) {
			names = append(names, strings.TrimPrefix(short, prefix))
		}
	}
	return names
}

func (s *GitService) resolveRemoteHeadBranch(repoPath string, remote string) string {
	out, err := s.runner.RunSilent(repoPath, "symbolic-ref", "--short", "refs/remotes/"+remote+"/HEAD")
	if err != nil {
		return ""
	}
	return strings.TrimPrefix(strings.TrimSpace(out), remote+"/")
}

func isDefaultTrunkName(name string) bool {
	return name == "main" || name == "master"
}

func isUnrelatedHistoriesError(msg string) bool {
	return strings.Contains(strings.ToLower(msg), "unrelated histories")
}

func isNonFastForwardPushError(msg string) bool {
	lower := strings.ToLower(msg)
	return strings.Contains(lower, "non-fast-forward") ||
		strings.Contains(lower, "(fetch first)") ||
		strings.Contains(lower, "tip of your current branch is behind") ||
		strings.Contains(lower, "remote contains work that you do")
}

func formatFriendlyGitSyncError(op string, err error) error {
	if err == nil {
		return nil
	}
	raw := err.Error()
	lower := strings.ToLower(raw)
	switch {
	case strings.Contains(lower, "repository not found") || strings.Contains(lower, "requested url returned error: 404"):
		return fmt.Errorf("远程仓库不存在或无访问权限（请检查「远程源」中的 URL 与账号令牌是否正确）：\n%s", raw)
	case strings.Contains(lower, "could not resolve host") || strings.Contains(lower, "failed to connect") || strings.Contains(lower, "connection timed out"):
		return fmt.Errorf("无法连接远程仓库服务器（请检查网络连接或代理配置）：\n%s", raw)
	case strings.Contains(lower, "local changes to the following files would be overwritten") || strings.Contains(lower, "untracked working tree files would be overwritten"):
		return fmt.Errorf("本地存在与远程冲突的未跟踪或未提交文件，请先暂存/提交或储藏本地改动后再试：\n%s", raw)
	case op == "pull" && strings.Contains(lower, "no tracking information"):
		return fmt.Errorf("当前分支尚未关联远程跟踪分支，且未能匹配对应远程分支：\n%s", raw)
	case op == "push" && (strings.Contains(lower, "tag already exists in the remote") || strings.Contains(lower, "would clobber existing tag") || strings.Contains(lower, "(already exists)")):
		return fmt.Errorf("远程仓库已存在同名标签且指向不同提交（分支及其他新增标签不受影响）；为防止误覆盖远端已发布标签，Git 默认拒绝覆盖同名旧标签。如需替换远端同名标签，请前往「储藏箱与标签发布」先删除或强制覆盖该标签：\n%s", raw)
	default:
		return err
	}
}

// Pull 拉取远程更新（自动推断远程源、自动绑定未设置的上游跟踪分支、兼容独立初始化历史 --allow-unrelated-histories 与 --autostash）
func (s *GitService) Pull(repoPath string, opts PullOptions) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}

	st, err := s.GetRepoStatus(repoPath)
	if err != nil {
		return "", err
	}

	currentBranch := ""
	if st != nil && !st.Detached {
		currentBranch = strings.TrimSpace(st.CurrentBranch)
	}

	remote := strings.TrimSpace(opts.Remote)
	remoteBranch := strings.TrimSpace(opts.Branch)

	if currentBranch == "" && (remote == "" || remoteBranch == "") {
		return "", errors.New("当前处于游离 HEAD 状态（未检出具体本地分支），请先切换到本地分支后再执行拉取")
	}

	trackedRem, trackedBr := "", ""
	if currentBranch != "" {
		trackedRem, trackedBr = s.resolveBranchTracking(repoPath, currentBranch)
	}
	if remote == "" {
		remote = trackedRem
	}
	if remoteBranch == "" && (strings.TrimSpace(opts.Remote) == "" || remote == trackedRem) {
		remoteBranch = trackedBr
	}

	if remote == "" {
		defRem, rErr := s.pickDefaultRemote(repoPath)
		if rErr != nil {
			return "", rErr
		}
		remote = defRem
	}

	fetchedNow := false
	if remoteBranch == "" {
		// 先抓取最新远程分支引用，确保首次关联远程仓库时能识别 origin/master 等分支
		if _, fErr := s.runner.RunNetwork(repoPath, "fetch", "--prune", remote); fErr != nil {
			return "", formatFriendlyGitSyncError("pull", fErr)
		}
		fetchedNow = true

		if currentBranch != "" && s.remoteRefExists(repoPath, remote, currentBranch) {
			remoteBranch = currentBranch
		} else {
			remBranches := s.listRemoteBranchNames(repoPath, remote)
			if len(remBranches) == 0 {
				return fmt.Sprintf("远程仓库 (%s) 当前为空（尚无任何远程分支可拉取），可直接点击「推送 Push」上传本地代码", remote), nil
			}
			if len(remBranches) == 1 && isDefaultTrunkName(currentBranch) && isDefaultTrunkName(remBranches[0]) {
				remoteBranch = remBranches[0]
			} else if defHead := s.resolveRemoteHeadBranch(repoPath, remote); defHead != "" && len(remBranches) == 1 && isDefaultTrunkName(currentBranch) {
				remoteBranch = defHead
			} else {
				return "", fmt.Errorf(
					"远程源 %s 上尚不存在与当前本地分支「%s」同名的远程分支（远程现有分支: %s）。若需将当前分支上传至远程请直接点击「推送 Push」；若需合并其他远程分支可在左侧分支树中右键对应远程分支执行合并",
					remote,
					currentBranch,
					strings.Join(remBranches, ", "),
				)
			}
		}
	} else if trackedRem == "" && !fetchedNow {
		_, _ = s.runner.RunNetwork(repoPath, "fetch", "--prune", remote)
	}

	hasHead := s.hasHeadCommit(repoPath)
	if currentBranch != "" && trackedRem == "" && hasHead && s.remoteRefExists(repoPath, remote, remoteBranch) {
		_, _ = s.runner.RunSilent(repoPath, "branch", "--set-upstream-to="+remote+"/"+remoteBranch, currentBranch)
	}

	buildPullArgs := func(allowUnrelated bool) []string {
		a := []string{"pull"}
		if opts.Rebase && hasHead {
			a = append(a, "--rebase")
		} else {
			a = append(a, "--no-rebase", "--no-edit")
			if allowUnrelated {
				a = append(a, "--allow-unrelated-histories")
			}
		}
		if opts.Autostash && hasHead {
			a = append(a, "--autostash")
		}
		a = append(a, remote, remoteBranch)
		return a
	}

	out, pullErr := s.runner.RunNetwork(repoPath, buildPullArgs(false)...)
	if pullErr != nil && !opts.Rebase && isUnrelatedHistoriesError(pullErr.Error()) {
		// 本地初始化仓库与 Gitee/GitHub 新建带 README 仓库属于独立根历史，自动启用 --allow-unrelated-histories 合并整合
		out, pullErr = s.runner.RunNetwork(repoPath, buildPullArgs(true)...)
	}

	if currentBranch != "" && s.hasHeadCommit(repoPath) {
		if trRem, _ := s.resolveBranchTracking(repoPath, currentBranch); trRem == "" && s.remoteRefExists(repoPath, remote, remoteBranch) {
			_, _ = s.runner.RunSilent(repoPath, "branch", "--set-upstream-to="+remote+"/"+remoteBranch, currentBranch)
		}
	}

	if pullErr != nil {
		state, _ := s.detectRepoState(repoPath)
		if state == "MERGING" || state == "REBASING" {
			return out, fmt.Errorf("已拉取 %s/%s 并自动关联上游分支，检测到同名文件修改冲突：请在下方冲突列表中选择「我方 / 对方 / 已解决」并提交完成合并", remote, remoteBranch)
		}
		return out, formatFriendlyGitSyncError("pull", pullErr)
	}
	return out, nil
}

// PullTrackedBranch 拉取指定本地分支对应的远程分支（未绑定上游时自动匹配同名远程分支并绑定）
func (s *GitService) PullTrackedBranch(repoPath string, localBranch string, rebase bool) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	bName := strings.TrimSpace(localBranch)
	if bName == "" {
		return "", errors.New("分支名不能为空")
	}

	st, _ := s.GetRepoStatus(repoPath)
	remote, remoteBranch := s.resolveBranchTracking(repoPath, bName)

	if st != nil && !st.Detached && st.CurrentBranch == bName {
		return s.Pull(repoPath, PullOptions{
			Remote:    remote,
			Branch:    remoteBranch,
			Rebase:    rebase,
			Autostash: true,
		})
	}

	if remote == "" {
		defRem, rErr := s.pickDefaultRemote(repoPath)
		if rErr != nil {
			return "", rErr
		}
		remote = defRem
	}
	if remoteBranch == "" {
		if _, fErr := s.runner.RunNetwork(repoPath, "fetch", "--prune", remote); fErr != nil {
			return "", formatFriendlyGitSyncError("pull", fErr)
		}
		if s.remoteRefExists(repoPath, remote, bName) {
			remoteBranch = bName
			_, _ = s.runner.RunSilent(repoPath, "branch", "--set-upstream-to="+remote+"/"+remoteBranch, bName)
		} else {
			return "", fmt.Errorf("分支 %s 尚未绑定远程跟踪分支，且远程源 %s 上不存在同名分支", bName, remote)
		}
	}

	// 非当前检出分支：通过 git fetch <remote> <remoteBranch>:<localBranch> 免切分支安全快进更新
	out, err := s.runner.RunNetwork(repoPath, "fetch", remote, remoteBranch+":"+bName)
	if err != nil && isNonFastForwardPushError(err.Error()) {
		return out, fmt.Errorf("分支 %s 与远程 %s/%s 存在分叉提交，无法在后台直接快进，请先检出切换到该分支后再执行拉取合并", bName, remote, remoteBranch)
	}
	return out, formatFriendlyGitSyncError("pull", err)
}

func isTagAlreadyExistsPushError(msg string) bool {
	lower := strings.ToLower(msg)
	return strings.Contains(lower, "tag already exists in the remote") ||
		strings.Contains(lower, "would clobber existing tag") ||
		strings.Contains(lower, "(already exists)")
}

func (s *GitService) execSmartPush(
	repoPath string,
	localBranch string,
	remote string,
	remoteBranch string,
	setUpstream bool,
	forceWithLease bool,
	pushTags bool,
) (string, error) {
	includeTags := pushTags && s.hasLocalTags(repoPath)

	forceOpt := ""
	if forceWithLease {
		// 先同步最新远程分支引用，并将租约精确限定在目标分支 refs/heads/<remoteBranch> 上：
		// 既避免未曾 fetch 时报 stale info，也防止裸 --force-with-lease 误作用于 --tags 导致已有远程标签报 stale info
		_, _ = s.runner.RunNetwork(repoPath, "fetch", "--prune", remote)
		if oidOut, oErr := s.runner.RunSilent(repoPath, "rev-parse", "refs/remotes/"+remote+"/"+remoteBranch); oErr == nil {
			expectedOID := strings.TrimSpace(oidOut)
			forceOpt = "--force-with-lease=refs/heads/" + remoteBranch + ":" + expectedOID
		} else {
			forceOpt = "--force-with-lease=refs/heads/" + remoteBranch + ":"
		}
	}

	buildPushArgs := func(forceFlag string, atomic bool) []string {
		a := []string{"push"}
		if atomic {
			a = append(a, "--atomic")
		}
		if forceFlag != "" {
			a = append(a, forceFlag)
		}
		if includeTags {
			a = append(a, "--tags")
		}
		if setUpstream {
			a = append(a, "-u")
		}
		a = append(a, remote, localBranch+":"+remoteBranch)
		return a
	}

	// 当携带标签一并推送时优先启用 --atomic：若分支因 non-fast-forward 被拒，可防止未合并提交上的标签提前泄漏到远端
	useAtomic := includeTags
	out, err := s.runner.RunNetwork(repoPath, buildPushArgs(forceOpt, useAtomic)...)
	if err != nil && useAtomic {
		lowerErr := strings.ToLower(err.Error())
		atomicUnsupported := strings.Contains(lowerErr, "support --atomic") ||
			strings.Contains(lowerErr, "support atomic") ||
			strings.Contains(lowerErr, "atomic push") && strings.Contains(lowerErr, "not support")
		// 若远端不支持 --atomic，或分支本身正常而仅因某个历史同名标签在远端已存在导致原子事务整体中止，则回退非原子推送确保分支与其余新标签正常上传
		if atomicUnsupported || (!isNonFastForwardPushError(err.Error()) && isTagAlreadyExistsPushError(err.Error())) {
			out, err = s.runner.RunNetwork(repoPath, buildPushArgs(forceOpt, false)...)
		}
	}

	if err != nil && forceWithLease && strings.Contains(strings.ToLower(err.Error()), "stale info") {
		_, _ = s.runner.RunNetwork(repoPath, "fetch", "--prune", remote)
		if oidOut, oErr := s.runner.RunSilent(repoPath, "rev-parse", "refs/remotes/"+remote+"/"+remoteBranch); oErr == nil {
			expectedOID := strings.TrimSpace(oidOut)
			out, err = s.runner.RunNetwork(repoPath, buildPushArgs("--force-with-lease=refs/heads/"+remoteBranch+":"+expectedOID, false)...)
		}
	}

	if err != nil && !forceWithLease && isNonFastForwardPushError(err.Error()) {
		// 自动抓取远程引用并绑定上游分支，使界面立即显示领先/落后水位，并返回结构化标签唤醒前端一键同步弹窗
		_, _ = s.runner.RunNetwork(repoPath, "fetch", "--prune", remote)
		if trRem, _ := s.resolveBranchTracking(repoPath, localBranch); trRem == "" && s.remoteRefExists(repoPath, remote, remoteBranch) {
			_, _ = s.runner.RunSilent(repoPath, "branch", "--set-upstream-to="+remote+"/"+remoteBranch, localBranch)
		}
		return out, fmt.Errorf(
			"[NON_FAST_FORWARD::%s::%s::%s] 推送受阻：远程分支 %s/%s 包含本地尚未合并的提交（例如新建远程仓库时自带的 README/LICENSE 或远端已有更新）。请先拉取整合远程提交后再推送，或选择以本地为准强制覆盖远程。",
			localBranch,
			remote,
			remoteBranch,
			remote,
			remoteBranch,
		)
	}

	return out, formatFriendlyGitSyncError("push", err)
}

func formatMultiPushError(res *MultiPushResult) error {
	if res == nil || res.Failed == 0 {
		return nil
	}
	var okNames []string
	var firstNFF *RemotePushDetail
	for i := range res.Results {
		it := &res.Results[i]
		if it.Success {
			okNames = append(okNames, it.Remote)
		} else if it.NonFastForward && firstNFF == nil {
			firstNFF = it
		}
	}
	if firstNFF != nil {
		if len(okNames) > 0 {
			return fmt.Errorf(
				"[NON_FAST_FORWARD::%s::%s::%s] 已成功同步推送至 [%s]，但远程源 %s/%s 包含本地尚未合并的提交（例如新建仓库自带的 README/LICENSE 或远端更新）。请选择拉取整合后再同步推送，或以本地为准覆盖该远程源。",
				firstNFF.LocalBranch,
				firstNFF.Remote,
				firstNFF.RemoteBranch,
				strings.Join(okNames, "、"),
				firstNFF.Remote,
				firstNFF.RemoteBranch,
			)
		}
		return fmt.Errorf(
			"[NON_FAST_FORWARD::%s::%s::%s] 推送受阻：远程分支 %s/%s 包含本地尚未合并的提交（例如新建远程仓库时自带的 README/LICENSE 或远端已有更新）。请先拉取整合远程提交后再推送，或选择以本地为准强制覆盖远程。",
			firstNFF.LocalBranch,
			firstNFF.Remote,
			firstNFF.RemoteBranch,
			firstNFF.Remote,
			firstNFF.RemoteBranch,
		)
	}
	return errors.New(res.Summary)
}

// Push 推送当前或指定分支到远程仓库（当仓库绑定了多个同步推送远程源时，自动并发推送到所有已绑定平台仓库）
func (s *GitService) Push(repoPath string, opts PushOptions) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	if !s.hasHeadCommit(repoPath) {
		return "", errors.New("当前仓库尚无任何提交记录，请先暂存文件并填写备注完成首次提交后再执行推送")
	}

	status, _ := s.GetRepoStatus(repoPath)
	rawBranchSpec := strings.TrimSpace(opts.Branch)
	localBranch := rawBranchSpec
	explicitRemoteBranch := ""
	if colon := strings.Index(rawBranchSpec, ":"); colon >= 0 {
		localBranch = strings.TrimSpace(rawBranchSpec[:colon])
		explicitRemoteBranch = strings.TrimSpace(rawBranchSpec[colon+1:])
	}
	if localBranch == "" && status != nil && !status.Detached {
		localBranch = strings.TrimSpace(status.CurrentBranch)
	}
	if localBranch == "" {
		return "", errors.New("当前处于游离 HEAD 状态，请先切换到或新建本地分支后再执行推送")
	}

	effectivePushTags := opts.PushTags || !opts.SkipTags

	// 1. 若调用方显式指定了多个目标远程源 (opts.Remotes)
	if len(opts.Remotes) > 1 {
		res, err := s.PushToMultipleRemotes(repoPath, opts.Remotes, localBranch, explicitRemoteBranch, opts.ForceWithLease, effectivePushTags)
		if err != nil {
			return "", err
		}
		if res.Failed > 0 {
			return res.Summary, formatMultiPushError(res)
		}
		return res.Summary, nil
	}

	explicitSingleRemote := strings.TrimSpace(opts.Remote)
	if explicitSingleRemote == "" && len(opts.Remotes) == 1 {
		explicitSingleRemote = strings.TrimSpace(opts.Remotes[0])
	}

	// 2. 未显式锁定单个远程源时，自动检查该仓库绑定的多源同步列表
	if explicitSingleRemote == "" && !opts.SingleRemote {
		boundRemotes, bErr := s.GetBoundPushRemotes(repoPath)
		if bErr == nil && len(boundRemotes) > 1 {
			res, err := s.PushToMultipleRemotes(repoPath, boundRemotes, localBranch, explicitRemoteBranch, opts.ForceWithLease, effectivePushTags)
			if err != nil {
				return "", err
			}
			if res.Failed > 0 {
				return res.Summary, formatMultiPushError(res)
			}
			return res.Summary, nil
		}
		if bErr == nil && len(boundRemotes) == 1 && s.remoteBinds != nil && s.remoteBinds.HasExplicitBinding(repoPath) {
			explicitSingleRemote = boundRemotes[0]
		}
	}

	trackedRem, trackedBr := s.resolveBranchTracking(repoPath, localBranch)
	remote := explicitSingleRemote
	if remote == "" {
		remote = trackedRem
	}
	if remote == "" {
		defRem, rErr := s.pickDefaultRemote(repoPath)
		if rErr != nil {
			return "", rErr
		}
		remote = defRem
	}

	remoteBranch := localBranch
	if explicitRemoteBranch != "" {
		remoteBranch = explicitRemoteBranch
	} else if rawBranchSpec == "" && trackedBr != "" && (explicitSingleRemote == "" || remote == trackedRem) {
		remoteBranch = trackedBr
	}

	needSetUpstream := opts.SetUpstream || trackedRem == ""
	return s.execSmartPush(repoPath, localBranch, remote, remoteBranch, needSetUpstream, opts.ForceWithLease, effectivePushTags)
}

// PushBranchTo 将指定本地分支推送到任意指定远程源的目标分支（对应分支右键菜单「推送到...」，默认一并同步本地标签）
func (s *GitService) PushBranchTo(
	repoPath string,
	localBranch string,
	remote string,
	remoteBranch string,
	setUpstream bool,
	forceWithLease bool,
) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	if !s.hasHeadCommit(repoPath) {
		return "", errors.New("当前仓库尚无任何提交记录，请先完成首次提交后再推送")
	}
	src := strings.TrimSpace(localBranch)
	if src == "" {
		return "", errors.New("本地来源分支不能为空")
	}

	trackedRem, trackedBr := s.resolveBranchTracking(repoPath, src)
	rem := strings.TrimSpace(remote)
	dst := strings.TrimSpace(remoteBranch)
	if rem == "" {
		rem = trackedRem
	}
	if rem == "" {
		defRem, rErr := s.pickDefaultRemote(repoPath)
		if rErr != nil {
			return "", rErr
		}
		rem = defRem
	}
	if dst == "" {
		if trackedBr != "" && rem == trackedRem {
			dst = trackedBr
		} else {
			dst = src
		}
	}

	needSetUpstream := setUpstream || trackedRem == ""
	return s.execSmartPush(repoPath, src, rem, dst, needSetUpstream, forceWithLease, true)
}

// ListBranches 列出所有本地分支与远程分支（包含上游跟踪水位、最后提交摘要及各工作树未提交项数量角标）
func (s *GitService) ListBranches(repoPath string) ([]BranchInfo, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}

	// 统计当前主工作树及各并行工作树关联分支的未提交变更数量
	dirtyByBranch := make(map[string]int)
	wtPathByBranch := make(map[string]string)

	if wts, wtErr := s.ListWorktrees(repoPath); wtErr == nil && len(wts) > 0 {
		for _, wt := range wts {
			if wt.Branch == "" || wt.IsBare {
				continue
			}
			wtPathByBranch[wt.Branch] = wt.Path
			if st, sErr := s.GetRepoStatus(wt.Path); sErr == nil && st != nil {
				dirtyByBranch[wt.Branch] = len(st.Staged) + len(st.Unstaged) + len(st.Untracked) + len(st.Conflicted)
			}
		}
	} else if st, sErr := s.GetRepoStatus(repoPath); sErr == nil && st != nil && !st.Detached {
		dirtyByBranch[st.CurrentBranch] = len(st.Staged) + len(st.Unstaged) + len(st.Untracked) + len(st.Conflicted)
	}

	format := strings.Join([]string{
		"%(refname)",
		"%(refname:short)",
		"%(HEAD)",
		"%(upstream:short)",
		"%(upstream:track)",
		"%(objectname:short)",
		"%(contents:subject)",
		"%(committerdate:relative)",
	}, logFieldSep)

	out, err := s.runner.RunSilent(repoPath, "for-each-ref", "--sort=-committerdate", "--format="+format, "refs/heads", "refs/remotes")
	if err != nil {
		return nil, err
	}

	branches := make([]BranchInfo, 0)
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		f := strings.Split(line, logFieldSep)
		if len(f) < 8 {
			continue
		}
		fullRef := f[0]
		shortName := f[1]
		if strings.HasSuffix(fullRef, "/HEAD") {
			continue
		}

		isRemote := strings.HasPrefix(fullRef, "refs/remotes/")
		remoteName := ""
		if isRemote {
			if slash := strings.Index(shortName, "/"); slash > 0 {
				remoteName = shortName[:slash]
			} else {
				continue
			}
		}

		ahead, behind := parseTrackCounts(f[4])
		uncommitted := 0
		wtPath := ""
		if !isRemote {
			uncommitted = dirtyByBranch[shortName]
			wtPath = wtPathByBranch[shortName]
		}

		branches = append(branches, BranchInfo{
			Name:             shortName,
			FullName:         fullRef,
			IsRemote:         isRemote,
			RemoteName:       remoteName,
			IsCurrent:        strings.TrimSpace(f[2]) == "*",
			Upstream:         f[3],
			Ahead:            ahead,
			Behind:           behind,
			UncommittedCount: uncommitted,
			WorktreePath:     wtPath,
			LastHash:         f[5],
			LastSubject:      f[6],
			LastCommitAge:    f[7],
		})
	}
	return branches, nil
}

func parseTrackCounts(track string) (int, int) {
	ahead, behind := 0, 0
	trimmed := strings.Trim(track, "[] ")
	if trimmed == "" {
		return 0, 0
	}
	for _, seg := range strings.Split(trimmed, ",") {
		seg = strings.TrimSpace(seg)
		if strings.HasPrefix(seg, "ahead ") {
			ahead, _ = strconv.Atoi(strings.TrimPrefix(seg, "ahead "))
		} else if strings.HasPrefix(seg, "behind ") {
			behind, _ = strconv.Atoi(strings.TrimPrefix(seg, "behind "))
		}
	}
	return ahead, behind
}

// CreateBranch 基于指定起点（默认 HEAD）创建分支，可选立即切换过去
func (s *GitService) CreateBranch(repoPath string, branchName string, startPoint string, checkout bool) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	name := strings.TrimSpace(branchName)
	if name == "" {
		return errors.New("新分支名称不能为空")
	}

	var args []string
	if checkout {
		args = []string{"checkout", "-b", name}
	} else {
		args = []string{"branch", name}
	}
	if strings.TrimSpace(startPoint) != "" {
		args = append(args, strings.TrimSpace(startPoint))
	}
	_, err := s.runner.Run(repoPath, args...)
	return err
}

// SwitchBranch 切换分支（若选择远程分支如 origin/feat，自动创建同名本地追踪分支；支持切换前自动 Stash）
func (s *GitService) SwitchBranch(repoPath string, targetBranch string, autoStash bool) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	target := strings.TrimSpace(targetBranch)
	if target == "" {
		return errors.New("目标分支不能为空")
	}

	stashed := false
	if autoStash {
		st, err := s.GetRepoStatus(repoPath)
		if err == nil && (len(st.Staged)+len(st.Unstaged)+len(st.Untracked) > 0) {
			if _, sErr := s.SaveStash(repoPath, "切换分支自动暂存 -> "+target, true, false); sErr == nil {
				stashed = true
			}
		}
	}

	var switchErr error
	if strings.HasPrefix(target, "refs/remotes/") {
		shortRemote := strings.TrimPrefix(target, "refs/remotes/")
		_, switchErr = s.runner.Run(repoPath, "checkout", "--track", shortRemote)
	} else {
		if slash := strings.Index(target, "/"); slash > 0 {
			_, localCheckErr := s.runner.RunSilent(repoPath, "show-ref", "--verify", "refs/heads/"+target)
			_, remoteCheckErr := s.runner.RunSilent(repoPath, "show-ref", "--verify", "refs/remotes/"+target)
			if localCheckErr != nil && remoteCheckErr == nil {
				localName := target[slash+1:]
				if _, existsLocal := s.runner.RunSilent(repoPath, "show-ref", "--verify", "refs/heads/"+localName); existsLocal == nil {
					_, switchErr = s.runner.Run(repoPath, "checkout", localName)
				} else {
					_, switchErr = s.runner.Run(repoPath, "checkout", "--track", target)
				}
			} else {
				_, switchErr = s.runner.Run(repoPath, "checkout", target)
			}
		} else {
			_, switchErr = s.runner.Run(repoPath, "checkout", target)
		}
	}

	if stashed && switchErr == nil {
		stashRef := "stash" + string(rune(64)) + "{0}"
		_, _ = s.PopStash(repoPath, stashRef)
	}
	return switchErr
}

// RenameBranch 重命名本地分支
func (s *GitService) RenameBranch(repoPath string, oldName string, newName string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	_, err := s.runner.Run(repoPath, "branch", "-m", strings.TrimSpace(oldName), strings.TrimSpace(newName))
	return err
}

// DeleteBranch 删除本地分支或远程分支
func (s *GitService) DeleteBranch(repoPath string, branchName string, isRemote bool, force bool) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	name := strings.TrimSpace(branchName)
	if isRemote {
		slash := strings.Index(name, "/")
		if slash <= 0 {
			return fmt.Errorf("无效的远程分支名: %s", name)
		}
		remote := name[:slash]
		rBranch := name[slash+1:]
		_, err := s.runner.RunNetwork(repoPath, "push", remote, "--delete", rBranch)
		return err
	}
	flag := "-d"
	if force {
		flag = "-D"
	}
	_, err := s.runner.Run(repoPath, "branch", flag, name)
	return err
}

// SetUpstreamBranch 绑定或解绑本地分支的上游远程追踪分支（当 upstream 传空字符串时取消跟踪）
func (s *GitService) SetUpstreamBranch(repoPath string, localBranch string, upstream string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	b := strings.TrimSpace(localBranch)
	up := strings.TrimSpace(upstream)
	if up == "" {
		_, err := s.runner.Run(repoPath, "branch", "--unset-upstream", b)
		return err
	}
	_, err := s.runner.Run(repoPath, "branch", "--set-upstream-to="+up, b)
	return err
}

// CompareBranchWithCurrent 将指定分支与当前分支（HEAD）进行提交与变更文件差异对比
func (s *GitService) CompareBranchWithCurrent(repoPath string, targetBranch string) (*BranchCompareResult, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	target := strings.TrimSpace(targetBranch)
	if target == "" {
		return nil, errors.New("对比的目标分支不能为空")
	}

	st, err := s.GetRepoStatus(repoPath)
	if err != nil {
		return nil, err
	}
	currentName := st.CurrentBranch
	if currentName == "" {
		currentName = "HEAD"
	}

	res := &BranchCompareResult{
		CurrentBranch: currentName,
		TargetBranch:  target,
		Commits:       make([]BranchCompareCommit, 0),
		Files:         make([]CommitFileStat, 0),
	}

	// 计算双向领先/落后提交数：HEAD...target 输出 "<HEAD独有数>\t<target独有数>"
	if cntOut, cErr := s.runner.RunSilent(repoPath, "rev-list", "--left-right", "--count", "HEAD..."+target); cErr == nil {
		parts := strings.Fields(strings.TrimSpace(cntOut))
		if len(parts) >= 2 {
			res.BehindCount, _ = strconv.Atoi(parts[0])
			res.AheadCount, _ = strconv.Atoi(parts[1])
		}
	}

	// 读取两侧差异提交列表
	logFmt := strings.Join([]string{"%m", "%H", "%h", "%an", "%cr", "%s"}, logFieldSep)
	if logOut, lErr := s.runner.RunSilent(repoPath, "log", "--left-right", "--max-count=150", "--format="+logFmt, "HEAD..."+target); lErr == nil {
		for _, line := range strings.Split(strings.TrimSpace(logOut), "\n") {
			if strings.TrimSpace(line) == "" {
				continue
			}
			f := strings.Split(line, logFieldSep)
			if len(f) < 6 {
				continue
			}
			dir := "incoming"
			if strings.TrimSpace(f[0]) == "<" {
				dir = "outgoing"
			}
			res.Commits = append(res.Commits, BranchCompareCommit{
				Hash:         f[1],
				ShortHash:    f[2],
				AuthorName:   f[3],
				RelativeDate: f[4],
				Subject:      f[5],
				Direction:    dir,
			})
		}
	}

	// 读取当前分支与目标分支的文件树差异
	statusOut, _ := s.runner.RunSilent(repoPath, "diff", "--name-status", "-M", "HEAD", target)
	numOut, _ := s.runner.RunSilent(repoPath, "diff", "--numstat", "-M", "HEAD", target)
	files, added, deleted := parseNameStatusAndNumstat(statusOut, numOut)
	res.Files = files
	res.TotalAdded = added
	res.TotalDeleted = deleted

	return res, nil
}

// GetBranchCompareFileDiff 获取当前分支与目标对比分支之间单个文件的代码差异 Diff
func (s *GitService) GetBranchCompareFileDiff(repoPath string, targetBranch string, filePath string) (*FileDiffResult, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	target := strings.TrimSpace(targetBranch)
	fp := strings.TrimSpace(filePath)
	if target == "" || fp == "" {
		return nil, errors.New("分支名与文件路径不能为空")
	}
	raw, err := s.runner.RunSilent(repoPath, "diff", "--unified=3", "HEAD", target, "--", fp)
	if err != nil {
		return nil, err
	}
	return parseUnifiedDiff(raw, fp), nil
}

// GetPullRequestInfo 自动根据远程源地址生成 GitHub / GitLab / Gitee / Bitbucket / Gitea 的创建拉取请求网页链接
func (s *GitService) GetPullRequestInfo(repoPath string, sourceBranch string, targetBranch string) (*PullRequestInfo, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}
	src := strings.TrimSpace(sourceBranch)
	if src == "" {
		if st, err := s.GetRepoStatus(repoPath); err == nil && st != nil && !st.Detached {
			src = st.CurrentBranch
		}
	}
	// 支持显式传入 "remoteName::branchName" 切换多远程平台 PR 链接，或解析 origin/feature 远程分支名
	remoteHint := ""
	if sepIdx := strings.Index(src, "::"); sepIdx > 0 {
		remoteHint = strings.TrimSpace(src[:sepIdx])
		src = strings.TrimSpace(src[sepIdx+2:])
		if src == "" {
			if st, err := s.GetRepoStatus(repoPath); err == nil && st != nil && !st.Detached {
				src = st.CurrentBranch
			}
		}
	}
	if slash := strings.Index(src, "/"); slash > 0 {
		if _, rErr := s.runner.RunSilent(repoPath, "show-ref", "--verify", "refs/remotes/"+src); rErr == nil {
			if remoteHint == "" {
				remoteHint = src[:slash]
			}
			src = src[slash+1:]
		}
	}

	remotes, err := s.ListRemotes(repoPath)
	if err != nil || len(remotes) == 0 {
		return nil, errors.New("当前仓库尚未配置远程源地址，请先添加远程源")
	}

	chosenRemote := remotes[0]
	if remoteHint != "" {
		for _, r := range remotes {
			if r.Name == remoteHint {
				chosenRemote = r
				break
			}
		}
	} else {
		trackedRem, _ := s.resolveBranchTracking(repoPath, src)
		for _, r := range remotes {
			if (trackedRem != "" && r.Name == trackedRem) || (trackedRem == "" && r.Name == "origin") {
				chosenRemote = r
				break
			}
		}
	}

	rawRemoteURL := chosenRemote.PushURL
	if rawRemoteURL == "" {
		rawRemoteURL = chosenRemote.FetchURL
	}
	webBase, hostLower, err := parseRemoteToWebBaseURL(rawRemoteURL)
	if err != nil {
		return nil, err
	}

	dst := strings.TrimSpace(targetBranch)
	if dst == "" {
		dst = s.guessDefaultTargetBranch(repoPath, src)
	}

	provider := "Custom"
	createURL := ""
	escapedSrc := url.PathEscape(src)
	escapedDst := url.PathEscape(dst)

	switch {
	case strings.Contains(hostLower, "github"):
		provider = "GitHub"
		createURL = fmt.Sprintf("%s/compare/%s...%s?expand=1", webBase, escapedDst, escapedSrc)
	case strings.Contains(hostLower, "gitlab"):
		provider = "GitLab"
		createURL = fmt.Sprintf(
			"%s/-/merge_requests/new?merge_request[source_branch]=%s&merge_request[target_branch]=%s",
			webBase,
			url.QueryEscape(src),
			url.QueryEscape(dst),
		)
	case strings.Contains(hostLower, "gitee.com"):
		provider = "Gitee"
		createURL = fmt.Sprintf("%s/pull/new/%s...%s", webBase, escapedSrc, escapedDst)
	case strings.Contains(hostLower, "bitbucket"):
		provider = "Bitbucket"
		createURL = fmt.Sprintf(
			"%s/pull-requests/new?source=%s&dest=%s",
			webBase,
			url.QueryEscape(src),
			url.QueryEscape(dst),
		)
	case strings.Contains(hostLower, "codeberg") || strings.Contains(hostLower, "gitea"):
		provider = "Gitea"
		createURL = fmt.Sprintf("%s/compare/%s...%s", webBase, escapedDst, escapedSrc)
	default:
		// 私有自建 GitLab / Gitea / GitHub Enterprise 通用回退（默认兼容 GitHub/Gitea compare 路由，同时展示仓库主页）
		provider = "Git 托管平台"
		createURL = fmt.Sprintf("%s/compare/%s...%s?expand=1", webBase, escapedDst, escapedSrc)
	}

	return &PullRequestInfo{
		Provider:     provider,
		RemoteName:   chosenRemote.Name,
		WebBaseURL:   webBase,
		CreateURL:    createURL,
		SourceBranch: src,
		TargetBranch: dst,
	}, nil
}

func (s *GitService) guessDefaultTargetBranch(repoPath string, sourceBranch string) string {
	candidates := []string{"main", "master", "develop", "dev"}
	branches, _ := s.ListBranches(repoPath)
	existing := make(map[string]bool)
	for _, b := range branches {
		if !b.IsRemote {
			existing[b.Name] = true
		} else if slash := strings.Index(b.Name, "/"); slash > 0 {
			existing[b.Name[slash+1:]] = true
		}
	}
	for _, c := range candidates {
		if existing[c] && c != sourceBranch {
			return c
		}
	}
	for _, c := range candidates {
		if existing[c] {
			return c
		}
	}
	return "main"
}

func parseRemoteToWebBaseURL(raw string) (string, string, error) {
	u := strings.TrimSpace(raw)
	if u == "" {
		return "", "", errors.New("远程源 URL 为空")
	}

	// 处理 HTTP / HTTPS 地址
	if strings.HasPrefix(u, "http://") || strings.HasPrefix(u, "https://") {
		parsed, err := url.Parse(u)
		if err != nil || parsed.Host == "" {
			return "", "", fmt.Errorf("无法解析远程源 HTTP 地址: %s", u)
		}
		cleanPath := strings.TrimSuffix(strings.TrimRight(parsed.Path, "/"), ".git")
		webBase := fmt.Sprintf("%s://%s%s", parsed.Scheme, parsed.Host, cleanPath)
		return webBase, strings.ToLower(parsed.Host), nil
	}

	// 处理 ssh://[user-at]host[:port]/owner/repo.git
	if strings.HasPrefix(u, "ssh://") {
		parsed, err := url.Parse(u)
		if err != nil || parsed.Host == "" {
			return "", "", fmt.Errorf("无法解析远程源 SSH 地址: %s", u)
		}
		hostOnly := parsed.Hostname()
		cleanPath := strings.TrimSuffix(strings.TrimRight(parsed.Path, "/"), ".git")
		webBase := fmt.Sprintf("https://%s%s", hostOnly, cleanPath)
		return webBase, strings.ToLower(hostOnly), nil
	}

	// 处理 SCP 风格 SSH 地址: git-user-at-host:owner/repo.git
	atChar := string(rune(64))
	if colonIdx := strings.Index(u, ":"); colonIdx > 0 && !strings.Contains(u[:colonIdx], "/") {
		hostPart := u[:colonIdx]
		if atIdx := strings.Index(hostPart, atChar); atIdx >= 0 {
			hostPart = hostPart[atIdx+1:]
		}
		repoPart := strings.TrimPrefix(u[colonIdx+1:], "/")
		repoPart = strings.TrimSuffix(strings.TrimRight(repoPart, "/"), ".git")
		webBase := fmt.Sprintf("https://%s/%s", hostPart, repoPart)
		return webBase, strings.ToLower(hostPart), nil
	}

	return "", "", fmt.Errorf("该远程源为本地路径或非网页托管仓库 (%s)，不支持直接打开网页拉取请求", u)
}

// MergeBranch 将指定分支合并到当前分支（支持 --no-ff 保留合并节点、--squash 压缩合并）
func (s *GitService) MergeBranch(repoPath string, sourceBranch string, noFastForward bool, squash bool, message string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	args := []string{"merge"}
	if noFastForward && !squash {
		args = append(args, "--no-ff")
	}
	if squash {
		args = append(args, "--squash")
	}
	if strings.TrimSpace(message) != "" && !squash {
		args = append(args, "-m", strings.TrimSpace(message))
	}
	args = append(args, strings.TrimSpace(sourceBranch))
	return s.runner.Run(repoPath, args...)
}

// RebaseBranch 将当前分支变基到目标分支/提交之上（支持 autostash）
func (s *GitService) RebaseBranch(repoPath string, ontoRef string, autostash bool) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	args := []string{"rebase"}
	if autostash {
		args = append(args, "--autostash")
	}
	args = append(args, strings.TrimSpace(ontoRef))
	return s.runner.Run(repoPath, args...)
}

// CheckoutRef 检出任意提交 Hash 或标签（进入游离 HEAD 或切换引用）
func (s *GitService) CheckoutRef(repoPath string, ref string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	_, err := s.runner.Run(repoPath, "checkout", strings.TrimSpace(ref))
	return err
}

// CherryPick 遴选指定提交到当前分支（支持 noCommit 只放入暂存区不直接提交）
func (s *GitService) CherryPick(repoPath string, commitHash string, noCommit bool) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	args := []string{"cherry-pick"}
	if noCommit {
		args = append(args, "--no-commit")
	}
	args = append(args, strings.TrimSpace(commitHash))
	return s.runner.Run(repoPath, args...)
}

// RevertCommit 生成反向提交以安全撤销指定历史提交
func (s *GitService) RevertCommit(repoPath string, commitHash string, noCommit bool) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	args := []string{"revert"}
	if noCommit {
		args = append(args, "--no-commit")
	} else {
		args = append(args, "--no-edit")
	}
	args = append(args, strings.TrimSpace(commitHash))
	return s.runner.Run(repoPath, args...)
}

// ResetToCommit 将当前分支重置到目标提交：soft(保留暂存) | mixed(保留工作区修改) | hard(彻底丢弃未提交修改)
func (s *GitService) ResetToCommit(repoPath string, targetRef string, mode string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	flag := "--mixed"
	switch mode {
	case "soft":
		flag = "--soft"
	case "mixed":
		flag = "--mixed"
	case "hard":
		flag = "--hard"
	default:
		return "", fmt.Errorf("不支持的 Reset 模式: %s", mode)
	}
	return s.runner.Run(repoPath, "reset", flag, strings.TrimSpace(targetRef))
}

// ContinueOrAbortState 统一处理合并/变基/遴选/回滚进行中的继续(continue)、跳过(skip)与安全中止(abort)
func (s *GitService) ContinueOrAbortState(repoPath string, action string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	state, _ := s.detectRepoState(repoPath)
	switch state {
	case "MERGING":
		if action == "abort" {
			return s.runner.Run(repoPath, "merge", "--abort")
		}
		if action == "continue" {
			return s.runner.Run(repoPath, "-c", "core.editor=true", "merge", "--continue")
		}
	case "REBASING":
		if action == "abort" {
			return s.runner.Run(repoPath, "rebase", "--abort")
		}
		if action == "skip" {
			return s.runner.Run(repoPath, "rebase", "--skip")
		}
		if action == "continue" {
			return s.runner.Run(repoPath, "-c", "core.editor=true", "rebase", "--continue")
		}
	case "CHERRY_PICKING":
		if action == "abort" {
			return s.runner.Run(repoPath, "cherry-pick", "--abort")
		}
		if action == "skip" {
			return s.runner.Run(repoPath, "cherry-pick", "--skip")
		}
		if action == "continue" {
			return s.runner.Run(repoPath, "-c", "core.editor=true", "cherry-pick", "--continue")
		}
	case "REVERTING":
		if action == "abort" {
			return s.runner.Run(repoPath, "revert", "--abort")
		}
		if action == "skip" {
			return s.runner.Run(repoPath, "revert", "--skip")
		}
		if action == "continue" {
			return s.runner.Run(repoPath, "-c", "core.editor=true", "revert", "--continue")
		}
	case "BISECTING":
		if action == "abort" || action == "reset" {
			return s.runner.Run(repoPath, "bisect", "reset")
		}
	}
	return "", fmt.Errorf("当前仓库状态 (%s) 不支持执行 %s 操作", state, action)
}

// OpenWorkingFile 用操作系统默认关联程序打开工作区文件/目录（version="after"）或导出打开变更前旧版本（version="before"）
func (s *GitService) OpenWorkingFile(repoPath string, relPath string, version string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	clean := strings.TrimSuffix(strings.TrimSpace(relPath), "/")
	if clean == "" {
		return errors.New("目标路径不能为空")
	}

	targetToOpen := filepath.Join(repoPath, filepath.FromSlash(clean))
	verLower := strings.ToLower(strings.TrimSpace(version))
	if verLower == "ours" || verLower == "theirs" {
		stageNum := 2
		if verLower == "theirs" {
			stageNum = 3
		}
		raw, ok := readGitIndexStageBlob(repoPath, stageNum, clean)
		if !ok {
			return fmt.Errorf("该冲突文件不存在对应的 %s 版本", verLower)
		}
		tmpFile := filepath.Join(os.TempDir(), fmt.Sprintf("gitpulse-%s-%s", verLower, filepath.Base(clean)))
		if wErr := os.WriteFile(tmpFile, raw, 0644); wErr != nil {
			return wErr
		}
		targetToOpen = tmpFile
	} else if verLower == "before" {
		slashPath := filepath.ToSlash(clean)
		var raw []byte
		var err error
		cmdIdx := exec.Command("git", "-C", repoPath, "cat-file", "-p", ":0:"+slashPath)
		configureCmdPlatform(cmdIdx)
		raw, err = cmdIdx.Output()
		if err != nil || len(raw) == 0 {
			cmdHead := exec.Command("git", "-C", repoPath, "cat-file", "-p", "HEAD:"+slashPath)
			configureCmdPlatform(cmdHead)
			raw, err = cmdHead.Output()
			if err != nil {
				return fmt.Errorf("无法读取该文件的变更前版本（可能为新增文件）: %w", err)
			}
		}
		tmpFile := filepath.Join(os.TempDir(), "gitpulse-before-"+filepath.Base(clean))
		if wErr := os.WriteFile(tmpFile, raw, 0644); wErr != nil {
			return wErr
		}
		targetToOpen = tmpFile
	} else {
		if _, err := os.Stat(targetToOpen); err != nil {
			return fmt.Errorf("目标文件或目录在工作区中不存在: %w", err)
		}
	}

	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("cmd", "/c", "start", "", targetToOpen)
		configureCmdPlatform(cmd)
	case "darwin":
		cmd = exec.Command("open", targetToOpen)
	default:
		cmd = exec.Command("xdg-open", targetToOpen)
	}
	return cmd.Start()
}

// LaunchExternalDiff 调用外部差异对比工具（优先使用 git difftool，未配置时自动探测 VS Code 对比）
func (s *GitService) LaunchExternalDiff(repoPath string, relPath string, staged bool) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	clean := strings.TrimSuffix(strings.TrimSpace(relPath), "/")
	if clean == "" {
		return errors.New("文件路径不能为空")
	}

	diffTool, _ := s.runner.RunSilent(repoPath, "config", "--get", "diff.tool")
	if strings.TrimSpace(diffTool) != "" {
		args := []string{"-C", repoPath, "difftool", "--no-prompt"}
		if staged {
			args = append(args, "--cached")
		}
		args = append(args, "--", clean)
		cmd := exec.Command("git", args...)
		configureCmdPlatform(cmd)
		return cmd.Start()
	}

	if codeBin, lookErr := exec.LookPath("code"); lookErr == nil {
		slashPath := filepath.ToSlash(clean)
		spec := ":0:" + slashPath
		if staged {
			spec = "HEAD:" + slashPath
		}
		cmdCat := exec.Command("git", "-C", repoPath, "cat-file", "-p", spec)
		configureCmdPlatform(cmdCat)
		rawBefore, _ := cmdCat.Output()
		tmpBefore := filepath.Join(os.TempDir(), "gitpulse-diff-before-"+filepath.Base(clean))
		_ = os.WriteFile(tmpBefore, rawBefore, 0644)
		afterPath := filepath.Join(repoPath, filepath.FromSlash(clean))
		cmd := exec.Command(codeBin, "--diff", tmpBefore, afterPath)
		configureCmdPlatform(cmd)
		return cmd.Start()
	}

	return errors.New("尚未配置外部差异对比工具（可在 Git 配置中设置 diff.tool，或安装 VS Code）")
}

// StopTrackingPaths 停止跟踪指定文件或目录（从 Git 索引移除，但完整保留本地硬盘文件 git rm --cached -r）
func (s *GitService) StopTrackingPaths(repoPath string, paths []string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	clean := normalizeRelPaths(paths)
	for _, batch := range chunkPathsForCLI(clean) {
		args := append([]string{"rm", "--cached", "-r", "--ignore-unmatch", "--"}, batch...)
		if _, err := s.runner.Run(repoPath, args...); err != nil {
			return err
		}
	}
	return nil
}

// RemovePaths 从工作区及版本库中移除指定文件或目录（已跟踪项批量执行 git rm -rf --ignore-unmatch，未跟踪项清理本地文件）
func (s *GitService) RemovePaths(repoPath string, paths []string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	clean := normalizeRelPaths(paths)
	if len(clean) == 0 {
		return nil
	}
	for _, rel := range clean {
		cleanRel := filepath.Clean(filepath.FromSlash(rel))
		if strings.HasPrefix(cleanRel, "..") || filepath.IsAbs(cleanRel) {
			return fmt.Errorf("拒绝移除越界路径: %s", rel)
		}
	}
	for _, batch := range chunkPathsForCLI(clean) {
		args := append([]string{"rm", "-rf", "--ignore-unmatch", "--"}, batch...)
		if _, rmErr := s.runner.Run(repoPath, args...); rmErr != nil {
			return rmErr
		}
	}
	for _, rel := range clean {
		cleanRel := filepath.Clean(filepath.FromSlash(rel))
		target := filepath.Join(repoPath, cleanRel)
		if _, statErr := os.Stat(target); statErr == nil {
			if rmErr := os.RemoveAll(target); rmErr != nil {
				return rmErr
			}
		}
	}
	return nil
}

// AppendGitIgnoreRules 向仓库 .gitignore 追加一条或多条忽略规则（自动去重）
func (s *GitService) AppendGitIgnoreRules(repoPath string, patterns []string) error {
	if err := validateRepoPath(repoPath); err != nil {
		return err
	}
	existing, err := s.GetGitIgnore(repoPath)
	if err != nil {
		return err
	}
	existingSet := make(map[string]bool)
	for _, l := range strings.Split(strings.ReplaceAll(existing, "\r\n", "\n"), "\n") {
		t := strings.TrimSpace(l)
		if t != "" {
			existingSet[t] = true
		}
	}
	var toAdd []string
	for _, p := range patterns {
		t := strings.TrimSpace(p)
		if t != "" && !existingSet[t] {
			existingSet[t] = true
			toAdd = append(toAdd, t)
		}
	}
	if len(toAdd) == 0 {
		return nil
	}
	var buf strings.Builder
	buf.WriteString(existing)
	if existing != "" && !strings.HasSuffix(existing, "\n") {
		buf.WriteString("\n")
	}
	for _, rule := range toAdd {
		buf.WriteString(rule + "\n")
	}
	return s.SaveGitIgnore(repoPath, buf.String())
}

// TrackGitLFS 使用 Git LFS 跟踪指定文件扩展模式（如 *.db, *.zip）
func (s *GitService) TrackGitLFS(repoPath string, pattern string) (string, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return "", err
	}
	pat := strings.TrimSpace(pattern)
	if pat == "" {
		return "", errors.New("LFS 跟踪匹配模式不能为空")
	}
	return s.runner.Run(repoPath, "lfs", "track", pat)
}

// AppendIgnoreRuleScoped 按指定作用域写入忽略规则：repo(.gitignore) | exclude(.git/info/exclude) | global(全局 core.excludesfile)
func (s *GitService) AppendIgnoreRuleScoped(repoPath string, pattern string, scope string) error {
	rule := strings.TrimSpace(pattern)
	if rule == "" {
		return errors.New("忽略规则模式不能为空")
	}

	var targetFile string
	switch strings.ToLower(strings.TrimSpace(scope)) {
	case "exclude":
		if err := validateRepoPath(repoPath); err != nil {
			return err
		}
		gitDir := s.resolveGitDir(repoPath)
		infoDir := filepath.Join(gitDir, "info")
		if err := os.MkdirAll(infoDir, 0755); err != nil {
			return err
		}
		targetFile = filepath.Join(infoDir, "exclude")
	case "global":
		out, _ := s.runner.RunSilent("", "config", "--global", "--get", "core.excludesfile")
		globalPath := strings.TrimSpace(out)
		home, _ := os.UserHomeDir()
		if globalPath == "" {
			globalPath = filepath.Join(home, ".gitignore_global")
			_, _ = s.runner.Run("", "config", "--global", "core.excludesfile", globalPath)
		} else if strings.HasPrefix(globalPath, "~/") || strings.HasPrefix(globalPath, "~\\") {
			globalPath = filepath.Join(home, globalPath[2:])
		} else if strings.Contains(strings.ToUpper(globalPath), "%USERPROFILE%") && home != "" {
			reEnv := regexp.MustCompile(`(?i)%USERPROFILE%`)
			globalPath = reEnv.ReplaceAllString(globalPath, home)
		}
		if dir := filepath.Dir(globalPath); dir != "" {
			_ = os.MkdirAll(dir, 0755)
		}
		targetFile = globalPath
	default:
		return s.AppendGitIgnoreRules(repoPath, []string{rule})
	}

	var existing string
	if data, err := os.ReadFile(targetFile); err == nil {
		existing = string(data)
	}
	for _, line := range strings.Split(strings.ReplaceAll(existing, "\r\n", "\n"), "\n") {
		if strings.TrimSpace(line) == rule {
			return nil
		}
	}
	var buf strings.Builder
	buf.WriteString(existing)
	if existing != "" && !strings.HasSuffix(existing, "\n") {
		buf.WriteString("\n")
	}
	buf.WriteString(rule + "\n")
	return os.WriteFile(targetFile, []byte(buf.String()), 0644)
}
