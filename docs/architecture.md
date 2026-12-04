# 架构与模块接入

## 目录职责

```text
src/
  main.ts                WebView / Web 共用入口
  app/                   工作台组合层：页面注册、导航、外壳与全局交互
  features/
    workbench/           工作台首页和快捷入口
    components/          组件库目录、交互示例和专用示例数据
    legacy-home/         原版 Dashboard 对照页、配套侧栏和独立演示数据
    settings/            设置视图
  desktop/               Tauri 前端桥接和原生窗口控件
  ui/                    与应用无关的 Vue 组件、图标、类型和主题
  lib.ts                 zhijian-ui 打包入口
src-tauri/               Rust、原生窗口配置、能力白名单和打包
public/licenses/         随 Web、桌面和组件产物分发的字体授权
scripts/                 可复现的维护工具（不进入运行时）
tests/                   公共组件和消费端回归测试
docs/                    维护与设计文档
```

依赖方向：`app → features / desktop / ui`，`features → ui`。`ui` 不依赖应用、场景示例或 Tauri。桌面 API 不在浏览器环境调用。页面切换暂由应用状态管理，不假装支持深链接、历史栈或持久化；实际出现需要时，再引入路由或存储方案。

## 接入一个模块

1. 在 `src/features/<id>/` 放页面、模块专用状态和测试。只有真正跨模块复用的展示组件才放进 `src/ui`。
2. 在 `src/app/pages.ts` 的 `workspacePages` 注册稳定 ID、名称、图标和描述，并在 `src/app/App.vue` 接入实际视图。需要一级入口时加入 `railItems`，需要首页快捷入口时加入 `homeDestinations`。原版首页使用自己的演示侧栏，组件库从 `src/features/components/catalog.ts` 生成分类目录，不重复列出页面入口。工具接入后再增加对应入口，不注册尚未实现的空页面。
3. 如果接入外部数据，先在模块内定义类型、错误语义及加载／空／错误状态。把传输或原生调用放在明确的适配器，视图不应判断平台、处理令牌或直接操作磁盘。
4. 测试成功、无数据、失败和切换页面等关键路径；加入持久化时，补充数据归属、存储位置、清理／迁移方式。

## 数据与权限边界

- 当前只持有会话内的视图状态和组件示例。组件库和「原版首页」的样例不是用户数据，也不是未来业务模型。离开原版页时会重置其演示状态。
- 页面资源随程序打包；现有 CSP 和 capability 只覆盖本地资源及最少的窗口控制。视觉透明与鼠标穿透无关。
- 接入第三方服务时，不在源码、Vite 暴露的前端环境变量或日志中放令牌。原生凭证存储、外部域名和新增指令各自评审；Rust 侧校验来自 WebView 的输入。不要给已有窗口批量开放 shell、文件系统或远程 WebView 权限。
