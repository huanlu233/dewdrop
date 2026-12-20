# Rust

`windows/` 是 Windows 便携版的 NSH 启动程序，负责应用 ID、图标、资源路径和 EXE 目录定位。旧数据迁移和读写逻辑位于 `../typescript/shared/appStorage.ts`。使用 `../typescript/package-windows.ps1` 生成完整的 Windows 发布包。
