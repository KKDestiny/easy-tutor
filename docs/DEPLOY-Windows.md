# EasyTutor · Windows 部署手册

目标:在一台 Windows 电脑上以 Docker 方式运行 EasyTutor,家里同一局域网内的平板、电脑、手机通过浏览器使用。全部数据保存在这台电脑上。

> 本手册按 Windows 10/11 64 位编写,命令以 **PowerShell** 为主。所有路径示例假设项目放在 `C:\easy-tutor`。

---

## 0. 前置检查

| 项目 | 要求 | 怎么确认 |
| --- | --- | --- |
| 系统 | Windows 10 22H2 / Windows 11,64 位 | `winver` |
| 内存 | 建议 8 GB 以上(容器常驻约 150–300 MB) | 任务管理器 |
| 磁盘 | 至少 5 GB 可用(镜像 + 数据) | 资源管理器 |
| 虚拟化 | BIOS/UEFI 中已开启(Intel VT-x / AMD-V) | 任务管理器 → 性能 → CPU → "虚拟化:已启用" |
| 网络 | 与孩子设备在同一 Wi-Fi/局域网 | 手机能访问电脑的共享文件夹即可 |

---

## 1. 安装 Docker Desktop

1. 下载并安装 [Docker Desktop for Windows](https://www.docker.com/products/docker-desktop/)。
2. 安装时勾选 **Use WSL 2 instead of Hyper-V**(推荐)。
3. 安装完成后重启电脑。
4. 首次启动 Docker Desktop,接受协议,等待左下角显示 **Engine running**。
5. 打开 PowerShell 验证:

```powershell
docker version
docker compose version
```

两条命令都能输出版本号即可。若提示 WSL 需要更新:

```powershell
wsl --update
```

> 国内网络提示:若 `docker compose up --build` 拉取基础镜像很慢,可在 Docker Desktop → Settings → Docker Engine 中配置镜像加速器;npm 依赖可通过 `.env` 里的 `NPM_REGISTRY` 换成国内镜像(见第 3 节)。

---

## 2. 放置项目

把项目目录拷贝到 `C:\easy-tutor`(U 盘、共享目录、`git clone` 均可)。确认目录里有:

```
C:\easy-tutor\
├── Dockerfile
├── docker-compose.yml
├── .env.example
├── server\
├── web\
└── docs\
```

> 不要把 `server\node_modules`、`web\node_modules`、`server\data`、`data` 一起拷过去 —— 镜像会在容器内重新安装依赖,数据目录会在首次启动时自动创建。

---

## 3. 配置环境变量

```powershell
cd C:\easy-tutor
Copy-Item .env.example .env
notepad .env
```

`.env` 只需设置:

```ini
TZ=Asia/Shanghai
# 仅旧库兼容：新库首次打开会在网页里设置管理员密码，不读取这个值
PARENT_PASSWORD=换成一个只有家长知道的密码
```

模型在后台「大模型设置」里添加供应商与 Key，不需要写进 `.env`。

国内网络可加一行 npm 镜像(仅影响构建):

```ini
NPM_REGISTRY=https://registry.npmmirror.com
```

保存后关闭记事本。

> `.env` 含密码与密钥,不要发给别人,也不要提交到任何代码仓库。

---

## 4. 启动与验证

```powershell
cd C:\easy-tutor
docker compose up -d --build
```

首次构建大约 3–8 分钟(取决于网络)。完成后:

```powershell
docker compose ps
docker compose logs --tail=50
```

`ps` 中 `STATUS` 应为 `Up ... (healthy)`。日志末尾应看到:

```
[seed] 课标条目 3 条
[seed] 推荐书单 21 本
[easy-tutor] http://0.0.0.0:8080
```

（静态资料只在空库首次启动时写入。）

验证接口:

```powershell
Invoke-RestMethod http://localhost:8080/api/health
```

应返回 `ok : True`。

浏览器打开:

- 家长后台:<http://localhost:8080/parent/login>
- 孩子入口:<http://localhost:8080/pair>

---

## 5. 首次配置(家长)

1. **首次打开** <http://localhost:8080>:进入初始化页,设置管理员密码、填写唯一的孩子档案。勾选"同时导入真实教材"会从国家中小学智慧教育平台下载并解析人教版一年级数学上册(约 23MB,通常 30–60 秒);失败也可先跳过,稍后在教材管理导入。完成后自动进入管理后台,以后从 <http://localhost:8080/parent/login> 用这个密码登录。
2. **大模型设置**:左侧是供应商列表,右侧是配置详情。点"＋ 添加供应商"选预设(DeepSeek / 智谱 / 通义 / Kimi / 火山 / OpenAI / Anthropic / 自定义),填 API Key 后模型会随改动自动保存;可逐模型"测试",并在模型行点"设为默认"决定备课与提问实际使用的模型。
   - 支持 OpenAI Completions、Anthropic Messages、OpenAI Responses 三种 API 格式;自定义供应商可加请求头(支持 `${api_key}`、`${session_id}`、`$环境变量`)。
   - API Key 只保存在本机 SQLite,接口只回掩码;换 Key 时输入框留空表示不修改。
   - 实际调用后,在「AI 用量」查看近一年热力图、按能力/供应商/模型/孩子的 Token 统计与单孩子明细;只统计厂商返回了 usage 的调用,连接测试不计入。
   - 不配置也能用:备课走本地模板、提问走规则回复,界面会标明。
3. **用户管理**:确认/修改孩子的年级、每日使用限额（分钟/日）、科目开关;点"＋ 添加学习者"可新增孩子。
4. **生成配对码**:在"概览"里点某个孩子的"生成配对码",得到 6 位数字,**10 分钟内有效**。
5. **教材管理(公共课本库)**:进入"教材管理",先选版本(人教版/统编版/北师大版/苏教版),矩阵行是年级、列是科目,每格有 **上 / 下 / 全** 三种册次。点任意"＋"格 → 三种方式任选:
     - 粘贴**平台教材详情页链接**(推荐):系统自动找到真实 PDF 并解析,无需登录;
     - 填 PDF 直链;
     - 上传本地 PDF/DOCX/TXT。
     然后"解析预览"→"确认入库"。
   - **全一册**:导入后该格只显示"全",孩子在**上下两个学期**都能看到;同一格不允许再导上/下册。
   - 已有上册时仍可补下册;补完后不再出现"全"。
   - 教材不属于某个孩子,孩子按"年级+学期+版本"自动取书;在"用户管理"里改孩子的年级/学期/版本即可换书。
   - 平台详情页链接通过公开详情接口解析出 PDF;若接口调整导致失败,可改用上传或 PDF 直链。
   - 教材会在 `data/books/` 保留原始 PDF,详情里"阅读教材 ↗"会在新标签页直接打开原版 PDF;删除教材会同步删除文件。
   - 每本教材同时保存**原始页面/PDF 直链**和实际下载的 PDF 地址,课本详情里可直接打开核对来源。
   - 教材仅供家庭学习,请勿上传或分发到公网。
   - 低年级教材的目录常把拼音和汉字逐字换行,系统会自动重排并识别单元/课时;识别失败时按页自动分节,仍可正常阅读。
   - 单文件上限 60 MB;扫描版 PDF/图片需要 OCR,当前版本不支持,请换文字版。
6. **课外书管理**:课外书按学段公共管理(1-2 年级 / 3-4 年级 / 5-6 年级 / 初中 / 高中)。选学段后,可从推荐书单"加入书库",再上传家庭已有电子书:PDF、TXT/Markdown、EPUB、MOBI、AZW/AZW3 支持点"阅读原文 ↗"在新标签页直接看原文件;DOCX/DOC 按章节文本导入。孩子在哪个学段就自动看到对应学段书库,阅读进度按孩子单独记录。
7. **备课**:选学习者与学科,对未备的课时点"生成备课卡";引用核对全部通过后才算"已备"。

> 新库只创建一个孩子,不预置演示题目/备课卡;初始真实教材仅人教版一年级数学上册。其他教材在「教材管理」粘贴平台详情页链接或上传 PDF;教材仅供家庭内部学习使用。

---

## 6. 孩子设备接入

### 6.1 查到这台电脑的局域网 IP

```powershell
ipconfig
```

找到当前联网网卡的 **IPv4 地址**,例如 `192.168.1.10`。

### 6.2 放行防火墙端口(只需一次)

以**管理员身份**打开 PowerShell:

```powershell
New-NetFirewallRule -DisplayName "EasyTutor 8080" `
  -Direction Inbound -Protocol TCP -LocalPort 8080 `
  -Action Allow -Profile Private
```

> 使用 `-Profile Private` 表示只在"专用网络"放行。若家里 Wi-Fi 被 Windows 识别为"公用网络",请把网络改为专用,或临时改用 `-Profile Any`(不推荐长期使用)。

### 6.3 孩子设备访问

- 平板/电脑/手机浏览器打开:`http://192.168.1.10:8080/pair`
- 输入家长生成的 6 位配对码 → 进入学习台。
- 建议把该地址"添加到主屏幕",使用体验接近 App。
- 换人/退出需要家长密码(在 `.env` 中配置的那个)。

### 6.4 连不上时依次检查

1. 设备与电脑是否在同一 Wi-Fi(不要一个连 5G、一个连访客网络)。
2. 路由器是否开启了"AP 隔离/访客网络隔离" —— 开启时设备之间不能互访,需关闭。
3. 电脑防火墙是否放行了 8080(第 6.2 步)。
4. 用电脑自己访问 `http://localhost:8080` 是否正常 —— 正常说明容器没问题,问题在网络层。
5. `docker compose ps` 是否 `healthy`。

---

## 7. 数据与备份

数据库是单文件 SQLite,位于:

```
C:\easy-tutor\data\easy-tutor.db        (以及 -wal、-shm)
```

### 7.1 手动备份

**先停容器再复制**,避免拷到写了一半的 WAL:

```powershell
cd C:\easy-tutor
docker compose stop
robocopy .\data D:\backup\easy-tutor\data /MIR
docker compose start
```

`data/books/` 和 `data/reading/` 里是教材/课外书原文件,会随整个 `data` 目录一起备份;数据体积会随导入书籍数量增长。

### 7.2 定时备份(每周日 21:00)

项目自带脚本 `scripts\backup.ps1`,先改脚本里的备份盘符,再注册计划任务:

```powershell
schtasks /Create /SC WEEKLY /D SUN /TN "EasyTutorBackup" `
  /TR "powershell -ExecutionPolicy Bypass -File C:\easy-tutor\scripts\backup.ps1" `
  /ST 21:00
```

### 7.3 恢复

```powershell
cd C:\easy-tutor
docker compose stop
Remove-Item .\data\* -Force
robocopy D:\backup\easy-tutor\data .\data /MIR
docker compose start
Invoke-RestMethod http://localhost:8080/api/health
```

### 7.4 迁移到新电脑

1. 新电脑按第 1–3 步装好 Docker 与项目;
2. 把旧电脑的整个 `data` 目录拷到新电脑的 `C:\easy-tutor\data`;
3. `docker compose up -d --build`;
4. 用 `ipconfig` 查新 IP,孩子设备改访问新地址(或给电脑设固定 IP,避免地址变化)。

---

## 8. 开机自启

两处都要设置:

1. **Docker Desktop**:Settings → General → 勾选 **Start Docker Desktop when you sign in to your computer**。
2. **容器**:`docker-compose.yml` 已设置 `restart: unless-stopped`,Docker 启动后会自动拉起容器。

如需电脑开机即用(无人登录),还要在 Windows 设置里配置自动登录;否则需登录一次桌面。建议保持"登录后自启"即可,家庭场景够用。

---

## 9. 升级

```powershell
cd C:\easy-tutor

# 1) 先备份
docker compose stop
robocopy .\data D:\backup\easy-tutor\data-before-upgrade /MIR
docker compose start

# 2) 替换代码(保留 .env 与 data 目录)

# 3) 重建并启动
docker compose up -d --build

# 4) 验证
docker compose ps
docker compose logs --tail=30
Invoke-RestMethod http://localhost:8080/api/health
```

> 升级不会删除数据;但 `docker compose down -v` 会删除命名卷/数据,**不要使用 `-v`**。

---

## 10. 常用命令

```powershell
docker compose ps                     # 状态
docker compose logs -f --tail=100     # 实时日志
docker compose restart                # 重启
docker compose stop / start           # 停止/启动
docker compose down                   # 停止并删除容器(保留 ./data)
docker compose up -d --build          # 重新构建并启动
docker exec -it easy-tutor sh         # 进容器排查
```

---

## 11. 故障排查

| 现象 | 可能原因 | 处理 |
| --- | --- | --- |
| `docker compose up` 报端口占用 | 8080 已被其它程序占用 | `netstat -ano \| findstr :8080` 找到 PID,结束它,或改 `docker-compose.yml` 左侧端口为 `8081:8080` |
| 页面打不开,日志显示 `ExperimentalWarning` | 正常提示(Node 22 的 `node:sqlite` 仍标记实验性) | 忽略;容器已通过 `NODE_OPTIONS=--experimental-sqlite` 启用 |
| 容器反复重启 | 数据目录权限 / 磁盘满 | `docker compose logs --tail=100`;检查 `C:\easy-tutor\data` 是否可写、磁盘剩余空间 |
| 家长登录提示密码错误 | `.env` 未生效(改完没重建) | 改 `.env` 后执行 `docker compose up -d`(会重建容器) |
| 孩子扫码/输码提示过期 | 配对码 10 分钟过期 | 让家长重新生成 |
| 导入提示"没有提取到文字" | 扫描版 PDF/图片 | 需要 OCR,当前不支持;换文字版 PDF 或 DOCX |
| 导入后目录不对 | 目录没有页码点线 | 系统会按页自动分节;可改用带目录的 PDF,或在后续版本手工修订 |
| 备课/提问回复"本地模板" | 未配置模型或 Key 无效 | 后台"大模型设置"确认当前供应商有 Key、Base URL 和模型,并点过"设为默认";日志会显示 `model: ... key=yes/no` |
| 模型调用 502 | Key/模型名/网络不通 | 先用该模型行的"测试"定位;检查 Base URL 与 API 格式是否匹配(OpenAI 兼容通常以 `/v1` 结尾,Anthropic 用 Messages 格式)、模型名是否存在、电脑能否访问外网 |
| 家里其它设备连不上 | 防火墙未放行 / 不同网段 / AP 隔离 | 见 6.4 |
| 时间显示不对 | 时区 | `.env` 中 `TZ=Asia/Shanghai`,改后重建容器 |
| 备份文件很小 | 停容器前没 checkpoint | 按 7.1 先 `stop` 再复制;确认 `-wal` 与主文件一起复制 |

---

## 12. 安全清单

- [ ] 首次初始化时已设置强管理员密码(不是 8888);旧库升级则已改强 `PARENT_PASSWORD`
- [ ] `.env` 未外传、未提交仓库
- [ ] 只在家里局域网使用,**没有**在路由器上做端口映射/内网穿透
- [ ] 防火墙规则只对"专用网络"开放 8080
- [ ] 每台孩子设备使用单独生成的配对码,不共用
- [ ] 定期检查"审计日志",确认没有异常登录与操作
- [ ] 备份盘加密或至少不放在公共目录(数据含孩子学习记录)
- [ ] 模型密钥只填在本机后台,不写进聊天记录或截图

---

## 13. 卸载

```powershell
cd C:\easy-tutor
docker compose down          # 删除容器与网络,保留 ./data
```

- 只卸载软件、保留数据:到此为止,`data` 目录可另行归档。
- 彻底清除:确认不再需要后,删除 `C:\easy-tutor` 整个目录。
- 彻底删除镜像:`docker image rm easy-tutor:0.1.0`。
