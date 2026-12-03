// src/components/seo/JsonLd.jsx
// Reusable Server/Client-safe JSON-LD renderer with safe script escaping.

function safeSerializeJsonLd(payload) {
  return JSON.stringify(payload)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** @param {{ data: Record<string, unknown> | (Record<string, unknown> | null)[] | null | undefined }} props */
export function JsonLd({ data }) {
  if (!data) return null;
  const schemas = Array.isArray(data) ? data.filter(Boolean) : [data];
  if (schemas.length === 0) return null;

  return (
    <>
      {schemas.map((schema, index) => (
        <script
          key={`jsonld-${schema["@type"] || "schema"}-${index}`}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeSerializeJsonLd(schema) }}
        />
      ))}
    </>
  );
}
export default JsonLd;
