//go:build !windows

package main

import "os/exec"

func configureCmdPlatform(cmd *exec.Cmd) {
	// Unix/macOS 下无需隐藏控制台窗口
}
