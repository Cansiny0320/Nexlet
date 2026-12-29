Nexlet 0.2.54 为 Windows 新增「休眠」系统命令。

- 搜索「休眠」、`Hibernate`、`xiumian` 或 `xm`，选择「休眠」并确认即可。原有「睡眠」命令保持不变。
- 电脑需已启用休眠。Windows 拒绝请求时，Nexlet 会提示检查休眠设置和电源策略。

## English

Nexlet 0.2.54 adds a Hibernate command on Windows.

- Search for Hibernate, select it and confirm. Sleep remains available as a separate command.
- Hibernation must be enabled on your computer. If Windows rejects the request, Nexlet will prompt you to check your hibernation settings and power policy.

## 下载

- Windows x64 安装版为 `Nexlet-0.2.54-Windows-x64-Setup.exe`，便携版为 `Nexlet-0.2.54-Windows-x64.exe`。
- Apple Silicon Mac 使用 `Nexlet-0.2.54-macOS-arm64.dmg`。
- Intel Mac 使用 `Nexlet-0.2.54-macOS-x64.dmg`。
- Linux x64 提供 `Nexlet-0.2.54-Linux-x86_64.AppImage` 和 `Nexlet-0.2.54-Linux-amd64.deb`。
- Linux arm64 提供 `Nexlet-0.2.54-Linux-arm64.AppImage` 和 `Nexlet-0.2.54-Linux-arm64.deb`。
- macOS ZIP、blockmap 和 `latest*.yml` 用于应用内更新。`SHA256SUMS.txt` 提供文件校验值。

手动安装前请完全退出旧版。现有本地数据继续使用原用户目录。云同步默认关闭，需登录后主动选择同步类别。

Windows 尚无代码签名；macOS 使用固定签名身份，但未做 Apple Developer ID 签名与公证。Linux 桌面集成以 X11 为主要验证环境，Wayland 等已知限制见仓库 docs/linux.md。Linux 支持重复截图式手动长图。
