# Acorn 8.18.0

取自 npm 的 `acorn@8.18.0`，保留原包的 `dist/acorn.mjs` 和 MIT 许可证。
安装后的 workflow 目录可直接离线运行，无需在使用方项目中安装解析器。

更新时使用 `npm pack acorn@8.18.0 --ignore-scripts`（替换为目标版本），
核对包的完整性后提取这两个文件，并运行 `npm run test:protocol` 与 `npm run test:package`。
