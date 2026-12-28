# Yofie 1.0 语聊房审核准备建议

这是验收草案。线上审核账号、真实音频传输均需实测后再写入提交说明。

## 空列表验证

没有房主开播时显示空状态，下拉可刷新。检查日语和英语提示。

## 两个账号验证真实通话

1. 准备两个能稳定登录、已完成引导且能创建房间的测试账号。不在仓库保存密码。提交前清理上一次验收残留的房间与麦位。
2. 设备 A 进入 Live rooms，点击加号，填写房间名并创建。设备 B 使用另一账号从列表进入该房间。
3. A 开麦，B 验证能听到 A。B 申请上麦，A 批准，B 开麦后 A 反向验证收音。B 静音、下麦后确认停止发声。
4. A 或 B 缩小、恢复房间，检查不会重复入房。B 退出，A 结束，检查双方列表和麦位释放。
5. 再测异常断线、切换网络、拒绝麦克风权限、来电中断和重连。确认真实房间不会使用示例音频替代连接失败。
6. 用双设备真实录屏补充审核说明，录屏不替代可用的服务端和可操作功能。

## 提交核对

- 主账号填入 App Review Information 登录区，第二个账号和双设备步骤放在 Notes。审核期间账号不得过期，服务必须可从外网访问。
- 不按审核身份、IP 或审核日期切换产品行为。若因法律或安全原因无法提供账号而希望改用内置演示模式，先取得苹果批准。

参考 [App Review Guidelines 2.1、2.3.1](https://developer.apple.com/app-store/review/guidelines/) 和 [App Store Connect 审核登录信息](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information/)。
