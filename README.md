# Arena SRVPro

本项目是供 `windbot-arena` 使用的专用 SRVPro。它保留密码房、排行和 Arena 管理接口，不兼容原版 SRVPro 的完整配置、附加模块或部署方式。

## 功能

- 玩家输入相同的非空密码进入同一房间，不进行随机匹配。
- `S#...`、`M#...`、`T#...` 分别创建 Single、Match、Tag 房间。
- `D#` 用于[分歧测试](#分歧测试)，为同一组的两场单局指定相同种子，记录双方操作和录像。
- 按玩家名称统计胜负和胜率，分歧测试不计入累计排行。
- 通过管理接口查询活动房间、房间计数、胜率排行、关闭房间或重启服务。
- 返回稳定的 `serverInstanceId`，供 Arena 检测任务期间的服务重启。

## 运行与部署

需要 Node.js 18 或更高版本，以及 `server` 分支的 YGOPro，放在 `ygopro/` 下。

安装依赖并直接运行：

```sh
npm ci --omit=dev
npm start
```

生产环境应使用进程管理器自动拉起服务，否则重启接口会使服务退出后不再启动。仓库提供的 `Dockerfile` 和 `pm2.json` 已包含该配置；Docker 镜像目前面向 x86_64 Linux。

默认端口：

- `7911/tcp`：YGOPro 客户端和 WindBot。
- `7922/tcp`：Arena HTTP 管理接口。

管理端口包含关房和重启能力，应只允许 Arena 主机或内网访问。

### Windows 手动部署

1. 安装 Node.js 18 或更高版本，然后安装生产依赖和 PM2：

   ```powershell
   npm.cmd ci --omit=dev
   npm.cmd install --global pm2
   ```

2. 从 [YGOPro `server-latest` 发布页](https://github.com/mycard/ygopro/releases/tag/server-latest) 获取 Windows x64 的 `ygopro.exe`，并准备卡片数据库、禁限卡表和脚本。目录结构如下：

   ```text
   arena-srvpro/
   ├─ config/
   │  ├─ config.json
   │  └─ admin_user.json
   ├─ pm2.logs/
   ├─ ygopro/
   │  ├─ ygopro.exe
   │  ├─ cards.cdb
   │  ├─ lflist.conf
   │  └─ script/
   ├─ index.js
   └─ package.json
   ```

   `ygopro.exe`、`cards.cdb` 和 `script/` 应来自兼容版本。可将 `gframe/config.h` 复制到 `ygopro/gframe/config.h`，让 SRVPro 读取其中的 `PRO_VERSION`；否则需要在 `config/config.json` 中手动设置对应的 `version`。

3. 创建管理账号和日志目录，然后通过仓库提供的 PM2 配置启动服务：

   ```powershell
   New-Item -ItemType Directory -Force pm2.logs
   pm2 start pm2.json
   pm2 logs arena-srvpro
   ```

   PM2 在 Windows 下不会仅因执行 `pm2 start` 就随系统开机启动，长期部署时还需单独配置开机启动。

4. 在 Windows 防火墙中允许 `7911/tcp`，并仅允许 Arena 主机访问 `7922/tcp`。

### 配置

服务合并 `data/default_config.json` 和 `config/config.json`，并在首次启动时写出完整的用户配置。配置结构不保证兼容原版或旧版部署。

管理账号保存在 `config/admin_user.json`：

```json
{
  "users": {
    "arena": {
      "password": "strong-password",
      "enabled": true
    }
  }
}
```

请在 Arena 中填写相同的用户名和密码。

Arena 使用以下接口：

- `GET /api/getroomscount`
- `GET /api/getrooms`
- `GET /api/getscores`
- `GET /api/dueltrace?room=房间密码`
- `GET /api/halfwaywatch?enabled=true|false`
- `GET /api/message?kick=房间密码`
- `GET /api/message?reboot=任务标识`

接口通过 `username` 和 `pass` 查询参数认证，并在响应头或 JSON 中返回 `serverInstanceId`。

## 分歧测试

在 WindBot Arena 中选择「分歧测试」，指定挑战者、对手池和每个对手的组数。Arena 会自动生成房间密码，分别让新版和旧版挑战者对战同一个新版对手。SRVPro 只负责固定决斗种子并返回每盘的操作记录，Arena 负责获取并比较首次分歧和胜负。

需要使用支持通过启动参数指定种子的 YGOPro `server` 版本。两套 WindBot 都应支持 `seed`、`hand` 和 `gofirst`。如需由 Arena 按配对结果保存挑战者日志，两端还要支持 `logid` 和日志管理接口，并开启 `Debug=True` 和 `DebugLogCache=True`。日志由 WindBot 在各自的主机上保存。Arena 从 SRVPro 获取录像，将分歧和异常组中可用的录像存入 SQLite，供用户下载为 `.yrp` 文件。

### 配对房间

手动创建分歧房时，密码由 `D#`、16 位小写十六进制组 ID 和后缀 `a` 或 `b` 组成。每盘两名玩家使用相同的完整密码，每组使用新的组 ID。

| 房间密码 | 挑战者（玩家名 `C`） | 对手（玩家名 `O`） |
| --- | --- | --- |
| `D#0123456789abcdefa` | 新版 | 新版 |
| `D#0123456789abcdefb` | 旧版 | 新版 |

手动测试用固定起手创造特定场面时，可以开启 YGOPro 的不洗牌/伪洗牌模式：将两盘的 `D#` 都换为 `P#`，例如 `P#0123456789abcdefa` 和 `P#0123456789abcdefb`。伪洗牌模式下双方按主卡组顺序抽取起手（默认前 5 张），局中洗牌也不会随机打乱主卡组。

所有以 `D#` 或 `P#` 开头的房间都强制使用单局模式。只有完整匹配 `^[DP]#[0-9a-f]{16}[ab]$` 的密码才会启用固定种子和操作记录。例如 `D#123` 只会创建普通单局房。

SRVPro 去掉末尾的 `a` 或 `b`，对剩余字符串（含 `D#` 或 `P#`）计算 SHA-256，将 32 字节摘要编码为 Base64 后传给 YGOPro 作为随机种子。要复现起手和 AI 决策，两盘还需保持各方的卡组内容、卡片顺序、先后攻和 WindBot 随机种子一致。挑战者与对手应使用不同的 AI 种子。

两个房间可以串行创建。手动调用 WindBot 时，给先攻方传入 `hand=2&gofirst=true`，给后攻方传入 `hand=1&gofirst=false`。如需更换组 ID 重试，请重开两盘，避免两盘使用不同的决斗种子。

### 查询单局结果

使用管理账号分别查询两个房间。将下例中的账号和密码替换为实际值，注意 URL 中的 `#` 必须编码为 `%23`。

```http
GET /api/dueltrace?username=arena&pass=YOUR_PASSWORD&room=D%230123456789abcdefa
```

响应头 `X-Server-Instance-ID` 标识当前服务实例。轮询时若该值发生变化，旧实例的缓存已失效。

- `200` 返回该盘的 JSON 记录。先检查 `error` 和 `verified`，异常记录也可能返回 `200`，且可能缺少胜者或录像等字段。
- `202` 表示缓存中没有该房间的记录。对局尚未结束、房名错误、记录已淘汰或服务已重启时均可能返回此状态，轮询时应设置超时。
- `403` 表示管理账号认证失败。

| 字段 | 含义 |
| --- | --- |
| `seed`、`verified` | 传给 YGOPro 的决斗种子，以及录像头中的实际种子是否与之相符 |
| `decks` | 按玩家名记录的 SHA-256 摘要，涵盖主卡组和额外卡组各自的张数及按提交顺序排列的卡片 ID，忽略副卡组 |
| `challengerDeck` | 仅为挑战者 `C` 提供。`main` 为按提交顺序排列的主卡组卡片 ID 列表，`extra` 为额外卡组卡片 ID 序列的 SHA-256 摘要 |
| `first`、`winner` | 先攻方和胜者的玩家名，平局时 `winner` 为 `draw` |
| `actions` | 按提交顺序排列的 `[玩家名, 响应十六进制字符串, 回合数]`，投降时响应为 `surrender` |
| `replay` | Base64 编码的原始录像，解码后可保存为 `.yrp` |
| `error` | 异常原因，例如超时、响应被引擎拒绝或缺少录像 |

每盘最多记录 4096 次操作，单次二进制响应最多 256 字节。超限时 `error` 为 `response limit`，操作序列可能不完整。若频繁出现 `missing replay or result`，请检查对局是否正常结束，以及 YGOPro 是否支持传入种子并在扩展录像头中返回相同的种子。

结果仅在 SRVPro 内存中短期保留。可在 `config/config.json` 的 `modules.divergence_cache` 下分别设置 `max_entries`（默认 20000 条）和 `max_mib`（默认 128 MiB）。两项均须为正整数，重启服务后生效。

容量按结果 JSON 的 UTF-8 字节数计算，包含录像。超过任一上限时，优先淘汰最早写入的记录。单条结果超过容量上限时不缓存该条结果。服务重启会清空缓存，请及时读取。重复使用完整房名可能读到上一次的结果。

## 测试

```sh
npm test
```

测试不会启动真实对局进程，主要覆盖协议流、房间注册表、房名规则、比分、认证和 HTTP 管理接口。分歧测试还覆盖同组种子、先后攻与胜者映射、录像头校验、异常记录和缓存淘汰。

## License

本项目依据 GNU Affero General Public License v3.0 或更高版本发布，详见 [LICENSE](LICENSE)。
