import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * O painel do operador é um bundle à parte, sem sessão, cache nem cliente HTTP em comum com as
 * clínicas (regra 05 §5). Um import estático entre os dois lados junta tudo no chunk principal.
 */
const SRC = join(__dirname, '../..');
const EH_DO_BACKOFFICE = /^(pages\/Backoffice\/|(services|stores)\/backoffice)/;
const IMPORT_ESTATICO = /(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+['"]([^'"]+)['"]|(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g;

const arquivos = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((caminho) => relative(SRC, join(SRC, caminho)).split(sep).join('/'))
  .filter((caminho) => /\.tsx?$/.test(caminho) && !caminho.endsWith('.spec.ts'));

function importsDe(arquivo: string): string[] {
  const codigo = readFileSync(join(SRC, arquivo), 'utf8');
  return [...codigo.matchAll(IMPORT_ESTATICO)].map((m) => m[1] ?? m[2]);
}

describe('isolamento do bundle do backoffice (SAASN-250)', () => {
  it('nenhum arquivo das clínicas importa o backoffice estaticamente', () => {
    const infratores = arquivos
      .filter((a) => !EH_DO_BACKOFFICE.test(a))
      .filter((a) => importsDe(a).some((i) => /backoffice/i.test(i)));

    expect(infratores).toEqual([]);
  });

  it('o backoffice não importa a sessão, o cache nem o cliente HTTP das clínicas', () => {
    const doBackoffice = arquivos.filter((a) => EH_DO_BACKOFFICE.test(a));
    const infratores = doBackoffice.filter((a) =>
      importsDe(a).some((i) => /(^|\/)(authStore|queryClient|api|socket)$/.test(i)),
    );

    expect(doBackoffice.length).toBeGreaterThan(0);
    expect(infratores).toEqual([]);
  });
});
