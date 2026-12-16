统一外壳来自 D:/程序/小工具/安卓通用UI浏览，基线 547d0e34c23941e52213ca6889e07dfe81ba28d5。正式界面通过应用插槽从 Android assets/web/index.html 原样引入，弹窗组件由手机与开发页共用。

文件选择器的公共源是上述模板根目录的 `android-file-picker.js` 和 `android-file-picker.css`。本目录使用相同副本。`demo-documents.js` 提供即声专用的虚拟文件和音频存储。新项目接入示例见模板 README 的「模拟安卓文件选择器」。
