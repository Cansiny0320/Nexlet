Nexlet 0.2.51 优化了启动器、剪贴板和文件搜索的键盘操作，加快了长文本预览和大型 JSON 的显示。

## 改进与修复

- 启动器的网格和列表更容易看清当前选项，使用方向键、中文输入法和快捷键时，焦点更稳定。
- 剪贴板历史滚动和长文本展开更流畅，批量收藏、清理和补建搜索缓存更快。加载失败时可直接重试。
- 文件搜索减少了连续切换选项时的重复读取。在 macOS 上，双击应用或按 Enter 可直接打开，右键菜单仍可显示包内容。
- JSON 工具会在粘贴后自动解析。对比出错时会指出哪一侧有误，并将光标移到错误位置。
- JSON 树展开后超过 256 行时，只渲染可视区域附近的内容。需要跨屏选择文本时，可切换到代码视图。点击复制按钮仍可复制完整结果。较小的文档仍完整显示。

## English

Nexlet 0.2.51 improves keyboard navigation and focus in the launcher, speeds up clipboard previews and bulk actions, and reduces repeated file reads. On macOS, press Enter or double-click an app to open it. Right-click and choose **Show package contents** to browse its files.

The JSON tool parses pasted content automatically and points to syntax errors on either side of a comparison. Trees with more than 256 expanded rows render only the area around the viewport. Switch to code view for longer selections or use the copy button for the entire result. Smaller trees still render in full.

## 下载

- Windows x64 安装版为 `Nexlet-0.2.51-Windows-x64-Setup.exe`，便携版为 `Nexlet-0.2.51-Windows-x64.exe`。
- Apple Silicon Mac 使用 `Nexlet-0.2.51-macOS-arm64.dmg`。
- Intel Mac 使用 `Nexlet-0.2.51-macOS-x64.dmg`。
- Linux x64 提供 `Nexlet-0.2.51-Linux-x86_64.AppImage` 和 `Nexlet-0.2.51-Linux-amd64.deb`。
- Linux arm64 提供 `Nexlet-0.2.51-Linux-arm64.AppImage` 和 `Nexlet-0.2.51-Linux-arm64.deb`。
- macOS ZIP、blockmap 和 `latest*.yml` 用于应用内更新。`SHA256SUMS.txt` 提供文件校验值。

手动安装前请完全退出旧版。现有本地数据继续使用原用户目录。云同步默认关闭，需登录后主动选择同步类别。

Windows 尚无代码签名；macOS 使用固定签名身份，但未做 Apple Developer ID 签名与公证。Linux 桌面集成以 X11 为主要验证环境，Wayland 等已知限制见仓库 docs/linux.md。Linux 支持重复截图式手动长图。
