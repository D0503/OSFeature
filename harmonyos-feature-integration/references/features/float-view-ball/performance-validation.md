# 性能与验证

运行通用 inspect-project、check-compatibility、verify-integration，feature 使用 float-view-ball。auto 在发现 bind 时选择 binding，否则保留检测到的独立路线。verify-development 的独立场景使用 float-view 或 floating-ball，绑定场景使用 binding，一轮覆盖两端与系统切换。

静态 warn 逐项附文件证据复核；扫描仅解析直接调用和字面量，动态参数、跨模块控制器、HAR宿主、控制流和授权不能由关键字证明。目标参数对象里的 titleColor/contentColor/textUpdateAnimationType 计入 API 26；候选同名字段需核对用途。

运行日志/交互树观察项使用 runtime.observations：window-started、content-updated（STATIC 可记录不可更新的预期与证据）、window-stopped、fallback-preserved、device-support-confirmed。绑定另需 view-to-ball、ball-to-view、pair-stopped。每项包含 note 和本轮 runtime.evidence 的 id/sha256。visual 需引用显示态与关闭/切换态至少两张不同截图。窗球模拟器可用性由 device-support-confirmed 记录对应工具/系统版本及实测，未确认不通过。

使用工具资产时，额外验证 startParams/updateParams 原样传入、可选回调组合、有 want 才点击恢复、无 want 的绑定切换、球控制器未创建时拒绝操作且不误报成功，以及监听注册失败的退订、启动／停止失败后的引用保留和 STOPPED 清理。Node 模拟测试不等于 HarmonyOS 编译或设备验收。

检查高频更新合并、PixelMap释放、重复启动与监听数量、长时间后台展示、旋转和窗口限制变化。未执行的设备、权限、交互和视觉验证保留 not_run/inconclusive；构建与模拟输入不能证明实际窗口效果。compatible 低于路线门槛时，低版本回退表现须实测并以 `fallback` 判定补录（见[回退路径的实测验证](fallback.md#回退路径的实测验证)）。

更新与替换验收：

- 同一条目数据变化时，窗与球取自同一份最新数据；球不因数据事件意外推进轮换，控制器不重复创建。
- 当前条目删除、下一条删除、列表重排和列表清空时无越界或空参数更新；空列表不继续轮换。
- 窗往返切换模板时，系统尺寸与页面布局一致，页面顶部预留随形态在 32vp／4vp 间同步；接口失败不提交新布局，显示区域和条目数量变化后尺寸仍符合当前模板限制。
- 原工程已有断点或屏幕尺寸机制时，屏幕尺寸变化（折叠屏展开/折叠、旋转、分屏）下窗尺寸经该机制重算并更新，仍满足当前模板限制，窗页面未重复订阅；原工程没有该机制时窗保持创建尺寸，未新增监听。
- 模板切换、恢复主窗口和普通数据更新不会隐式重建；仅明确的替换请求触发旧组双端停止、释放、新组创建与启动。
- 双端 STOPPED 不同顺序、停止失败、重复替换请求、用户关闭及旧数据请求晚到时，不重复创建、不误重开、不让旧数据覆盖新实例。
- 连续切换布局或重新开启后，轮换任务和数据／显示事件订阅数量不增长；可选 unbind 不成为常规停止释放的前置步骤。

- 常规态左右 padding 默认各 8vp，内容与操作区不重复叠加留白。
- mini 态左右 padding 分别等于当前 avoidArea 左右宽度换算为 vp 后再加 6vp；首次展示、模板往返切换及窗口尺寸变化后，摘要与展开按钮均处于可交互区域，父子容器不重复叠加避让。
- mini 态内容行不使用固定行高贴顶：内容行高度由内容自适应、垂直位置交给根容器 `justifyContent(FlexAlign.Center)` 居中（请求高度可能被系统按模板约束压低）；截图验收时摘要与横条上下留白应基本对称，无内容沉底或底部裁剪。

数据传递与主窗口恢复验收：

- 按工程所选状态方案验收：V2 业务入口与窗页面共享同一模型，初始内容可见，更新 Trace 字段后页面刷新；不能分别创建模型实例。
- V1 LocalStorage 初始 content 在窗页面可见；更新同一实例后内容刷新，独立和绑定路线均验证；不以 AppStorage 同名键代替此验证。
- Home 返回桌面后点击 STARTED 闪控窗，携参数恢复主窗口，onNewWant 收到标识且仅导航一次；主窗口已在前台时同样验证。PAUSED／多任务场景单独记录系统限制和错误码。
- 恢复失败保留窗口及业务数据、提示失败并允许重试，日志保留原错误码。恢复成功但导航失败单独记录，不误报详情已打开；页面未就绪时请求不丢失，就绪后消费。
- 实际工程编译检查 Record 字符串键／索引赋值、Entry 共享存储及状态装饰器；Node 模拟测试不替代 ArkTS 编译。
