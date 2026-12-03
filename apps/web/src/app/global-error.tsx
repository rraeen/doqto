'use client';

/**
 * The last resort: the page frame itself failed, so nothing from the app (language, styles,
 * providers) can be relied on. Plain text in both languages and a way to reload.
 */
export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          fontFamily: 'system-ui, sans-serif',
          margin: 0,
          minHeight: '100dvh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          padding: '1.5rem',
        }}
      >
        <main>
          <h1 style={{ fontSize: '1.5rem' }}>Something went wrong. Please try again.</h1>
          <p lang="hi" style={{ fontSize: '1.125rem' }}>
            कुछ गड़बड़ हो गई। कृपया फिर से कोशिश करें।
          </p>
          <button
            type="button"
            onClick={reset}
            style={{
              marginTop: '1rem',
              minHeight: '3rem',
              padding: '0 2rem',
              fontSize: '1.125rem',
              fontWeight: 700,
              border: 0,
              borderRadius: '999px',
              background: '#6d3be8',
              color: '#fff',
            }}
          >
            Try again / फिर से कोशिश करें
          </button>
        </main>
      </body>
    </html>
  );
}
