"use client";

import { FormEvent, useState } from "react";

export default function UrlForm() {
  const [url, setUrl] = useState("");
  const [shortUrl, setShortUrl] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true); setError(""); setShortUrl("");
    try {
      const response = await fetch("/api/shorten", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Unable to shorten URL");
      setShortUrl(data.shortUrl); setUrl("");
    } catch (err) { setError(err instanceof Error ? err.message : "Something went wrong"); }
    finally { setLoading(false); }
  }

  return <div className="card"><form onSubmit={submit}><label htmlFor="url">Paste a long URL</label><div className="input-row"><input id="url" type="url" required value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com/a-very-long-link" /><button disabled={loading}>{loading ? "Shortening…" : "Shorten"}</button></div></form>{shortUrl && <p className="result">Your short link: <a href={shortUrl}>{shortUrl}</a></p>}{error && <p className="error">{error}</p>}</div>;
}
