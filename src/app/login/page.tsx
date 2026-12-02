"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

type Mode = "password" | "magic";

const AUTH_ERRORS: Record<string, string> = {
  "Invalid login credentials": "Email 或密碼錯誤，請再試一次。",
  "Email not confirmed": "此 Email 尚未驗證，請到信箱點擊確認信。",
  "User already registered": "此 Email 已註冊，請直接登入。",
};

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const rawNext = params.get("next") || "/dashboard";
  const next = rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/dashboard";
  const [mode, setMode] = useState<Mode>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(params.get("error") ? "登入連結已失效，請重新寄送。" : null);
  const [isError, setIsError] = useState(Boolean(params.get("error")));

  const supabase = createClient();
  const show = (msg: string, error = false) => {
    setMessage(msg);
    setIsError(error);
  };
  const friendly = (msg: string) => AUTH_ERRORS[msg] ?? `登入失敗：${msg}`;
  const redirectTo = () => `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    // Credentials are often copy-pasted from an email, which can add stray spaces.
    const cleanEmail = email.trim();
    let { error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
    if (error?.message === "Invalid login credentials" && password !== password.trim()) {
      ({ error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password: password.trim() }));
    }
    setBusy(false);
    if (error) return show(friendly(error.message), true);
    router.replace(next);
    router.refresh();
  }

  async function signUp() {
    if (password.length < 8) return show("密碼至少 8 個字元。", true);
    setBusy(true);
    const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo() } });
    setBusy(false);
    if (error) return show(friendly(error.message), true);
    if (data.session) {
      router.replace(next);
      router.refresh();
    } else {
      show("註冊成功！請到信箱點擊確認連結後再登入。");
    }
  }

  async function sendMagicLink(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo() } });
    setBusy(false);
    if (error) return show(friendly(error.message), true);
    show("登入連結已寄出，請到信箱點擊連結。");
  }

  return (
    <div className="card" style={{ maxWidth: 420, margin: "40px auto" }}>
      <h1>登入</h1>
      <div className="row" style={{ margin: "12px 0" }}>
        <button className={mode === "password" ? "" : "secondary"} onClick={() => setMode("password")} type="button">
          Email + 密碼
        </button>
        <button className={mode === "magic" ? "" : "secondary"} onClick={() => setMode("magic")} type="button">
          Magic Link
        </button>
      </div>

      {mode === "password" ? (
        <form className="stack" onSubmit={signIn}>
          <input type="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          <input type="password" required minLength={8} placeholder="密碼（至少 8 字元）" value={password} onChange={(e) => setPassword(e.target.value)} />
          <div className="row">
            <button type="submit" disabled={busy}>登入</button>
            <button type="button" className="secondary" disabled={busy || !email} onClick={signUp}>註冊新帳號</button>
          </div>
        </form>
      ) : (
        <form className="stack" onSubmit={sendMagicLink}>
          <input type="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button type="submit" disabled={busy}>寄送登入連結</button>
        </form>
      )}

      {message && <p className={isError ? "error" : "muted"}>{message}</p>}
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
