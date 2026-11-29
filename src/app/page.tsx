import Link from "next/link";

export default function Home() {
  return (
    <div className="card" style={{ maxWidth: 640, margin: "40px auto" }}>
      <h1>Threads 帳號貼文分析</h1>
      <p>
        輸入 Threads 帳號或網址，自動蒐集近期貼文，產出互動表現、Top posts、發文時段、內容類型與策略建議。
      </p>
      <ul className="muted">
        <li>支援多帳號比較與 CSV / JSON 匯出</li>
        <li>資料依使用者隔離（Supabase Row Level Security）</li>
        <li>公開頁無曝光數時，會清楚標示互動率的計算方式</li>
      </ul>
      <Link className="btn" href="/login">登入開始分析</Link>
    </div>
  );
}
