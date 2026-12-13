package main

import (
	"fmt"
	"strings"
)

const (
	logFieldSep  = "\x1f"
	logRecordSep = "\x1e"
)

// GetCommitGraph 构建带有多轨道拓扑泳道布局的 Git 提交树列表
func (s *GitService) GetCommitGraph(repoPath string, opts LogQueryOptions) ([]CommitNode, error) {
	if err := validateRepoPath(repoPath); err != nil {
		return nil, err
	}

	// 检查空仓库（尚未产生首个提交）
	if !s.hasHeadCommit(repoPath) {
		return []CommitNode{}, nil
	}

	maxCount := opts.MaxCount
	if maxCount <= 0 || maxCount > 1000 {
		maxCount = 250
	}

	format := strings.Join([]string{
		"%H",  // 0: full hash
		"%h",  // 1: short hash
		"%P",  // 2: space-separated parent hashes
		"%an", // 3: author name
		"%ae", // 4: author email
		"%ai", // 5: author ISO date
		"%ar", // 6: relative date
		"%D",  // 7: ref names
		"%s",  // 8: subject
		"%b",  // 9: body
	}, logFieldSep) + logRecordSep

	args := []string{"log", "--topo-order", fmt.Sprintf("--max-count=%d", maxCount)}
	if opts.Skip > 0 {
		args = append(args, fmt.Sprintf("--skip=%d", opts.Skip))
	}

	if opts.AllRefs || opts.Ref == "" || opts.Ref == "--all" {
		if opts.Ref != "" && opts.Ref != "--all" {
			args = append(args, opts.Ref)
		} else {
			args = append(args, "--all")
		}
	} else {
		args = append(args, opts.Ref)
	}

	if strings.TrimSpace(opts.Search) != "" {
		q := strings.TrimSpace(opts.Search)
		args = append(args, "-i", "--grep="+q)
	}
	if strings.TrimSpace(opts.Author) != "" {
		args = append(args, "-i", "--author="+strings.TrimSpace(opts.Author))
	}

	args = append(args, "--format="+format)
	if strings.TrimSpace(opts.FilePath) != "" {
		args = append(args, "--follow", "--", strings.TrimSpace(opts.FilePath))
	}

	out, err := s.runner.RunSilent(repoPath, args...)
	if err != nil {
		return nil, err
	}

	records := strings.Split(out, logRecordSep)
	nodes := make([]CommitNode, 0, len(records))

	for _, rec := range records {
		rec = strings.TrimLeft(rec, "\r\n")
		if strings.TrimSpace(rec) == "" {
			continue
		}
		fields := strings.Split(rec, logFieldSep)
		if len(fields) < 9 {
			continue
		}

		var parents []string
		if pStr := strings.TrimSpace(fields[2]); pStr != "" {
			parents = strings.Fields(pStr)
		}

		body := ""
		if len(fields) >= 10 {
			body = strings.TrimSpace(fields[9])
		}

		node := CommitNode{
			Hash:         strings.TrimSpace(fields[0]),
			ShortHash:    strings.TrimSpace(fields[1]),
			Parents:      parents,
			AuthorName:   fields[3],
			AuthorEmail:  fields[4],
			AuthorDate:   fields[5],
			RelativeDate: fields[6],
			Refs:         parseDecorationRefs(fields[7]),
			Subject:      fields[8],
			Body:         body,
			IsMerge:      len(parents) > 1,
		}
		nodes = append(nodes, node)
	}

	layoutTopologicalGraphLanes(nodes)
	return nodes, nil
}

// parseDecorationRefs 解析 git log %D 中的 HEAD、本地分支、远程分支与 Tag 标签
func parseDecorationRefs(raw string) []CommitRefBadge {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return []CommitRefBadge{}
	}

	parts := strings.Split(raw, ",")
	badges := make([]CommitRefBadge, 0, len(parts))

	for _, part := range parts {
		item := strings.TrimSpace(part)
		if item == "" {
			continue
		}

		if strings.HasPrefix(item, "HEAD -> ") {
			branchName := strings.TrimSpace(strings.TrimPrefix(item, "HEAD -> "))
			badges = append(badges, CommitRefBadge{
				Name:      branchName,
				ShortName: branchName,
				Type:      "branch",
				IsCurrent: true,
			})
			continue
		}
		if item == "HEAD" {
			badges = append(badges, CommitRefBadge{
				Name:      "HEAD",
				ShortName: "HEAD",
				Type:      "head",
				IsCurrent: true,
			})
			continue
		}
		if strings.HasPrefix(item, "tag: ") {
			tagName := strings.TrimSpace(strings.TrimPrefix(item, "tag: "))
			badges = append(badges, CommitRefBadge{
				Name:      tagName,
				ShortName: tagName,
				Type:      "tag",
			})
			continue
		}
		if item == "refs/stash" {
			badges = append(badges, CommitRefBadge{
				Name:      "stash",
				ShortName: "stash",
				Type:      "stash",
			})
			continue
		}
		if strings.HasSuffix(item, "/HEAD") {
			continue
		}

		// 区分远程分支（包含 origin/ 等前缀）与本地分支
		if strings.Contains(item, "/") {
			badges = append(badges, CommitRefBadge{
				Name:      item,
				ShortName: item,
				Type:      "remote",
			})
		} else {
			badges = append(badges, CommitRefBadge{
				Name:      item,
				ShortName: item,
				Type:      "branch",
			})
		}
	}

	return badges
}

