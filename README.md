# cad2render

毛胚屋室內配置工具，手機優先。流程：描圖 → 登錄限制 → 放家具並自動檢查尺寸 → 存版本 → 出平面、立面、收納圖 → 3D 與 AI 效果圖提示詞 → 預算 → 施工溝通包。

```sh
npm install
npm run dev      # 開發
npm test         # 測試
npm run build    # 產出單一檔案 dist/index.html
```

`dist/index.html` 可以直接用瀏覽器開，資料存在那台裝置。發布成 claude.ai artifact 時會多出雲端儲存、用說的改圖、讀文件、比對效果圖與上網查行情；這幾項需要 `db`、`user`、`sample`（含 `images`、`webSearch`）與 `downloads`。

## 目錄

- `src/core`：資料模型、幾何、尺寸檢查、修改與差異、預算、視角、提示詞。純函式，不碰畫面。
- `src/draw`：平面、立面、收納、剖面的 SVG。標籤會自動避開彼此。
- `src/three`：由配置資料產生 3D。
- `src/core/tracing.ts`：自動描圖。模型回報大概座標，這裡驗證、對齊圖上的線、換成公分，並列出要人核對的事。
- `src/core/autolayout.ts`：自動排配置。每間放什麼可以由 AI 決定，座標一律由程式算，並跑過尺寸檢查。
- `src/ui`：畫面。`src/platform.ts` 是儲存、下載與 Claude 的接口。

單位一律公分，x 往東、y 往南，原點在室內西北角，高度以完成面 FL = 0。

起始案子是 `src/core/demo.ts` 裡虛構的兩房格局。自己的案子放 `private/home.ts`（整個 `private/` 不進版本控制），要匯出 `homeProject()` 與 `seedImages()`；有這個檔案時，建置會改用它，所以**含這個檔案建出來的 `dist` 不要公開**。

## 雲端版（帳號、工作室、分享）

`server/` 是 Cloudflare Worker：D1 存帳號與案子，R2 存圖片，AI 由伺服器代問並計算每月次數。畫面和個人版共用，用 `--mode saas` 建置，輸出到 `dist-saas`，建置時會排除 `private/`。

```sh
cp .dev.vars.example .dev.vars   # 填 AUTH_SECRET；AI 要用時再填 ANTHROPIC_API_KEY
npm run dev:saas                 # 登入碼會印在終端機，不寄信
```

金鑰一律用 `wrangler secret put` 設定，不寫進 `wrangler.jsonc`。正式環境不要設 `DEV`。測試期只有 `ALLOW_EMAILS` 名單上和被工作室邀請的人能登入。存檔時會比對版本，別人先改過就會提示，不會互相蓋掉。

## 還沒做

- 雲端版的收費、刪除帳號，以及案子很多時分批讀取

- 新的水電、燈具、空調設計圖（目前是把建商點位疊到平面圖上檢查衝突）
- 自動讀 DWG 點位（目前是手動點，或寫進案子資料）
- 施工時程表
- 斜牆、弧牆（自動描圖會提醒，不會畫）
- 直接串接生圖服務（目前是複製提示詞與附圖）
