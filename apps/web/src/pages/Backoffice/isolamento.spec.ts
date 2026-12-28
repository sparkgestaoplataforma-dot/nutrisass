import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

/**
 * O painel do operador é um bundle à parte, sem sessão, cache nem cliente HTTP em comum com as
 * clínicas (regra 05 §5). Um import estático entre os dois lados junta tudo no chunk principal.
 */
const SRC = join(__dirname, '../..');
const EH_DO_BACKOFFICE = /^(pages\/Backoffice\/|(services|stores)\/backoffice)/;
const IMPORT_ESTATICO = /(?:^|\n)\s*(?:import|export)\s(?!type\s)[^;]*?from\s+['"]([^'"]+)['"]|(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g;

const arquivos = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((caminho) => relative(SRC, join(SRC, caminho)).split(sep).join('/'))
  .filter((caminho) => /\.tsx?$/.test(caminho) && !caminho.endsWith('.spec.ts'));

function importsDe(arquivo: string): string[] {
  const codigo = readFileSync(join(SRC, arquivo), 'utf8');
  return [...codigo.matchAll(IMPORT_ESTATICO)].map((m) => m[1] ?? m[2]);
}

const PROIBIDOS = ['stores/authStore.ts', 'services/queryClient.ts', 'services/api.ts', 'services/socket.ts'];

/** Caminho em `src/` do arquivo importado, ou `undefined` se for uma biblioteca ou um estilo. */
function resolver(origem: string, especificador: string): string | undefined {
  let base: string;
  if (especificador.startsWith('@/')) base = especificador.slice(2);
  else if (especificador.startsWith('.')) base = join(dirname(origem), especificador).split(sep).join('/');
  else return undefined;
  return ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((s) => base + s).find((c) => arquivos.includes(c));
}

/** Tudo o que o arquivo carrega, direto ou por outros arquivos, com o caminho até lá. */
function alcancadosPor(inicio: string): Map<string, string> {
  const caminhos = new Map([[inicio, inicio]]);
  // O Map também percorre as chaves incluídas durante o laço.
  for (const [arquivo, caminho] of caminhos) {
    for (const especificador of importsDe(arquivo)) {
      const destino = resolver(arquivo, especificador);
      if (destino && !caminhos.has(destino)) caminhos.set(destino, `${caminho} > ${destino}`);
    }
  }
  return caminhos;
}

describe('isolamento do bundle do backoffice (SAASN-250)', () => {
  it('nenhum arquivo das clínicas importa o backoffice estaticamente', () => {
    const infratores = arquivos
      .filter((a) => !EH_DO_BACKOFFICE.test(a))
      .filter((a) => importsDe(a).some((i) => /backoffice/i.test(i)));

    expect(infratores).toEqual([]);
  });

  it('o backoffice não carrega a sessão, o cache nem o cliente HTTP das clínicas, nem por outro arquivo', () => {
    const doBackoffice = arquivos.filter((a) => EH_DO_BACKOFFICE.test(a));
    const infratores = doBackoffice.flatMap((a) => {
      const alcancados = alcancadosPor(a);
      return PROIBIDOS.filter((p) => alcancados.has(p)).map((p) => alcancados.get(p));
    });

    // Garante que a busca segue os imports de verdade e que os proibidos ainda existem.
    expect([...alcancadosPor('pages/Backoffice/BackofficeApp.tsx').keys()]).toContain('services/apiBaseUrl.ts');
    expect(PROIBIDOS.filter((p) => !arquivos.includes(p))).toEqual([]);
    expect(infratores).toEqual([]);
  });
});
