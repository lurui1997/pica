import React from 'react';

interface DiffCodeBlockProps {
  diff: string;
  compact?: boolean;
}

export const DiffCodeBlock: React.FC<DiffCodeBlockProps> = ({ diff, compact = false }) => {
  const lines = diff.split('\n');
  return (
    <div className={`diff-viewer ${compact ? 'compact' : ''}`} role="region" aria-label="代码变更预览">
      {lines.map((line, i) => {
        let cls = 'diff-v-line';
        if (line.startsWith('+++') || line.startsWith('---')) {
          cls += ' meta';
        } else if (line.startsWith('@@')) {
          cls += ' hunk';
        } else if (line.startsWith('+')) {
          cls += ' add';
        } else if (line.startsWith('-')) {
          cls += ' del';
        }
        return (
          <div key={i} className={cls}>
            {line || ' '}
          </div>
        );
      })}
    </div>
  );
};
