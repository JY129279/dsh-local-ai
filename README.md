# dsh-local-ai · 本地 AI（DSH 插件）

给 **DeepSeek Harness (DSH)** 用的本地大模型部署 / 启动 / 调试面板，同时把本地模型接成 DSH 的模型提供者（`local-ai`）。

当前版本 **0.1.2**，适配 DSH **0.4.0-rc.2**（`engines.dsh: ^0.4.0-rc.2`），已按该版本核对 `configEditor`、HMR 与 `@deepseek-ai/dsh-llm-pi-ai/provider` 配置行。

- 侧边栏入口 **「本地 AI」**（和 插件 / 插件市场 / 插件工作台 同一排）。
- 一键 **加载 / 卸载** 本地 GGUF 模型（llama.cpp）。
- 自动探测三类显卡后端：**NVIDIA（CUDA）**、**Intel Arc（SYCL / Vulkan）**、**AMD（HIP / Vulkan）**；按目录里存在的 `ggml-*.dll` 识别 `llama-server.exe`。
- 可调 **上下文大小**（512–262144）、输出上限、`-ngl` 层数、KV 量化；改动后自动重启已加载模型。
- 多模态：模型同目录（或 `mmproj/` 子目录）有 `mmproj*.gguf` 时自动带上 `--mmproj`，并在 DSH 模型元数据里声明 `input: [text, image]`。
- 内置 **OpenAI 兼容路由** `http://127.0.0.1:8099/v1`：DSH 请求哪个模型就自动切换加载哪个（可关），所以加载后的模型和其他 API 模型一样可用工具调用、技能、图片和其他插件。
- 运行日志、后端设备、功耗上限（NVIDIA `nvidia-smi -pl`；Intel/AMD 走驱动面板，本插件不跑压力测试）。

## 安装

1. DSH → **插件** → **添加插件** → 选择本目录（或把打包好的 `.tgz` 拖进去），启用 `dsh-local-ai`。
2. 重载/新开会话后，左侧会出现 **本地 AI** 图标。
3. 在插件配置（`cordis.patch.yml` 的 `local-ai` 行）里按需修改 `modelDirs` / `backendDirs` / `runtimeDllDir`；其余都在页面里改。

## 目录与配置

插件第一次运行会在 `~/.dsh/plugin-data/dsh-local-ai/` 写 `settings.json`（页面保存的设置）和 `llama-server.log`（运行时日志）。

| 配置项 | 说明 |
|---|---|
| `modelDirs` | 模型目录列表（递归 2 层找 `.gguf`，跳过 `mmproj*.gguf`） |
| `backendDirs` | llama.cpp 构建目录列表；目录里要有 `llama-server.exe` 及 `ggml-*.dll` |
| `runtimeDllDir` | SYCL 后端额外 DLL 目录（可选，如 oneAPI / IPEX 运行时） |
| `routerPort` | 本地 OpenAI 路由端口，默认 8099 |

页面设置（存 `settings.json`）：后端选择、上下文、最大输出、GPU 层数、功耗上限、温度阈值、请求自动加载、模型目录等。

## 模型与多模态

- 模型 id 由文件名生成：`Qwen3-VL-8B-Instruct-Q4_K_M.gguf` → `qwen3-vl-8b-instruct-q4-k-m`。
- 视觉投影自动配对：同目录、同目录下 `mmproj/`、上级目录的 `mmproj/` 里找 `mmproj*.gguf`，按文件名词元重合度选最匹配的。
- DSH 里使用：模型选择器选 **本地 AI（llama.cpp） → 对应模型**；第一次请求会等待模型加载。

## 安全与散热

- 插件不运行 `llama-bench` 之类的压力测试；批大小固定为较保守的 `-b 1024 -ub 256`。
- NVIDIA：在页面填「功耗上限 W」，插件调用 `nvidia-smi -pl N`（需要管理员权限；失败会显示原因），并每 8 秒读温度，超过阈值自动卸载模型。
- Intel / AMD：没有通用的免安装命令行限功耗工具，请在显卡驱动面板（如 Intel Graphics Software / Adrenalin）里手动限功耗；插件只提供显存/上下文级别的保守默认值。
- 插件卸载或 DSH 退出会杀掉自己拉起的 `llama-server`。

## 开发

```powershell
node --check index.js    # 语法检查
node --check client.js
```

目录：`index.js`（Host：扫描/进程/路由/DSH provider 同步）、`client.js`（浏览器端页面，`window.__ModuleLoader__` 工厂格式）、`cordis.patch.yml`（插入 `local-ai` 行与 `local-ai-provider` 行）、`locale/`、`icon.svg`。

MIT License.

## 加载取消与回退（0.1.1）

- 同时对同一模型的多个请求（例如 DSH 自动重试）会合并到**同一个加载过程**，不会重复启动 `llama-server`。
- 请求在加载期间被客户端中止（用户停止对话）且没有其他等待者时，会**终止 `llama-server` 并取消加载**，日志出现 `[cancel] …`，之后 60 秒内该模型不自动加载（手动加载按钮不受限）。
- 加载失败时自动回退重试：先用用户设置的 KV 类型，失败则换 `q8_0`，再失败则降到 20 层 GPU + `--no-mmproj-offload`。
- 面板在加载中的模型卡片上显示「取消加载」按钮；进度条显示已等待秒数。
- 已知：`kvType=q4_0` 在这台 A770 的 SYCL 构建上对 35B 偶发 `ggml_sycl_op_mul_mat` 崩溃；默认 `q8_0` 更稳（35B / 16384 ctx 可正常加载）。

## 自动化适配与自检（0.1.1）

新加入的模型不能保证“放进来就能用”，插件把这一步做成可检查的流程：

- **扫描时读取 GGUF 元数据**（`lib/gguf.js`）：架构 `general.architecture`、是否带 `tokenizer.chat_template`、训练上下文长度；`lib/adapt.js` 据此选择 DSH 的兼容模式（Qwen 系 → `qwen-chat-template`，DeepSeek → `deepseek`，其余 → `openai`），并把训练上下文作为模型 `contextWindow` 的上限。
- **自检 `POST /api/local-ai/verify`**（面板模型卡片上的「自检」按钮）：依次加载模型 → 短对话（正文非空）→ 工具调用（是否返回 `tool_calls`）→ 带图请求（有 mmproj 时，检查图像可读）。结果写入 `validations.json` 并显示在模型卡片上：
  - `已验证`（全部通过）
  - `已验证 · 有警告`（对话可用，但工具或视觉自检未过）
  - `不可用（未通过自检）`（加载或对话失败）——自动加载会拒绝该模型，DSH 模型列表同步时也会排除它。
- **自动自检**：首次加载（手动或 DSH 自动加载）成功后会自动跑一次自检并回写 DSH 的 provider 模型列表。
- **命令行适配检查**：`node tools/adapt-model.mjs <model.gguf> [--mmproj]` 打印元数据、推导出的兼容配置和不适配警告（缺对话模板、未知架构、读不到元数据等）。
- 已知不支持：没有对话模板的基座模型（base）、llama.cpp 不支持的架构/量化、显存放不下的模型组合会在自检里标为失败或警告。
