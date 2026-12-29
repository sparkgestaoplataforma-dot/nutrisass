/// <reference types="vite/client" />

declare global {
  function describe(name: string, fn: () => void): void;
  function it(name: string, fn: () => void | Promise<void>): void;
  function beforeEach(fn: () => void | Promise<void>): void;
  function afterEach(fn: () => void | Promise<void>): void;
  function expect(actual: any): any;
  // O vitest mora no apps/api (NODE_PATH do script de teste); `vi` fica sem tipos aqui.
  const vi: any;
}

export {};
