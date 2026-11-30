"use client";
import { Fragment } from "react";
import { getHighlightParts } from "@/lib/search-utils";

export default function HighlightMatch({
  text,
  query,
  markClassName = "rounded-[2px] bg-gold/25 px-0.5 font-semibold text-brand",
}: {
  text: string;
  query: string;
  markClassName?: string;
}) {
  if (!text) return null;
  const parts = getHighlightParts(text, query);
  return (
    <>
      {parts.map((part, idx) =>
        part.match ? (
          <mark key={idx} className={markClassName}>
            {part.text}
          </mark>
        ) : (
          <Fragment key={idx}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}
