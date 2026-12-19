import type { ReactNode } from 'react';
import { useDraftPresentation } from '../../lib/view/useDraftSettle';

/** The alternate caption layouts render one line per language, with no interruption to readings or karaoke. */
export function DraftLine({ className, text, open, playing = false, lang, children }: {
  className: string;
  text: string;
  open: boolean;
  playing?: boolean;
  lang?: string;
  children?: ReactNode;
}) {
  const { textElRef, settled } = useDraftPresentation<HTMLDivElement>(true, open, text, playing);
  return (
    <div ref={textElRef} className={className} dir="auto" lang={lang}>
      {children ?? (settled?.changed ? (
        <>
          {settled.prefix > 0 && <span>{text.slice(0, settled.prefix)}</span>}
          <span className="row-text__morph">{text.slice(settled.prefix)}</span>
        </>
      ) : text)}
    </div>
  );
}
