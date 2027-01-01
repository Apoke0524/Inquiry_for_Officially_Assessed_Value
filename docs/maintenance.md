# 地號小幫手維護指南

[回到專案首頁](../README.md) · [Cloudflare 發布](#cloudflare-發布) · [驗證與續查](#驗證與續查) · [更新年度資料](#更新年度資料) · [備援部署](#備援部署)

## 執行環境

請使用 Node.js 22.x，最低版本 22.16。專案隨附瀏覽器端依賴和兩份年度資料，日常建置可離線完成。

| 指令 | 工作內容 | 連線需求 |
| --- | --- | --- |
| `npm run build` | 檢查段碼、年檔筆數及解壓後的 SHA-256，建置各平台檔案 | 離線 |
| `npm test` | 先執行建置，再透過 Node.js 測試執行器跑 `test/*.test.js` | 離線，縣府回應使用測試資料 |
| `npm start` | 讀取已建置的 HTML，啟動本機查詢服務 | 縣府直查及地政司比對需要網路 |
| `npm run verify:sources` | 重新下載兩份官方年檔，核對原檔雜湊並逐筆比對內建資料 | 需要連線至屏東縣政府，不寫回資料檔 |

第一次執行請先建置。專案根目錄的 [Windows 啟動檔](../啟動屏東縣查詢.cmd)會自動建置並開啟瀏覽器。本機服務只監聽 `127.0.0.1`，預設連接埠 `17167` 若已使用則另選可用埠。

### 依用途選擇建置產物

| 路徑 | 用途 |
| --- | --- |
| `outputs/pingtung-pages.zip` | **Cloudflare Pages 正式站**。封裝內容另存於 `outputs/cloudflare/` |
| `屏東縣公告土地現值查詢.html` | 雙擊可離線查詢，預設讀取民國 115 年縣府檔。縣府直查需要本機服務或正式網站 |
| `dist/index.html` | Vercel 備援前端，須搭配 `api/county.js` |
| `dist/pingtung-windows.zip` | 備援網站的 Windows 連線工具及獨立查詢版本 |

## Cloudflare 發布

[正式站](https://pingtung-land-value.pages.dev/)使用 Cloudflare Pages 的 [Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/)。GitHub 的 `main` 分支與正式網站分開更新。單純修改 Markdown 文件時，推送 GitHub 即可。

### 首次設定

新環境需要一組供伺服器使用的 `COUNTY_SESSION_SECRET`。在受信任的電腦產生 32 個隨機位元組，輸出為 64 個十六進位字元。

```sh
node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

在 Cloudflare 專案的目標環境設為[加密密鑰（Secret）](https://developers.cloudflare.com/pages/functions/bindings/#secrets)。正式與預覽環境分開設定。不要把輸出寫入原始碼、HTML、部署包或問題回報。沿用既有專案時，正常發布無需更換密鑰。更換後請重新部署，舊連線需要重新驗證。

### 發布與驗收

1. 執行 `npm test`。若來源或筆數不符，先查明原因再發布。
2. 檢查 `outputs/pingtung-pages.zip` 根目錄只有 `index.html`、`print-ocr.html`、`_worker.js`、`_routes.json` 和 `_headers`。保留前一個可用版本的部署紀錄。
3. 在 `pingtung-land-value` 專案選 **Create deployment → Production**，上傳 ZIP。確認五個檔案均已上傳，再按 **Save and deploy**。
4. 使用正式網址依下列清單驗收。若發現回填錯列或金額來源異常，先停止使用該版結果，回復到前一個已核對的版本。

- [ ] 首頁可載入，預設「縣府直查 · 當期」。在「使用說明」可找到 Excel 和 CSV 範例。
- [ ] 使用公開範例核對高樹鄉泰興段 `879`，應解析為段碼 `1367`、地號 `0879-0000`。金額以當次同基期的[縣府手查頁](https://www2.land.pthg.gov.tw/query/valueprice.jsp?menu=true&type=P)核對。
- [ ] 加入兩份含重複地號的清單，測試暫停、續查與 ZIP 匯出。解壓後逐檔核對原列、重複列、金額及狀態。
- [ ] 比較「115 年縣府檔」與「縣府直查 · 115 年」的來源標示。兩者分別代表年度公告檔與縣府歷年查詢。
- [ ] 在支援桌面通知的瀏覽器授權並測試提醒。新網域需重新授權。
- [ ] 從頁尾開啟獨立的印刷地號辨識測試。確認選擇樣本數、清晰度和開始辨識均正常。

只有 `/api/county` 交由 Pages Worker 處理，其他檔案以靜態資源提供。驗證、重試及補查都可能另產生請求。平台可用額度請查看 [Pages Functions 計費文件](https://developers.cloudflare.com/pages/functions/pricing/)。平台額度、縣府維護及網路狀況都可能影響服務。

## 驗證與續查

下圖描述雲端版完成一組縣府查詢的正常路徑。若驗證仍有效，系統可直接取得查詢結果。

```mermaid
sequenceDiagram
    actor User as 使用者
    participant Tab as 原分頁
    participant Worker as Pages Worker
    participant County as 屏東縣政府
    User->>Tab: 確認欄位並開始查詢
    Tab->>Tab: 整理地號與原列對照
    Tab->>Worker: 查詢條件及既有連線狀態
    Worker->>County: 載入表單或沿用連線
    opt 縣府要求驗證
        County-->>Worker: 驗證圖
        Worker-->>Tab: 圖片與加密連線狀態
        Tab-->>User: 顯示輸入框，視設定發送通知
        User->>Tab: 人工輸入並確認
        Tab->>Worker: 答案與原分頁連線狀態
        Worker->>County: 送驗並查詢
    end
    County-->>Worker: 查詢結果
    Worker-->>Tab: 解析後的資料與更新後的連線狀態
    Tab->>Tab: 核對基期與地號，回填原列
    Tab-->>User: 更新進度或提供下載
```

### 狀態與隱私

- [雲端處理邏輯](../src/cloud-core.js)會核對請求來源、格式及允許欄位。連線狀態使用 AES-256-GCM 加密，綁定網站來源與分頁識別碼，回傳原分頁暫存。平台記錄設定另由維運者管理，請勿記錄請求內容、驗證資料或連線憑證。
- **連線狀態與驗證效期分開計算**。雲端連線狀態自上一次儲存後 15 分鐘內可用。[縣府查詢模組](../src/county.js)依縣府表單提供的期限處理驗證，本程式採用的上限為 600 秒，縣府仍可能提早要求重驗。無固定免驗筆數。
- 人工驗證完成後由原分頁接續排程。通知只含提示和進度，不帶檔名、地號、金額、圖像或答案。通知偏好可儲存在瀏覽器的 `localStorage`，查詢進度不會隨它保存。
- 目前網站可公開使用。儲存庫的可見性與部署網站的存取權限相互獨立。若只供特定人員使用，應在部署平台另設存取限制。

### 異常排查

| 現象 | 優先檢查 |
| --- | --- |
| 顯示「尚未設定縣府直查服務」 | 目標環境是否有正確格式的 `COUNTY_SESSION_SECRET`，設定後是否重新部署 |
| 驗證狀態失效或連線中斷 | 請保留原分頁並續查。若多次發生，檢查縣府網站是否可用，或近期是否更換密鑰 |
| 網站正在處理其他查詢 | 等候後於原分頁續查。程式限制同一執行個體及同一流程的查詢間隔 |
| 網站可開啟但沒有桌面提醒 | 檢查網站權限、作業系統通知、勿擾模式、休眠與分頁凍結狀態 |
| 段名、欄名或單位核對失敗 | 先手查同一地號與基期，核對縣府表單和表格結構，再更新解析器及 [縣府測試](../test/county.test.js) |

## 更新年度資料

### 只在本次查詢載入

從[政府資料開放平臺](https://data.gov.tw/datasets/search?qs=32604)下載屏東縣政府的公告土地現值原始 CSV。保留 `ptCurLandValue_YYY.csv` 格式，`YYY` 為三位民國年。不要先經 Excel 另存，以免代碼前導零遺失。

1. 在「來源與基期」選「載入其他年度 CSV」，核對平台資料集標題、年度和提供機關。
2. 確認原始欄位依序為 `township`、`section`、`landSN`、`curLandValue`，資料須涵蓋屏東縣 33 個鄉鎮市。
3. 匯入後僅在目前分頁使用。已載入的年度不能覆寫，也不能載入未來年度。程式會核對結構，但無法驗證自選檔案的發布者。

### 維護專案內建快照

[資料清單](../data/sources.json)記錄來源網址、筆數、原始 CSV 與封裝資料的 SHA-256。一般建置不會下載新資料。執行 `npm run verify:sources` 可重新取得既有年檔並逐筆比對。若有差異，請先核對政府平臺的公告、異動日期及檔案內容。

1. 取得[地政司段名原始 JSON](https://lisp.land.moi.gov.tw/MoiMMSv2/SectionList.ashx)，存為 `data/sections-raw.json`。將官方 CSV 存為 `data/114.csv`、`data/115.csv`。
2. 若要新增年度，將新原檔存為 `data/YYY.csv`，再完成下列調整。請以實際三位民國年替換 `YYY`。
   - 核實筆數、原始及封裝雜湊，補齊[來源清單](../data/sources.json)和[年度來源對照](../src/annual.js)。
   - 在 [.gitignore](../.gitignore) 的既有快照例外清單加入 `!/data/cache/YYY.json`，確保新環境能從 Git 取得快照。
   - 同步調整[介面選項](../src/template.html)、[預設年份](../src/app.js)、測試、說明文件和備援打包清單。
3. 在乾淨的工作分支執行以下命令。`--refresh` 會重建段碼與快照，請檢閱差異再提交。

```sh
node build.js --refresh
npm test
npm run verify:sources
```

[建置程式](../build.js)檢查原始檔雜湊、行政區數、筆數及封裝前後每筆數值。只提交已確認的公開資料和必要程式。原始下載檔、私人清冊、匯出結果與金鑰均應排除。

### 測試與資料解讀

- [選用瀏覽器測試](../test/browser.cjs)需要 Playwright 與 Chrome。完成建置後可執行 `node test/browser.cjs`，預設使用測試資料。環境變數 `LIVE=1` 會連線到地政司開放 API。
- [大埔段一小段測試資料](../data/check-0004.json)取自 2026 年 12 月 31 日的[地政司 T-0004 回覆](https://openapi.moi.gov.tw/WEBAPI/LandPrice/Lastest?CITY=T&SEC=0004)。當時 791 筆中，與 115 年檔相符 9 筆、相異 782 筆。這是該段當次比對結果，不能推論其他地段或判定 API 的資料年度。

## 備援部署

正式站使用 Cloudflare。以下操作只在維護 [Vercel 備援站](https://pingtung-land-value.vercel.app/)或 Windows 工具時需要。

### Vercel

[vercel.json](../vercel.json)指定 `node build.js`、輸出目錄 `dist` 及 [API 函式](../api/county.js)。使用 Node.js 22.x，專案根目錄為 `./`。首次建立專案時可匯入 GitHub 的 `main`，選擇 Other，按前述方式建立獨立的 [Vercel 環境變數](https://vercel.com/docs/environment-variables) `COUNTY_SESSION_SECRET`。

從已確認的提交打包 Vercel 原始碼時，在儲存庫根目錄用 Git Bash 或其他 POSIX shell 執行下列命令。若增加年度，請同步加入相應的快照。

```sh
git archive --format=zip --output=pingtung-land-value.zip HEAD -- \
  package.json vercel.json build.js server.js 啟動屏東縣查詢.cmd \
  api/county.js src vendor data/sections.json data/sources.json \
  data/cache/114.json data/cache/115.json
```

原有備援專案使用手動上傳。上傳前核對部署環境，保留伺服器端密鑰。只上傳 `dist` 會缺少縣府查詢函式。更改環境變數後需重新部署，並核對當期與歷年查詢。

### Windows 連線工具

備援站連往縣府曾出現逾時。可回到正式站，或按以下方式讓備援站透過這台電腦查詢。

1. 安裝符合前述版本的 Node.js，完整解壓縮 [Windows 工具](https://pingtung-land-value.vercel.app/pingtung-windows.zip)，雙擊「啟動本機連線.cmd」並保留視窗。
2. 在備援站按「使用本機連線」與「連線到這台電腦」，確認連線後再查詢。若原分頁已有待查項目，按「繼續查詢未完成地號」。
3. 工具僅監聽 `127.0.0.1:17168`，只接受指定的備援站來源及分頁識別碼。閒置 15 分鐘後需重新連線，中斷時不會自動切回雲端。
4. 若瀏覽器無法連接本機工具，可用「獨立查詢.cmd」重新開啟本機網站並選檔。完成下載後即可關閉命令視窗。
