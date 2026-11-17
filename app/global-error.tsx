"use client"

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const isDbError =
    error.message?.includes("DATABASE_URL") ||
    error.message?.includes("libsql")

  return (
    <html lang="en">
      <body style={{ margin: 0, background: "#050710", minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "sans-serif", padding: "24px" }}>
        <div style={{ maxWidth: 480, width: "100%" }}>
          <div style={{ border: "1px solid #1d2536", borderLeft: "2px solid #ff8f8f", background: "var(--deck-surface)", borderRadius: 14, padding: 24, marginBottom: 16 }}>
            <h2 style={{ color: "#ff8f8f", margin: "0 0 8px", fontSize: 18 }}>Application error</h2>
            {isDbError ? (
              <div style={{ color: "#8890a3", fontSize: 14, lineHeight: 1.6 }}>
                <p style={{ margin: "0 0 12px" }}>Database connection failed. Set these environment variables on Vercel:</p>
                <pre style={{ background: "#080b16", borderRadius: 8, padding: 12, fontSize: 12, color: "#8890a3", margin: "0 0 12px", overflow: "auto" }}>
                  DATABASE_URL=libsql://your-db.turso.io{"\n"}DATABASE_AUTH_TOKEN=your-token
                </pre>
                <p style={{ margin: 0 }}>Then redeploy your project.</p>
              </div>
            ) : (
              <p style={{ color: "#d4d4d8", fontSize: 14, margin: 0 }}>
                {error.message || "An unexpected error occurred."}
                {error.digest && <span style={{ display: "block", marginTop: 4, fontSize: 12, color: "#8890a3" }}>Digest: {error.digest}</span>}
              </p>
            )}
          </div>
          <button
            onClick={reset}
            style={{ width: "100%", padding: "10px 0", borderRadius: 10, background: "#c9a668", color: "#050710", border: "none", fontSize: 14, fontWeight: 600, minHeight: 44, cursor: "pointer" }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  )
}
