import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

const components: Components = {
  h1: 'h3',
  h2: 'h3',
  h3: 'h4',
  h4: 'h4',
  h5: 'h4',
  h6: 'h4',
  a: ({ href, children }) => href
    ? <a href={href} target={href.startsWith('#') ? undefined : '_blank'} rel="noopener noreferrer">{children}</a>
    : <span>{children}</span>,
  table: ({ children }) => <div className="review-table-scroll" role="region" aria-label="Review table" tabIndex={0}><table>{children}</table></div>,
};

export function ReviewAnswer({ answer }: { answer: string }) {
  return (
    <div className="answer-text">
      <Markdown remarkPlugins={[remarkGfm]} components={components} skipHtml disallowedElements={['img']}>
        {answer}
      </Markdown>
    </div>
  );
}
