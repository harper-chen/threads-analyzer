import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import "./globals.css";

export const metadata: Metadata = {
  title: "Threads Analyzer",
  description: "Threads 帳號貼文互動分析工具",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <html lang="zh-Hant">
      <body>
        <nav className="nav">
          <Link href={user ? "/dashboard" : "/"} className="brand">
            <span className="brand-mark">@</span>
            Threads Analyzer
          </Link>
          {user ? (
            <form action="/auth/signout" method="post" className="row">
              <span className="muted">{user.email}</span>
              <button className="secondary" type="submit">登出</button>
            </form>
          ) : (
            <Link href="/login">登入</Link>
          )}
        </nav>
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
