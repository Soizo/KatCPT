# KatCPT

一个用 assistant-ui 官方组件搭的聊天界面。模型是本地假的，不连任何服务。

## 运行

```bash
npm install
npm run dev
```

其他命令：`npm run build` 构建，`npm run preview` 预览构建结果，`npm run lint` 检查，`npm run format` 格式化。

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

## 代码风格

只对我们自己写的文件生效，registry 生成的文件在 `.prettierignore` 里排除，保持官方原样。

双引号，加分号，两空格缩进，尾逗号，一行最多 80 字。组件文件用大写开头（`App.tsx`），
其他文件用小写（`runtime.ts`）。

代码里一律英文：注释、报错信息、变量和函数命名都是英文。注释一句话讲清楚"为什么"，
不重复代码本身。第一版界面文案也保持英文。

改完跑一次 `npm run format`，格式就统一了。
