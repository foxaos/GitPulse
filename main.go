package main

import (
	"embed"
	"log"
	"runtime"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	gitService := NewGitService()

	app := application.New(application.Options{
		Name:        "GitPulse",
		Description: "GitPulse - 基于 Wails v3.1 的多仓库全图形化 Git 客户端管理工具",
		Services: []application.Service{
			application.NewService(gitService),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})

	gitService.setApp(app)

	// 仅在 macOS 系统顶栏注册基础应用与编辑菜单（保障 macOS WebView 剪贴板快捷键），Windows/Linux 不显示窗口顶部原生菜单栏
	if runtime.GOOS == "darwin" {
		menu := app.Menu.New()
		menu.AddRole(application.AppMenu)
		menu.AddRole(application.EditMenu)
		app.Menu.Set(menu)
	}

	mainWindow := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:               "main",
		Title:              "GitPulse — 多仓库全图形界面 Git 客户端",
		Width:              1280,
		Height:             800,
		MinWidth:           800,
		MinHeight:          600,
		BackgroundColour:   application.NewRGB(13, 17, 23),
		URL:                "/",
		UseApplicationMenu: runtime.GOOS == "darwin",
		Windows: application.WindowsWindow{
			DisableMenu: true,
		},
		EnableFileDrop: true,
	})

	// 支持用户直接把文件夹从桌面/资源管理器拖入窗口快速导入仓库
	mainWindow.OnWindowEvent(events.Common.WindowFilesDropped, func(event *application.WindowEvent) {
		dropped := event.Context().DroppedFiles()
		if len(dropped) == 0 {
			return
		}
		if imported, err := gitService.HandleDroppedPaths(dropped); err == nil && len(imported) > 0 {
			app.Event.Emit("git:repos-dropped", imported)
		}
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