type laneSlot struct {
	expectHash string
	colorIndex int
}

// layoutTopologicalGraphLanes 为提交列表计算每一行的轨道列坐标与行间 SVG 贝塞尔连线
func layoutTopologicalGraphLanes(nodes []CommitNode) {
	const paletteSize = 8
	activeLanes := make([]laneSlot, 0, 8)
	nextColor := 0

	allocColor := func() int {
		c := nextColor % paletteSize
		nextColor++
		return c
	}

	findFirstEmptyOrAppend := func(hash string, color int) int {
		for idx, slot := range activeLanes {
			if slot.expectHash == "" {
				activeLanes[idx] = laneSlot{expectHash: hash, colorIndex: color}
				return idx
			}
		}
		activeLanes = append(activeLanes, laneSlot{expectHash: hash, colorIndex: color})
		return len(activeLanes) - 1
	}

	trimTrailingEmpty := func() {
		for len(activeLanes) > 0 && activeLanes[len(activeLanes)-1].expectHash == "" {
			activeLanes = activeLanes[:len(activeLanes)-1]
		}
	}

	for i := range nodes {
		commit := &nodes[i]

		// 1. 查找所有正在等待当前 commit.Hash 的活跃轨道
		matchingLanes := make([]int, 0, 2)
		for idx, slot := range activeLanes {
			if slot.expectHash == commit.Hash {
				matchingLanes = append(matchingLanes, idx)
			}
		}

		var commitLane int
		var commitColor int
		if len(matchingLanes) > 0 {
			commitLane = matchingLanes[0]
			commitColor = activeLanes[commitLane].colorIndex
		} else {
			commitColor = allocColor()
			commitLane = findFirstEmptyOrAppend(commit.Hash, commitColor)
			matchingLanes = []int{commitLane}
		}

		commit.Lane = commitLane
		commit.ColorIndex = commitColor

		// 记录本行开始时的活跃轨道快照（用于绘制直通线与汇聚线）
		prevLanes := make([]laneSlot, len(activeLanes))
		copy(prevLanes, activeLanes)

		// 2. 释放除主汇入轨道以外、同样指向当前 commit 的其他轨道（分支汇合）
		for _, mIdx := range matchingLanes[1:] {
			activeLanes[mIdx] = laneSlot{}
		}

		edges := make([]GraphEdge, 0, len(prevLanes)+len(commit.Parents))

		// 先为所有不等于当前 commit 的既有活跃轨道绘制向下直通线
		for idx, slot := range prevLanes {
			if slot.expectHash == "" {
				continue
			}
			if slot.expectHash == commit.Hash {
				// 额外汇入当前节点的轨道，在上一行已经连到了 commitLane，当前行不再向下延伸
				continue
			}
			edges = append(edges, GraphEdge{
				FromLane:   idx,
				ToLane:     idx,
				ColorIndex: slot.colorIndex,
				EdgeType:   "straight",
			})
		}

		// 3. 处理当前提交的所有父提交（0个=根提交，1个=普通提交，2+个=Merge提交）
		if len(commit.Parents) == 0 {
			activeLanes[commitLane] = laneSlot{}
		} else {
			firstParent := commit.Parents[0]
			// 检查第一父提交是否已经在其他轨道中等待
			existingFirstLane := -1
			for idx, slot := range activeLanes {
				if idx != commitLane && slot.expectHash == firstParent {
					existingFirstLane = idx
					break
				}
			}

			if existingFirstLane >= 0 {
				// 当前轨道并入已有的父提交轨道
				activeLanes[commitLane] = laneSlot{}
				edges = append(edges, GraphEdge{
					FromLane:   commitLane,
					ToLane:     existingFirstLane,
					ColorIndex: commitColor,
					EdgeType:   "merge",
				})
			} else {
				// 当前轨道继续追踪第一父提交
				activeLanes[commitLane] = laneSlot{
					expectHash: firstParent,
					colorIndex: commitColor,
				}
				edges = append(edges, GraphEdge{
					FromLane:   commitLane,
					ToLane:     commitLane,
					ColorIndex: commitColor,
					EdgeType:   "straight",
				})
			}

			// 处理第 2..N 个父提交（Merge 分支来源）
			for _, parentHash := range commit.Parents[1:] {
				existingLane := -1
				for idx, slot := range activeLanes {
					if slot.expectHash == parentHash {
						existingLane = idx
						break
					}
				}
				if existingLane >= 0 {
					edges = append(edges, GraphEdge{
						FromLane:   commitLane,
						ToLane:     existingLane,
						ColorIndex: activeLanes[existingLane].colorIndex,
						EdgeType:   "fork",
					})
				} else {
					pColor := allocColor()
					newLane := findFirstEmptyOrAppend(parentHash, pColor)
					edges = append(edges, GraphEdge{
						FromLane:   commitLane,
						ToLane:     newLane,
						ColorIndex: pColor,
						EdgeType:   "fork",
					})
				}
			}
		}

		trimTrailingEmpty()

		maxLane := commitLane + 1
		if len(prevLanes) > maxLane {
			maxLane = len(prevLanes)
		}
		if len(activeLanes) > maxLane {
			maxLane = len(activeLanes)
		}
		for _, e := range edges {
			if e.FromLane+1 > maxLane {
				maxLane = e.FromLane + 1
			}
			if e.ToLane+1 > maxLane {
				maxLane = e.ToLane + 1
			}
		}

		commit.MaxLanes = maxLane
		commit.Edges = edges
	}
}
