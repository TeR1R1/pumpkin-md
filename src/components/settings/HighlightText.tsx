import React from 'react';
import { splitHighlightSegments } from './settingsHelpers';

export interface HighlightTextProps {
  text: string;
  query?: string;
  darkMode: boolean;
}

export function HighlightText({ text, query, darkMode }: HighlightTextProps) {
  if (!query || !query.trim()) {
    return <>{text}</>;
  }

  const segments = splitHighlightSegments(text, query);
  return (
    <>
      {segments.map((seg, idx) =>
        seg.matched ? (
          <mark
            key={idx}
            className={`rounded px-0.5 font-medium ${
              darkMode
                ? 'bg-[#FDD663]/25 text-[#FDD663]'
                : 'bg-[#D3E3FD] text-[#0B57D0]'
            }`}
          >
            {seg.text}
          </mark>
        ) : (
          <React.Fragment key={idx}>{seg.text}</React.Fragment>
        )
      )}
    </>
  );
}
