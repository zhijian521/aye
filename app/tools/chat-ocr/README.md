# 聊天窗口 OCR 工作进程

Windows x64，基于 RapidAI/RapidOcrNcnn 1.2.0 的 Project_RapidOcrNcnn-1.2.0 发布源码包，沿用其中的 ncnn Vulkan、OpenCV 4.6 静态库及 PP-OCRv3 模型。识别参数和边框换算统一在 worker.cpp。进程只通过标准输入输出接收图像宽高、调用方指定的 1～6 倍倍率和 BGRA 像素（OCR2 协议），返回 UTF-8 文字和坐标。

在 x64 MSVC 开发环境中配置 Vulkan SDK，将源码包完整解开后执行：

```powershell
cmake -S app/tools/chat-ocr -B .dev/output/chat-worker -G Ninja -DCMAKE_BUILD_TYPE=Release -DRAPID_SOURCE=C:/path/to/Project_RapidOcrNcnn-1.2.0
cmake --build .dev/output/chat-worker --parallel 4
```

将 chat-ocr.exe、源码包 models 中的 .bin 和 .param、Visual C++ x64 OpenMP 可再分发目录中的 vcomp140.dll 放入 app/src-tauri/models/chat-ncnn。词典复用上一级 models/ppocr_keys_v1.txt。归属与许可证随资源提供。

已有 `mh-toolbox-rs` 工作目录时，可在 Aye 仓库根目录直接准备原项目的工作进程、模型和许可文件。

```powershell
./app/tools/chat-ocr/stage.ps1 -SourceDirectory '../mh-toolbox-rs/src-tauri/models/chat-ncnn'
```

从源码构建时，将按上述步骤准备的文件及第三方 `NOTICES.txt` 放在一个目录，也可用同一脚本暂存。暂存目录由 Git 忽略。先暂存再执行桌面构建，安装包会包含资源。Windows 安装包打包前会检查必需资源，也可以提前运行 `node app/tools/chat-ocr/check-resources.mjs`。Aye 运行时从自身资源目录启动工作进程。
