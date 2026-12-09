# 求知玉

求知玉是一款 Windows 单文件编程学习软件。左栏展示当前课程和课内问答，中间编辑代码，右栏查看网页效果、程序输出和报错。点击「运行」时，求知玉识别代码语言并调用本机工具。点右上角齿轮进入「应用设置 → 外观」，可以切换白色和黑色主题。

## Windows 开发启动

需要安装 Node.js（建议当前 LTS）和 npm。首次在项目根目录执行：

```powershell
npm install --ignore-scripts
npm run setup
npm run build
npm start
```

日后可用 `scripts/start.ps1` 启动。遇到依赖或构建问题时运行 `npm run doctor`，并查看[运行说明](docs/运行说明.md)。这里是源码开发启动流程，不代表已有可分发安装包。

## 当前定位

这是个人学习工具。编译器、解释器和练习文件都在本机。要使用左栏的老师，在「应用设置 → AI 老师」中填写自己的 DeepSeek API 密钥。API 消耗从你的 DeepSeek 账号余额扣除。可以在 [DeepSeek 开放平台](https://platform.deepseek.com/) 创建密钥。

开始课程或发送问题时会调用 API。选择「问这行」或「问老师」会准备对应代码或运行结果，你可以查看附件后发送。代码修改和运行由你操作。

第三方插件来源为 Open VSX Registry；不应将其描述为 Microsoft Visual Studio Marketplace。发布前请阅读[公开发布注意事项](docs/公开发布注意事项.md)。

每次练习对应一个源文件。可练习 C、C++、Python、Java、JavaScript，或用单个 HTML 文件搭配内嵌样式和脚本。通过「学习练习」按语言创建和恢复练习。框架和多文件项目超出工作台的支持范围。 [练习分类与续学](docs/语言分类与练习续学.md)
