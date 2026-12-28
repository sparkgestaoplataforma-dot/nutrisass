/** Storage em memória para os testes, que rodam em Node (sem `window` nem storages). */
export class StorageFalso {
  private readonly itens = new Map<string, string>();

  getItem(chave: string): string | null {
    return this.itens.get(chave) ?? null;
  }

  setItem(chave: string, valor: string): void {
    this.itens.set(chave, valor);
  }

  removeItem(chave: string): void {
    this.itens.delete(chave);
  }
}

/** Instala `window` e os storages falsos; desfaça com `vi.unstubAllGlobals()`. */
export function instalarNavegador(pathname = '/') {
  const sessionStorage = new StorageFalso();
  const localStorage = new StorageFalso();
  const location = { pathname, href: pathname };
  vi.stubGlobal('sessionStorage', sessionStorage);
  vi.stubGlobal('localStorage', localStorage);
  vi.stubGlobal('window', { location, sessionStorage, localStorage });
  return { sessionStorage, localStorage, location };
}
