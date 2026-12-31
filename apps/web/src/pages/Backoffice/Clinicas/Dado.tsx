import type { ReactNode } from 'react';

/** Um par rótulo e valor de uma `<dl>`. */
export function Dado({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div>
      <dt>{rotulo}</dt>
      <dd>{children}</dd>
    </div>
  );
}
