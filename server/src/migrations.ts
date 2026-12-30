import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';

export async function migrations() {
  const dir = new URL('../sql/', import.meta.url);
  const names = (await readdir(dir)).filter((f) => /^\d+_\w+\.sql$/.test(f)).sort();
  if (!names.length) throw Error('Missing migrations');
  return Promise.all(
    names.map(async (file) => {
      const source = await readFile(new URL(file, dir), 'utf8');
      return { file, source, digest: createHash('sha256').update(source).digest('hex') };
    }),
  );
}
