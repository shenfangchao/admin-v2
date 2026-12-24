// 声网包顶层的发布者构造器会一并授权视频与数据流，语聊房只使用底层音频权限。
declare module 'agora-token/src/AccessToken2.js' {
  export class ServiceRtc {
    static kPrivilegeJoinChannel: number
    static kPrivilegePublishAudioStream: number
    constructor(channel: string, account: string)
    add_privilege(privilege: number, seconds: number): void
  }
  export class AccessToken2 {
    constructor(appId: string, certificate: string, issued: number, seconds: number)
    add_service(service: ServiceRtc): void
    build(): string
  }
}
