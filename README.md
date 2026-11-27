# KatCPT

一个用 assistant-ui 官方组件搭的聊天界面。模型是本地假的，不连任何服务。

## 运行

```bash
npm install
npm run dev
```

其他命令：`npm run build` 构建，`npm run preview` 预览构建结果，`npm run lint` 检查。

## 目录

```
src/
  app/            自己写的代码
    App.tsx       页面组装：侧边栏 + Thread
    runtime.ts    假模型 + 附件适配器
  components/
    assistant-ui/ 官方 registry 组件
    ui/           官方 shadcn 基础组件
    icons/        官方图标
  hooks/          官方 hooks
  lib/utils.ts    cn 工具
  index.css       主题与样式
  main.tsx        入口
```

## 规则

`components/`、`hooks/`、`lib/utils.ts` 里的文件由 registry 生成，不要手改。
它们的路径写在 `components.json` 里，装组件的命令会往这些位置写文件：

```bash
npx shadcn@latest add "@assistant-ui/thread"
```

要改外观或行为，改 `src/app/` 里的东西，或者在 `src/index.css` 里调主题变量。
