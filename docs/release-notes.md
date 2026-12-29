Nexlet 0.2.53 修复了 macOS 上 Dock 图标意外显示的问题，并包含 0.2.52 的剪贴板修复。

- macOS 版从启动时就隐藏 Dock 图标。仍可通过菜单栏图标或全局快捷键打开 Nexlet。
- 离开剪贴板后，如果复制了符合当前搜索和分类条件的新内容，再次打开时列表会回到顶部并选中最新记录。没有新的匹配记录时，剪贴板会保留上次的选择。

## English

Nexlet 0.2.53 fixes an unexpected Dock icon on macOS and includes the clipboard fix from 0.2.52.

- Nexlet now starts without a Dock icon on macOS. Use the menu bar icon or your global shortcut to open it.
- If you copy something that matches your current search and category while the clipboard panel is closed, reopening it scrolls to the top and selects the latest entry. If there are no new matches, your previous selection is preserved.

## 下载

- Windows x64 安装版为 `Nexlet-0.2.53-Windows-x64-Setup.exe`，便携版为 `Nexlet-0.2.53-Windows-x64.exe`。
- Apple Silicon Mac 使用 `Nexlet-0.2.53-macOS-arm64.dmg`。
- Intel Mac 使用 `Nexlet-0.2.53-macOS-x64.dmg`。
- Linux x64 提供 `Nexlet-0.2.53-Linux-x86_64.AppImage` 和 `Nexlet-0.2.53-Linux-amd64.deb`。
- Linux arm64 提供 `Nexlet-0.2.53-Linux-arm64.AppImage` 和 `Nexlet-0.2.53-Linux-arm64.deb`。
- macOS ZIP、blockmap 和 `latest*.yml` 用于应用内更新。`SHA256SUMS.txt` 提供文件校验值。

手动安装前请完全退出旧版。现有本地数据继续使用原用户目录。云同步默认关闭，需登录后主动选择同步类别。

Windows 尚无代码签名；macOS 使用固定签名身份，但未做 Apple Developer ID 签名与公证。Linux 桌面集成以 X11 为主要验证环境，Wayland 等已知限制见仓库 docs/linux.md。Linux 支持重复截图式手动长图。
