// Mirrors worker/threads_analyzer/utils.py::normalize_username so the UI rejects
// bad input before a job is created.
const USERNAME_RE = /^[a-z0-9._]{1,30}$/;
const URL_RE = /(?:https?:\/\/)?(?:www\.)?threads\.(?:net|com)\/@?([A-Za-z0-9._]+)/i;

export function normalizeUsername(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let text = raw.trim();
  const m = text.match(URL_RE);
  if (m) text = m[1];
  text = text.replace(/^@/, "").replace(/\/+$/, "").trim().toLowerCase();
  return USERNAME_RE.test(text) ? text : null;
}
