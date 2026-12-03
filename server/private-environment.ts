import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isAbsolute, relative, sep } from 'node:path';

// Secrets remain outside the repository and are injected only into the current process.
export function externalFile(path: string) {
  const resolved = realpathSync(path);
  const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
  const rel = relative(root, resolved);
  if (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
    throw new Error('SECRET_FILE_MUST_BE_EXTERNAL');
  return resolved;
}
export function parseCredentialDocument(bytes: Uint8Array): string {
  let document: string;
  try {
    document = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    document = new TextDecoder('windows-1252').decode(bytes);
  }
  const passwords = document
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map(
      (line) =>
        line.match(
          /^\s*(?:MYSQL_PASSWORD|PASSWORD|PASSWD|PASS|PWD|contrase.a|clave)\s*[:=]\s*(.+?)\s*$/i,
        )?.[1],
    )
    .filter((value): value is string => Boolean(value));
  if (passwords.length !== 1) throw new Error('CREDENTIAL_FORMAT_UNSUPPORTED');
  return passwords[0];
}
export function injectMysqlPassword(env: NodeJS.ProcessEnv = process.env) {
  if (env.MYSQL_PASSWORD) return;
  if (!env.MYSQL_CREDENTIALS_FILE) throw new Error('MYSQL_CREDENTIALS_FILE_REQUIRED');
  env.MYSQL_PASSWORD = parseCredentialDocument(
    readFileSync(externalFile(env.MYSQL_CREDENTIALS_FILE)),
  );
}
