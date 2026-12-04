# 镜海发布服务：DeepSeek 与激活码

## 当前结构

桌宠客户端不保存发布者的 DeepSeek API Key。客户端使用激活码换取设备凭证，再由代理调用 DeepSeek。待办、提醒、记录、固定对白等本地能力不经过代理，额度耗尽或离线时仍可使用。

- 激活码只在创建时显示一次；服务端只保存哈希。
- 每个激活码默认绑定 1 台设备。
- 默认限制为每天 30 次 AI 请求、每月 500,000 Token。
- 设备凭证由 macOS 安全存储加密保存。
- 本地状态、聊天记录、待办和亲密度不会上传到代理；聊天请求只发送当前生成对白所需的有限上下文。

## 本地无费用联调

1. 复制 `server/.env.example` 为 `server/.env.local`。
2. 将 `PROXY_SIGNING_SECRET` 改为至少 24 字符的随机字符串。
3. 保持 `DEEPSEEK_MOCK=1`。
4. 创建一个激活码：

   ```sh
   npm run activation:create -- "测试设备"
   ```

5. 在一个终端启动代理：

   ```sh
   npm run proxy:dev
   ```

6. 在另一个终端启动桌宠：

   ```sh
   npm start
   ```

7. 打开“设置 → 发布服务与 API 用量”，输入刚生成的激活码。

默认的 `release-config.json` 使用本机代理，但 `requireActivation` 为 `false`，因此当前自用开发版本不会被锁住。

## 接入真实 DeepSeek

不要把 API Key 发到聊天、写进 `release-config.json`、前端源码或打包后的应用。

只在代理机器的环境变量或 `server/.env.local` 中填写：

```dotenv
DEEPSEEK_API_KEY=你的密钥
DEEPSEEK_MOCK=0
```

重启代理后即可使用真实流式回复。设置页可以查看今日请求和本月 Token 用量。

## 给朋友发布前

1. 把代理部署到支持 HTTPS 的服务器，并设置足够随机的 `PROXY_SIGNING_SECRET`。
2. 将 `release-config.json` 的 `proxyUrl` 改为该 HTTPS 地址。
3. 将 `requireActivation` 改为 `true`。
4. 将 `allowDirectProviderSettings` 改为 `false`，发布版不再显示自行填写 API Key 的入口。
5. 为每位朋友创建独立激活码，以便单独限额和撤销。

当前代理是最小可运行版本。公开发布前仍需要补充 HTTPS 托管、管理员撤销/重置设备命令、日志轮转和服务端持久化备份。
