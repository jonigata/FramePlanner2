import { describe, it, expect } from 'vitest';
import path from 'path';
import { SqlJsAdapter, type FilePersistenceProvider } from './SqlJsAdapter';

const wasmPath = path.resolve('node_modules/sql.js/dist/sql-wasm.wasm');

class MemoryPersistenceProvider implements FilePersistenceProvider {
  files: Map<string, Uint8Array | string> = new Map();
  unreadable: Set<string> = new Set();

  async readFile(name: string): Promise<Uint8Array | null> {
    if (this.unreadable.has(name)) { throw new Error(`unreadable: ${name}`); }
    const data = this.files.get(name);
    return data instanceof Uint8Array ? data : null;
  }

  async writeFile(name: string, data: Uint8Array): Promise<void> {
    this.files.set(name, data);
  }

  async removeFile(name: string): Promise<void> {
    this.files.delete(name);
  }

  async readText(name: string): Promise<string | null> {
    if (this.unreadable.has(name)) { throw new Error(`unreadable: ${name}`); }
    const data = this.files.get(name);
    return typeof data === 'string' ? data : null;
  }

  async writeText(name: string, text: string): Promise<void> {
    this.files.set(name, text);
  }
}

// 中身のあるストレージを作り、その時点のファイル一覧を返す
async function buildPopulatedStorage(): Promise<MemoryPersistenceProvider> {
  const persistence = new MemoryPersistenceProvider();
  const adapter = new SqlJsAdapter(persistence, wasmPath);
  await adapter.open();
  await adapter.run("INSERT INTO nodes(id, type, attributes) VALUES (?, 'folder', ?)", ['keep-me', '{}']);
  await adapter.persist();
  return persistence;
}

async function countNodes(persistence: MemoryPersistenceProvider): Promise<number> {
  const adapter = new SqlJsAdapter(persistence, wasmPath);
  await adapter.open();
  const row = await adapter.selectOne("SELECT COUNT(*) AS n FROM nodes WHERE id = 'keep-me'");
  return row.n;
}

describe('SqlJsAdapter.open', () => {
  it('何もなければ新規作成する', async () => {
    const persistence = new MemoryPersistenceProvider();
    await new SqlJsAdapter(persistence, wasmPath).open();
    expect(persistence.files.get('filesystem.version')).toBe('1');
    expect(persistence.files.get('filesystem.db.1')).toBeInstanceOf(Uint8Array);
  });

  it('既存のストレージを読み込む', async () => {
    const persistence = await buildPopulatedStorage();
    expect(await countNodes(persistence)).toBe(1);
  });

  it('versionファイルが読めないとき、既存ストレージを上書きしない', async () => {
    const persistence = await buildPopulatedStorage();
    const before = new Map(persistence.files);

    persistence.unreadable.add('filesystem.version');
    await expect(new SqlJsAdapter(persistence, wasmPath).open()).rejects.toThrow();
    expect(persistence.files).toEqual(before);

    persistence.unreadable.clear();
    expect(await countNodes(persistence)).toBe(1);
  });

  it('DBファイルが読めないとき、既存ストレージを上書きしない', async () => {
    const persistence = await buildPopulatedStorage();
    const before = new Map(persistence.files);
    const version = persistence.files.get('filesystem.version') as string;

    persistence.unreadable.add(`filesystem.db.${version}`);
    await expect(new SqlJsAdapter(persistence, wasmPath).open()).rejects.toThrow();
    expect(persistence.files).toEqual(before);

    persistence.unreadable.clear();
    expect(await countNodes(persistence)).toBe(1);
  });

  it('versionが指すDBファイルがないとき、空のDBで初期化しない', async () => {
    const persistence = await buildPopulatedStorage();
    const version = persistence.files.get('filesystem.version') as string;
    persistence.files.delete(`filesystem.db.${version}`);
    const before = new Map(persistence.files);

    await expect(new SqlJsAdapter(persistence, wasmPath).open()).rejects.toThrow();
    expect(persistence.files).toEqual(before);
  });
});
