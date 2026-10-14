# screen-solver

Windows x64 优先的桌面截图、OCR 与 AI 搜题工具（Electron + Vue + TypeScript）。

安装包不会携带 `.env`、API Key、Python 解释器或 OCR 模型。首次使用请在“设置”页填写自己的 AI Key；Key 会优先使用当前系统的安全存储加密保存。

## Recommended IDE Setup

- [VSCode](https://code.visualstudio.com/) + [ESLint](https://marketplace.visualstudio.com/items?itemName=dbaeumer.vscode-eslint) + [Prettier](https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode) + [Volar](https://marketplace.visualstudio.com/items?itemName=Vue.volar)

## Project Setup

### Install

```bash
$ npm install
```

Node.js 建议使用 22.12 或更高版本（与 `package.json` 的 `engines` 保持一致）。

### 开发环境配置

复制 `.env.example` 为 `.env`，只在本机填写开发密钥。`.env` 已被 Git 和安装包排除，真实密钥不要提交到仓库。

### 可选：本地 OCR

百度 OCR 不可用时，程序会尝试本地 PaddleOCR，再尝试 EasyOCR。两套依赖应安装在独立的 Python 3.11 虚拟环境中；安装包只包含服务脚本，不会自动下载解释器和模型。PaddleOCR 以 3.x 的 `PaddleOCR.predict` 为主，服务端也兼容旧版 `PaddleOCR.ocr` 的返回结构；请仍以 `python/requirements-paddleocr.txt` 中的 3.x 依赖为准。

```bash
# Windows PowerShell 示例
py -3.11 -m venv .venv-easyocr
.venv-easyocr\Scripts\python -m pip install -r python/requirements-easyocr.txt

py -3.11 -m venv .venv-paddleocr
.venv-paddleocr\Scripts\python -m pip install -r python/requirements-paddleocr.txt
```

如需指定环境，在开发 `.env` 中填写 `EASY_OCR_PYTHON` 或 `PADDLE_OCR_PYTHON`。本地 OCR 不是安装包的硬依赖；缺失时会给出可读错误并继续保留云端 OCR/AI 功能。

### Development

```bash
$ npm run dev
```

### Build

```bash
# For windows
$ npm run build:win

# For macOS
$ npm run build:mac

# For Linux
$ npm run build:linux
```
