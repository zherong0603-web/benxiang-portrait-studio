# 本相 V2 受邀试用代码导读

本目录供豆包和其他阅读者分析源码。包含本相 V2 的访客页面、管理后台、邀请码相关接口和测试源码。它保留原目录结构，作为阅读快照存放，独立于仓库根目录可运行的公开工程。图片、生产配置、内部摄影配方及对应编译模块均不在快照内。

## 先读两条操作路径

| 谁在用 | 怎么走 | 源码起点 |
| --- | --- | --- |
| 管理员 | 输入账号密码 → 发邀请码 → 查看领取和次数 → 改额度或停用 | [后台页面](app/experience-v2/admin/page.tsx) · [发码与账号管理](app/api/invite-pilot/admin/route.ts) · [管理员会话](lib/portrait-v2/invite-admin-session.ts) |
| 受邀朋友 | 看样片 → 邀请码注册 → 挑风格上传 → 生成 → 查看与下载 | [注册页面](app/experience-v2/invite/page.tsx) · [访客认证](app/api/invite-pilot/auth/route.ts) · [创作界面](components/portrait-v2/experience.tsx) · [作品库](app/experience-v2/works/page.tsx) |

[邀请码和账号流程](lib/portrait-v2/invite-pilot.ts)用于理解邀请状态和额度关系。[分享地址规则](lib/portrait-v2/invite-sharing.ts)用于理解为什么本机测试码不应发给朋友。[数据表](drizzle/0004_invite_pilot.sql)用于理解邀请码、领取账号和用量之间的关系。生成与私密下载的公共工程入口见[仓库首页](../../README.md)。

## 受邀朋友怎样反馈

[成片反馈](app/api/invite-pilot/feedback/route.ts)只接受已登录试用账号自己的成片。[评价记录](lib/portrait-v2/invite-feedback.ts)每张只记一次，独立于照片审核和额度。[后台汇总](lib/portrait-v2/invite-admin.ts)按账号和风格统计，近七天只看仍在库的成片。未评价不代表满意。这里提供代码供阅读，线上状态另行验证。

## 可以发给豆包的问题

> 请先读本页和表中链接，用运营能听懂的话解释。1. 我从哪里发码、查用量、加次数？2. 朋友怎么注册并完成照片下载，哪个步骤最容易卡？3. 按当前源码和已有验证，优先改哪一件事？每条判断给对应文件链接。源码能说明流程如何实现，正式站和微信真机状态需要实测证据。

## 试用前的照片保护

登录后可直接选六款风格。切换男女款时会清除隐藏的选择。上传前先确认有可用次数，保存时由[上传接口](app/api/studio/route.ts)复核账号和额度。同一个浏览器切换账号后，旧页不能把上一位访客的照片存到新账号。
